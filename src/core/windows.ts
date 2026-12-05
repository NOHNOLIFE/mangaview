import type { Ctx } from '../types/ctx.ts';
import type { WindowHost } from '../types/platform.ts';
import { extend } from './lang.ts';
import { get } from './prefs.ts';
import { emit } from './events.ts';
import { storage } from './store.ts';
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
interface Message {
  type?: unknown;
  books?: string[];
  thumbs?: string[];
  reason?: string;
}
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
  function received({ books = [], thumbs = [] }: Message) {
    if (store.isFrozen()) return;
    if (thumbs.length) {
      emit('remoteWrite', thumbs);
      emit('thumbs', thumbs);
    }
    if (books.length) emit('remoteBooks', books);
  }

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
    // 排队等锁；窗口转到后台时需撤回等待
    if (!locks || disk.owner || pending) return;
    const ctrl = new AbortController();
    pending = ctrl;
    locks
      .request(LOCK, { signal: ctrl.signal })
      .then((rel) => {
        pending = null;
        release = rel; // 持有直到 handoff 释放或窗口关闭
        gained();
      })
      .catch(() => {
        if (pending === ctrl) pending = null;
      });
  }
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
    turn: () =>
      new Promise<void>((r) => {
        const go = () => {
          if (disk.owner && !host.isHidden()) r();
          else waiters.push(go);
        };
        go();
      }),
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
        break; // 防止发起窗口异常导致永久冻结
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

  store.onVersionChange(() => emit('dbUpgraded'));
  store.onBlocked(() => ctx.sayKey('dbBlocked', 15000));
}
