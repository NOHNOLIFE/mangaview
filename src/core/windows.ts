import type { Ctx } from '../types/ctx.ts';
import type { WindowHost } from '../types/platform.ts';
import { extend } from './lang.ts';
import { get } from './prefs.ts';
import { emit } from './events.ts';
import { storage } from './store.ts';
// 多个窗口（包括同一本书）同时打开时的协调。各窗口各自持有内存中的书目，通过跨窗口通道（WindowHost.channel，Web 为 BroadcastChannel）互相通知：
// - 书目、缩略图的写入（StorageAdapter.onWrite）合并成批转告其他窗口；收到的窗口按书重读，只更新受影响的项（core/books.ts 的 pull）。
// - 偏好经 kv 的外部变化通知同步（core/prefs.ts，设置类 / 布局类 / 运行时类的登记见 ctx.prefs）：只有设置类跨窗口同步；
//   布局类与运行时类（播放设置）各窗口独立、互不暂停播放，最后写入的整套作为下次启动（任何窗口，含窗口副本）读到的值。
// - 后台磁盘任务（启动时检查全部文件夹、生成封面等）用跨窗口锁（WindowHost.locks，Web 为 Web Locks）保证同时只有一个窗口执行：ctx.disk。
// - 全局操作（还原默认设置、导入备份、清空）：ctx.hold() 先让其他窗口停止写入，完成后 ctx.reloadOthers() 让它们重新载入。
// - 存储结构升级：本窗口让出连接（StorageAdapter.onVersionChange）并提示重新载入。
extend({
  removedElsewhere: [
    'This book was removed in another window',
    '这本书已在另一个窗口中被删除',
    'この本は別のウィンドウで削除されました',
    '이 책은 다른 창에서 삭제되었습니다',
  ],
  reloadedReset: [
    'Settings were restored to defaults in another window; reloaded',
    '另一个窗口还原了默认设置，已重新载入',
    '別のウィンドウで既定の設定に戻したため、再読み込みしました',
    '다른 창에서 기본 설정으로 복원하여 다시 불러왔습니다',
  ],
  reloadedImport: [
    'Data was imported in another window; reloaded',
    '另一个窗口导入了数据，已重新载入',
    '別のウィンドウでデータを読み込んだため、再読み込みしました',
    '다른 창에서 데이터를 가져와 다시 불러왔습니다',
  ],
  reloadedRepoint: [
    'Books were switched to their new packages in another window; reloaded',
    '另一个窗口启用了新文件包，已重新载入',
    '別のウィンドウで新しいファイルパッケージに切り替えたため、再読み込みしました',
    '다른 창에서 새 파일 패키지로 전환하여 다시 불러왔습니다',
  ],
  reloadedClear: [
    'All data was cleared in another window; reloaded',
    '另一个窗口清除了全部数据，已重新载入',
    '別のウィンドウですべてのデータを消去したため、再読み込みしました',
    '다른 창에서 모든 데이터를 지워 다시 불러왔습니다',
  ],
  dbUpgraded: [
    'MangaView was updated in another window. Reload to keep saving your progress.',
    'MangaView 已在另一个窗口中更新，请重新载入以继续保存进度。',
    '別のウィンドウで MangaView が更新されました。進行状況を保存し続けるには再読み込みしてください。',
    '다른 창에서 MangaView가 업데이트되었습니다. 진행 상황을 계속 저장하려면 다시 불러오세요.',
  ],
  dbReload: ['Reload', '重新载入', '再読み込み', '다시 불러오기'],
  dbBlocked: [
    'Close other MangaView windows to finish updating',
    '请关闭其他 MangaView 窗口以完成更新',
    '更新を完了するには他の MangaView ウィンドウを閉じてください',
    '업데이트를 마치려면 다른 MangaView 창을 닫으세요',
  ],
});
const CHANNEL = 'mangaview',
  LOCK = 'mangaview-disk',
  RELOADED = 'mv-reloaded',
  BATCH = 50,
  HOLD = 150,
  FAILSAFE = 30000;
const why: Record<string, string> = {
  reset: 'reloadedReset',
  merge: 'reloadedImport',
  replace: 'reloadedImport',
  clear: 'reloadedClear',
  repoint: 'reloadedRepoint',
};
// 通道里的消息（别的窗口发来的，字段不可信）。
interface Message {
  type?: unknown;
  books?: string[];
  thumbs?: string[];
  reason?: string;
}
// 本模块用到的 ctx 成员（切片）：提示条、启动是否完成，以及本模块装上去的 hold / reloadOthers / disk。
type WindowsCtx = Pick<Ctx, 'sayKey' | 'started' | 'hold' | 'reloadOthers' | 'disk'>;
export function install(ctx: WindowsCtx, host: WindowHost) {
  const store = storage(),
    channel = host.channel(CHANNEL);
  const post = (message: Message) => channel?.post(message);
  try {
    const done = store.session.get(RELOADED);
    if (done) {
      store.session.remove(RELOADED);
      setTimeout(() => ctx.sayKey(why[done] ?? 'reloadedImport', 6000), 300);
    }
  } catch {}

  // ---- 写入通知：约 50ms 合并一批。缩略图按键（删除一本书时按前缀）通知；清空由全局操作处理，不逐条通知。
  let batch: { books: Set<string>; thumbs: Set<string>; timer?: ReturnType<typeof setTimeout> } | null = null;
  store.onWrite((storeName, method, key) => {
    if (method === 'clear') return;
    batch ??= { books: new Set(), thumbs: new Set() };
    if (storeName === 'books') {
      if (typeof key === 'string') batch.books.add(key);
    } else if (typeof key === 'string') batch.thumbs.add(key);
    else if (typeof key?.prefix === 'string') batch.thumbs.add(key.prefix);
    if (batch.timer) return;
    batch.timer = setTimeout(() => {
      const b = batch!;
      batch = null;
      post({ type: 'write', books: [...b.books], thumbs: [...b.thumbs] });
    }, BATCH);
  });
  // 收到其他窗口的写入：先换掉缩略图缓存（键或前缀），再重读书目（封面随书目记录的变化重新显示）。
  function received({ books = [], thumbs = [] }: Message) {
    if (store.isFrozen()) return;
    if (thumbs.length) {
      emit('remoteWrite', thumbs);
      emit('thumbs', thumbs);
    }
    if (books.length) emit('remoteBooks', books);
  }

  // ---- 全局操作
  let failsafe: ReturnType<typeof setTimeout> | undefined;
  function reload(reason?: string) {
    try {
      store.session.set(RELOADED, reason || 'merge');
    } catch {}
    host.reload();
  }
  ctx.hold = async () => {
    post({ type: 'freeze' });
    await new Promise((r) => setTimeout(r, HOLD));
  };
  ctx.reloadOthers = (reason) => post({ type: 'reload', reason });

  // ---- 后台磁盘任务：持有锁的窗口执行，其他窗口不读盘。只有可见的窗口排队等锁；持有者转到后台而有可见的窗口在等时，把锁交给它。
  // 持有者关闭后锁自动交给排在最前的窗口；若启动时的全量检查还没有任何窗口完成过，接手的窗口补做（checked 由 hello / checked 消息在窗口间传递）。
  const locks = host.locks,
    disk = { owner: !locks, checked: false };
  let release: (() => void) | null = null,
    pending: AbortController | null = null,
    waiters: Array<() => void> = [];
  const wake = () => {
    const list = waiters;
    waiters = [];
    for (const fn of list) fn();
  };
  function gained() {
    disk.owner = true;
    wake();
    if (ctx.started && !disk.checked && get('autoCheck')) emit('checkAll', () => disk.owner && !disk.checked);
  }
  function wait() {
    // 排队等锁；窗口转到后台时撤回
    if (!locks || disk.owner || pending) return;
    const ctrl = new AbortController();
    pending = ctrl;
    locks
      .request(LOCK, { signal: ctrl.signal })
      .then((rel) => {
        pending = null;
        release = rel; // 持有到 handoff 释放（或窗口关闭）
        gained();
      })
      .catch(() => {
        if (pending === ctrl) pending = null;
      });
  }
  // 先试一次立即可得的锁：启动时马上知道本窗口是否负责后台任务。
  function claim() {
    return new Promise<void>((done) => {
      if (!locks || disk.owner || pending || host.isHidden()) {
        done();
        return;
      }
      locks
        .tryRequest(LOCK)
        .then((rel) => {
          done();
          if (!rel) {
            wait();
            return;
          }
          release = rel;
          gained();
        })
        .catch(() => done());
    });
  }
  function handoff() {
    if (!disk.owner || !locks) return;
    disk.owner = false;
    const r = release;
    release = null;
    r?.();
    wake();
  }
  async function yieldIfWanted() {
    const n = (await locks?.waiting(LOCK).catch(() => 0)) ?? 0;
    if (host.isHidden() && disk.owner && n > 0) handoff();
  }
  host.onVisibility((hidden) => {
    if (hidden) {
      if (pending) {
        pending.abort();
        pending = null;
      }
      if (disk.owner) yieldIfWanted();
    } else if (!disk.owner) {
      claim().then(() => {
        if (!disk.owner) post({ type: 'want' });
      });
    }
    wake();
  });
  const ready = claim();
  ctx.disk = {
    get owner() {
      return disk.owner;
    },
    // 轮到本窗口做后台读盘：持有锁且窗口可见时返回（后台任务每一项开始前等它）。
    turn: () =>
      new Promise<void>((r) => {
        const go = () => {
          if (disk.owner && !host.isHidden()) r();
          else waiters.push(go);
        };
        go();
      }),
    // 启动时的全量检查是否由本窗口来做。
    check: async () => {
      await ready;
      return disk.owner && !disk.checked;
    },
    done() {
      disk.checked = true;
      post({ type: 'checked' });
    },
  };

  channel?.onMessage((data) => {
    const m = data as Message | null;
    if (!m || typeof m !== 'object') return;
    switch (m.type) {
      case 'write':
        received(m);
        break;
      case 'freeze':
        store.freeze();
        clearTimeout(failsafe);
        failsafe = setTimeout(() => reload(), FAILSAFE);
        break; // 发起的窗口中途出错也不会一直冻结
      case 'reload':
        reload(m.reason);
        break;
      case 'hello':
        if (disk.checked) post({ type: 'checked' });
        break;
      case 'checked':
        disk.checked = true;
        break;
      case 'want':
        if (disk.owner && host.isHidden()) handoff();
        break;
    }
  });
  post({ type: 'hello' });

  // ---- 存储结构升级：连接已让出（StorageAdapter 内部），之后不能再保存，常驻提示重新载入；本窗口的升级被旧窗口挡住时提示关闭它们。
  store.onVersionChange(() => emit('dbUpgraded')); // 提示条由 reader/update.ts 显示
  store.onBlocked(() => ctx.sayKey('dbBlocked', 15000));
}
