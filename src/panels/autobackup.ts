// 自动备份（规则与调度在 core/autobackup.ts）：接线、「存储与备份」面板里的「自动备份」组（开关、最近一次与立即备份 / 恢复…、位置说明）、
// 从自动备份恢复的列表，以及 ctx.autoBackup（导入、清除全部数据之前另存一份；换到已有自动备份的文件夹时问要不要恢复）。
// - 多个窗口只由一个写：取得锁 'mv-autobackup' 的窗口（关掉后由下一个接手）；别的窗口的改动、切到后台经通道 'mv-autobackup' 转告它。没有锁时每个窗口各自写。
// - 改动的级别：书目集合、书签、标签、设置、自定义封面等为 'soon'；书目记录的其余写入（阅读 / 播放位置、扫描得到的派生数据）与阅读位置等键为 'late'。
// - 备份内容同手动导出（core/backup.ts 的 build），只是记忆图不内嵌、按摘要引用（图在 backups/images/，core/autobackup.ts 写），不带记住的压缩包密码；
//   开头写应用版本，换版本后第一次启动先另存 upgrade-*。写过的记忆图键经 engine.changed 告诉引擎（别的窗口经通道转告），下次备份重算它的摘要。
// - 恢复与「另存为文件」经 panels/backup.ts 的 imageReader 读回按摘要存的图；另存的文件把图内嵌进去（core/backup.ts inline），单独拿走也完整。
// 规则见 {HiBako_H}/pwa/docs/guide/engineering/data.md「自动备份」。
import { extend } from '../core/lang.ts';
import { storage } from '../core/store.ts';
import { build, inline } from '../core/backup.ts';
import { keepKind } from '../core/thumbkeys.ts';
import { createAutoBackup } from '../core/autobackup.ts';
import type { AutoEntry, AutoKind, AutoLevel } from '../core/autobackup.ts';
import { dialogHeader, onClosed } from '../ui/dialog.ts';
import { sayKey } from '../ui/dom.ts';
import { toggle } from './settings.ts';
import { env, imageReader, importBackup, readBackup, types } from './backup.ts';
import type { Ctx } from '../types/ctx.ts';
declare const __MV_VERSION__: string; // 构建时注入的应用版本（vite.config.ts 的 define，类型另见 vite-env.d.ts）

extend({
  autoBackup: ['Back up automatically', '自动备份', '自動でバックアップ', '자동으로 백업'],
  autoBackupHint: [
    'Saves a backup to the storage location shortly after changes: books, bookmarks, tags, settings, reading positions, and the pictures of bookmarks, covers and videos. Keeps one per day for the last 14 days, plus the last 5 before each update, import or clearing all data. Remembered archive passwords are left out.',
    '有改动后自动保存一份到存储位置：书目、书签、标签、设置、阅读位置，以及书签、封面和视频的图。保留最近 14 天每天一份，以及升级、导入、清除全部数据之前的各最近 5 份。不含记住的压缩包密码。',
    '変更のあと、保存場所にバックアップを自動で保存します（本・しおり・タグ・設定・読書位置と、しおり・表紙・動画の画像）。直近 14 日分を 1 日 1 つ、さらに更新・読み込み・全データ消去の前のものを各 5 つまで残します。記憶した圧縮ファイルのパスワードは含みません。',
    '변경 후 저장 위치에 백업을 자동으로 저장합니다(책, 책갈피, 태그, 설정, 읽기 위치와 책갈피·표지·동영상의 이미지). 최근 14일 동안 하루 하나씩, 그리고 업데이트·가져오기·모든 데이터 지우기 전의 것을 각각 최근 5개까지 남깁니다. 기억한 압축 파일 비밀번호는 포함하지 않습니다.',
  ],
  autoBakLast: ['Latest backup', '最近一次', '最新のバックアップ', '최근 백업'],
  autoBakAt: ['{date} · {books} books', '{date} · {books} 本书', '{date} · {books} 冊', '{date} · 책 {books}권'],
  autoBakBooks: [
    '{date} · {books} books · {size}',
    '{date} · {books} 本书 · {size}',
    '{date} · {books} 冊 · {size}',
    '{date} · 책 {books}권 · {size}',
  ],
  autoBakNone: ['None yet', '还没有', 'まだありません', '아직 없음'],
  autoBakOff: ['Off', '已关闭', 'オフ', '꺼짐'],
  autoBakLocked: [
    'The storage folder needs access restored',
    '存储文件夹需要恢复授权',
    '保存先フォルダーのアクセスを復元してください',
    '저장 폴더의 접근 권한을 복원해야 합니다',
  ],
  autoBakNo: [
    'Not available in this browser',
    '这个浏览器不支持',
    'このブラウザーでは使えません',
    '이 브라우저에서는 쓸 수 없음',
  ],
  autoBakNow: ['Back up now', '立即备份', '今すぐバックアップ', '지금 백업'],
  autoBakDone: ['Backed up', '已备份', 'バックアップしました', '백업했습니다'],
  autoBakFail: ['Backup failed', '备份失败', 'バックアップに失敗しました', '백업에 실패했습니다'],
  autoBakRestore: ['Restore…', '恢复…', '復元…', '복원…'],
  autoBakOpfs: [
    'Backups are in the browser storage and are cleared together with the browser data or when the app is uninstalled.',
    '备份在浏览器存储里，清除浏览器数据或卸载应用时会一起清掉。',
    'バックアップはブラウザーのストレージにあり、ブラウザーのデータを消去したりアプリをアンインストールしたりすると一緒に消えます。',
    '백업은 브라우저 저장소에 있어 브라우저 데이터를 지우거나 앱을 제거하면 함께 지워집니다.',
  ],
  autoBakOpfsMove: [
    'To guard against that, change the storage location to another folder.',
    '要防这种情况，可把存储位置换到其他文件夹。',
    'それに備えるには、保存場所を別のフォルダーに変えてください。',
    '이에 대비하려면 저장 위치를 다른 폴더로 바꾸세요.',
  ],
  autoBakOpfsExport: [
    'Export a backup now and then to guard against that.',
    '请不时导出一份备份以防万一。',
    'ときどきバックアップを書き出しておいてください。',
    '가끔 백업을 내보내 두세요.',
  ],
  autoBakWhere: [
    'Backups are in HiBako/backups/auto in the chosen folder, their pictures in HiBako/backups/images.',
    '备份在所选文件夹的 HiBako/backups/auto 里，其中的图在 HiBako/backups/images 里。',
    'バックアップは選んだフォルダーの HiBako/backups/auto に、その画像は HiBako/backups/images にあります。',
    '백업은 선택한 폴더의 HiBako/backups/auto에, 그 이미지는 HiBako/backups/images에 있습니다.',
  ],
  autoBakListTitle: ['Restore from a backup', '从自动备份恢复', '自動バックアップから復元', '자동 백업에서 복원'],
  autoBakEmpty: [
    'No automatic backups yet.',
    '还没有自动备份。',
    '自動バックアップはまだありません。',
    '자동 백업이 아직 없습니다.',
  ],
  autoBakSave: ['Save as file…', '另存为文件…', 'ファイルとして保存…', '파일로 저장…'],
  autoBakKindLatest: ['Latest', '最新', '最新', '최신'],
  autoBakKindDay: ['Daily', '每日', '日ごと', '일별'],
  autoBakKindUpgrade: ['Before update', '升级前', '更新前', '업데이트 전'],
  autoBakKindImport: ['Before import', '导入前', '読み込み前', '가져오기 전'],
  autoBakKindClear: ['Before clearing', '清除前', '消去前', '지우기 전'],
  autoBakKindShrink: ['Before books dropped', '书数骤减前', '本の数が急減する前', '책 수 급감 전'],
  autoBakFound: [
    'This folder has automatic backups (latest: {date}, {books} books). Restore from one?',
    '这个文件夹里有自动备份（最新一份：{date}，{books} 本书）。要从中恢复吗？',
    'このフォルダーには自動バックアップがあります（最新：{date}、{books} 冊）。復元しますか？',
    '이 폴더에 자동 백업이 있습니다(최신: {date}, 책 {books}권). 복원할까요?',
  ],
  autoBakFoundOk: ['Choose a backup…', '选择备份…', 'バックアップを選ぶ…', '백업 선택…'],
});

const KIND: Record<AutoKind, string> = {
  latest: 'autoBakKindLatest',
  day: 'autoBakKindDay',
  upgrade: 'autoBakKindUpgrade',
  restore: 'autoBakKindImport',
  clear: 'autoBakKindClear',
  shrink: 'autoBakKindShrink',
};
const LOCK = 'mv-autobackup',
  START = 10_000; // 启动后多久做启动检查（升级另存、还没有备份时排定）
const mb = (n: number) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
// 阅读 / 播放位置、最近打开的书、播放设置、播放器窗口：只记 'late'。
const lateKey = (key: string) => key.startsWith('pos:') || key === 'last' || key === 'play' || key === 'deckLast';
// 记忆图的改动：用户的操作（自定义封面、书签）为 'soon'，自动截取的（默认封面、视频的图）为 'late'。
const thumbLevel = (key: string): AutoLevel | null => {
  const k = keepKind(key);
  return k === 'custom' || k === 'bm' ? 'soon' : k ? 'late' : null;
};
type Note = { type: 'touch'; level: AutoLevel; key?: string } | { type: 'flush' };

export function install(ctx: Ctx): void {
  const { make, icon, t } = ctx,
    host = ctx.host.data,
    on = () => ctx.get('autoBackup') !== false;
  const fills = new Set<() => void>();
  const refresh = () => {
    for (const fn of [...fills]) fn();
  };
  const engine = createAutoBackup({
    folder: () => host.backups(),
    images: () => host.images(),
    thumbs: storage().thumbs,
    async build(images) {
      const out = await build(env(ctx), {
        thumbs: () => false,
        images: images ?? [],
        pass: false,
        version: __MV_VERSION__,
      });
      return { blob: out.blob, count: out.books };
    },
    enabled: on,
    written: refresh,
  });

  // ---- 谁来写：持有锁的窗口。别的窗口把改动转告它。
  const locks = ctx.host.windows.locks,
    channel = ctx.host.windows.channel(LOCK);
  let leader = !locks;
  const touch = (level: AutoLevel, key?: string) => {
    if (!on()) return;
    if (leader) {
      if (key) engine.changed(key);
      engine.touch(level);
    } else channel?.post({ type: 'touch', level, key } satisfies Note);
  };
  const flush = () => {
    if (leader) void engine.flush();
    else channel?.post({ type: 'flush' } satisfies Note);
  };
  channel?.onMessage((m) => {
    const n = m as Note;
    if (!leader || !n || typeof n !== 'object') return;
    if (n.type === 'touch') {
      if (typeof n.key === 'string') engine.changed(n.key);
      engine.touch(n.level === 'soon' ? 'soon' : 'late');
    } else if (n.type === 'flush') void engine.flush();
  });
  // 启动检查：换了版本先另存 latest；还没有备份而有书时排定一次。
  const start = () =>
    setTimeout(async () => {
      if (!on()) return;
      try {
        await engine.upgrade(__MV_VERSION__);
        if (ctx.books.size && !(await engine.list()).some((e) => e.kind === 'latest')) engine.touch('soon');
      } catch {}
    }, START);
  if (locks)
    void locks
      .request(LOCK)
      .then(() => {
        leader = true; // 一直持有到窗口关闭
        start();
      })
      .catch(() => {});
  else start();

  // ---- 改动
  storage().onWrite((store, method, key) => {
    if (store === 'books') touch(method === 'put' ? 'late' : 'soon');
    else if (store !== 'thumbs') return;
    else if (method === 'clear') touch('soon');
    else if (typeof key === 'string') {
      const level = thumbLevel(key);
      if (level) touch(level, key);
    }
  });
  ctx.on('books', () => touch('soon'));
  ctx.on('marks', () => touch('soon'));
  ctx.on('kv', (key) => touch(lateKey(key) ? 'late' : 'soon'));
  host.onChange(() => {
    touch('soon'); // 换了位置或恢复了授权：尽快在那里写一份
    refresh();
  });
  ctx.host.windows.onVisibility((hidden) => {
    if (hidden) flush();
  });
  ctx.host.windows.onPageHide(flush);

  // ---- 面板
  toggle(ctx, {
    id: 'autoBackup',
    group: 'stoAuto',
    panel: 'storage',
    label: 'autoBackup',
    hint: 'autoBackupHint',
    apply(v) {
      if (v) touch('soon');
      else engine.cancel();
      refresh();
    },
  });
  const live = (el: Element, fill: () => void) => {
    const run = () => (el.isConnected ? fill() : fills.delete(run));
    fills.add(run);
    fill();
  };
  const when = (at: number) => (Number.isFinite(at) ? new Date(at).toLocaleString(ctx.lang) : '?');
  const button = (cls: string, key: string, name: string, run: () => Promise<unknown>) => {
    const b = make('button', cls);
    b.append(icon(name), make('span', '', t(key)));
    b.onclick = ctx.safe(async () => {
      b.disabled = true;
      try {
        await run();
      } finally {
        b.disabled = false;
      }
    });
    return b;
  };
  function statusRow(): DocumentFragment {
    const text = make('div', 'set-text'),
      status = make('small', 'ab-status', '…'),
      out = document.createDocumentFragment();
    text.append(make('span', 'set-label', t('autoBakLast')), status);
    const now = button('ab-now', 'autoBakNow', 'download', async () => {
        const ok = await engine.run().catch(() => false);
        sayKey(ok ? 'autoBakDone' : 'autoBakFail');
      }),
      restore = button('ab-restore', 'autoBakRestore', 'history', () => listDialog());
    out.append(text, now, restore);
    live(
      text,
      () =>
        void Promise.all([host.state(), on() ? engine.list() : []])
          .then(async ([s, list]) => {
            const usable = s === 'granted' || s === 'opfs',
              latest = list.find((e) => e.kind === 'latest'),
              p = latest && (await engine.peek(latest.name));
            now.disabled = !usable || !on();
            restore.disabled = !usable;
            status.textContent = !on()
              ? t('autoBakOff')
              : s === 'none'
                ? t('autoBakNo')
                : s === 'prompt'
                  ? t('autoBakLocked')
                  : latest
                    ? ctx.fmt('autoBakAt', { date: when(p?.exported ?? latest.at), books: p?.count ?? '?' })
                    : t('autoBakNone');
          })
          .catch(() => {}),
    );
    return out;
  }
  function noteRow(): HTMLElement {
    const p = make('p', 'bak-note'),
      span = make('span');
    p.append(icon('info'), span);
    live(
      p,
      () =>
        void host.state().then((s) => {
          p.hidden = s !== 'opfs' && s !== 'granted';
          if (p.parentElement) p.parentElement.hidden = p.hidden; // 整行（.set-row）一起藏
          span.textContent =
            s === 'opfs'
              ? t('autoBakOpfs') + ' ' + t(host.canChoose() ? 'autoBakOpfsMove' : 'autoBakOpfsExport')
              : t('autoBakWhere');
        }),
    );
    return p;
  }
  ctx.settings.push(
    { id: 'autoBakStatus', group: 'stoAuto', panel: 'storage', type: 'custom', render: statusRow },
    { id: 'autoBakNote', group: 'stoAuto', panel: 'storage', type: 'custom', render: noteRow },
  );

  // ---- 从自动备份恢复：列出各份（种类、时间、书的数量、大小），恢复走导入的合并 / 替换对话框，也可另存为文件。
  async function listDialog(): Promise<void> {
    const list: AutoEntry[] = await engine.list().catch(() => []),
      d = make('dialog', 'bak-ask ab-list'),
      { head, sync } = dialogHeader({ id: 'autoBakListTitle', onClose: () => d.close() }),
      body = make('div', 'bak-body'),
      rows = make('div', 'set-list');
    d.setAttribute('aria-labelledby', 'autoBakListTitle');
    sync(t('autoBakListTitle'));
    if (!list.length) body.append(make('p', 'bak-summary', t('autoBakEmpty')));
    for (const e of list) {
      const row = make('div', 'set-row ab-item'),
        text = make('div', 'set-text'),
        info = make('small', '', when(e.at) + ' · ' + mb(e.size));
      row.dataset.name = e.name;
      text.append(make('span', 'set-label', t(KIND[e.kind])), info);
      void engine.peek(e.name).then((p) => {
        if (p?.count != null)
          info.textContent = ctx.fmt('autoBakBooks', { date: when(e.at), books: p.count, size: mb(e.size) });
      });
      const save = make('button', 'icon-btn ab-save');
      save.title = t('autoBakSave');
      save.setAttribute('aria-label', save.title);
      save.append(icon('download'));
      // 先弹保存框（把图内嵌进去可能要几秒，晚弹会失去用户手势），再写自带图的单个文件。
      save.onclick = ctx.safe(async () => {
        const target = await ctx.host.files.beginSave('mangaview-backup-' + e.name, types),
          f = target && (await engine.read(e.name));
        if (f) await target.write(await inline(f, imageReader(ctx)));
      });
      const go = button('ab-go', 'autoBakRestore', 'history', async () => {
        const f = await engine.read(e.name),
          data = f && (await readBackup(f, imageReader(ctx)));
        if (!data) return;
        d.close();
        await importBackup(ctx, data);
      });
      row.append(text, save, go);
      rows.append(row);
    }
    if (list.length) body.append(rows);
    const acts = make('div', 'bak-actions'),
      close = make('button', '', t('close'));
    close.type = 'button';
    close.onclick = () => d.close();
    acts.append(close);
    d.append(head, body, acts);
    document.body.append(d);
    await new Promise<void>((resolve) => {
      onClosed(d, () => {
        d.remove();
        resolve();
      });
      d.showModal();
    });
  }

  ctx.autoBackup = {
    async snapshot(kind) {
      if (on()) await engine.snapshot(kind).catch(() => {});
    },
    async offer() {
      const latest = (await engine.list().catch(() => [])).find((e) => e.kind === 'latest'),
        p = latest && (await engine.peek(latest.name));
      if (!latest || !p?.count) return;
      if (
        await ctx.confirm(ctx.fmt('autoBakFound', { date: when(p.exported), books: p.count }), {
          ok: t('autoBakFoundOk'),
        })
      )
        await listDialog();
    },
    run: () => engine.run(),
  };
}
