// 数据文件夹与解压缓存的界面：设置 › 数据里的「数据文件夹」（恢复授权 / 重置 / 选择或更换）「解压缓存上限」「清空解压缓存」三行、启动时要恢复授权的横幅 #dataDir、
// 未选数据文件夹时的选择对话框 #dataDirAsk，以及 ctx.dataDir（ensure / cache，见 panels/types.ts 的 DataDirCtx）。
// 数据文件夹的实现在 platform/web/datadir.ts（ctx.host.data），解压缓存在 platform/web/packcache.ts（由 app.ts 经 install 的第二个参数注入工厂）。
// 规则见 {HiBako_H}/pwa/docs/guide/engineering/data.md「数据文件夹」：启动时只查权限，为 'prompt' 时出横幅、点一下恢复；
// 更换位置时旧位置的解压缓存删掉（datadir.ts 做），备份等用户数据留在原处并提示。
import { extend } from '../core/lang.ts';
import { GB } from '../core/packlru.ts';
import { banner } from '../ui/banner.ts';
import type { BannerHandle } from '../ui/banner.ts';
import { onClosed, backdropClose } from '../ui/dialog.ts';
import { sayKey } from '../ui/dom.ts';
import type { Ctx } from '../types/ctx.ts';
import type { PackCache } from '../types/pack.ts';
import type { DataDirState } from '../types/platform.ts';

extend({
  dataDirTitle: ['Data folder', '数据文件夹', 'データフォルダー', '데이터 폴더'],
  dataDirHint: [
    'Holds the unpacking cache for archives and other large data. Avoid folders synced to cloud drives.',
    '存放压缩包的解压缓存等较大的数据。不要选云盘同步的文件夹。',
    '圧縮ファイルの展開キャッシュなど大きなデータを置きます。クラウドドライブと同期するフォルダーは避けてください。',
    '압축 파일의 압축 해제 캐시 등 큰 데이터를 둡니다. 클라우드 드라이브와 동기화되는 폴더는 피하세요.',
  ],
  dataDirNone: ['Not chosen', '未选择', '未選択', '선택 안 함'],
  dataDirOpfs: [
    'Browser storage (drive C)',
    '浏览器存储（C 盘）',
    'ブラウザーのストレージ（C ドライブ）',
    '브라우저 저장소(C 드라이브)',
  ],
  dataDirLocked: [
    '{name} · access needs restoring',
    '{name} · 需要恢复授权',
    '{name} · アクセスの復元が必要',
    '{name} · 접근 권한 복원 필요',
  ],
  dataDirChoose: ['Choose…', '选择…', '選択…', '선택…'],
  dataDirChange: ['Change…', '更换…', '変更…', '변경…'],
  dataDirRestore: ['Restore access', '恢复授权', 'アクセスを復元', '접근 복원'],
  dataDirReset: ['Reset', '重置', 'リセット', '초기화'],
  dataDirResetAsk: [
    'Stop using this data folder? Its unpacking cache is deleted; backups and other files stay where they are.',
    '不再使用当前的数据文件夹？其中的解压缓存会删除，备份等其他文件留在原处。',
    '現在のデータフォルダーの使用をやめますか？ 展開キャッシュは削除し、バックアップなどのファイルは元の場所に残します。',
    '현재 데이터 폴더를 더 이상 쓰지 않을까요? 압축 해제 캐시는 지우고, 백업 등 다른 파일은 원래 위치에 남깁니다.',
  ],
  dataDirPrompt: [
    'Restore access to the data folder (unpacking cache).',
    '点一下恢复数据文件夹（解压缓存）的访问权限。',
    'データフォルダー（展開キャッシュ）へのアクセスを復元してください。',
    '데이터 폴더(압축 해제 캐시)에 대한 접근 권한을 복원하세요.',
  ],
  dataDirAskText: [
    'Some files in archives have to be unpacked to disk first. Choose a folder for this cache (a "HiBako" folder is created inside it) — avoid folders synced to cloud drives — or use the browser\'s own storage for now (on drive C).',
    '压缩包里的部分文件要先解压到磁盘。请选择存放这些缓存的文件夹（会在里面建一个 HiBako 文件夹），不要选云盘同步的文件夹；也可以暂用浏览器存储（在 C 盘）。',
    '圧縮ファイル内の一部のファイルは先にディスクへ展開する必要があります。キャッシュを置くフォルダーを選んでください（中に「HiBako」フォルダーを作ります）。クラウドドライブと同期するフォルダーは避けてください。ひとまずブラウザーのストレージ（C ドライブ）を使うこともできます。',
    '압축 파일 안의 일부 파일은 먼저 디스크에 풀어야 합니다. 캐시를 둘 폴더를 선택하세요(안에 "HiBako" 폴더를 만듭니다). 클라우드 드라이브와 동기화되는 폴더는 피하세요. 우선 브라우저 저장소(C 드라이브)를 쓸 수도 있습니다.',
  ],
  dataDirAskPick: ['Choose folder', '选择文件夹', 'フォルダーを選択', '폴더 선택'],
  dataDirAskOpfs: [
    'Use browser storage (C:)',
    '暂用浏览器存储（C 盘）',
    'ブラウザーのストレージを使う（C:）',
    '브라우저 저장소 사용(C:)',
  ],
  dataDirMoved: [
    'Data folder changed. The old unpacking cache was deleted; backups and other files stay in the old location.',
    '已更换数据文件夹：旧位置的解压缓存已删除，备份等其他文件留在原处，可自行处理。',
    'データフォルダーを変更しました。古い展開キャッシュは削除しました。バックアップなどのファイルは元の場所に残っています。',
    '데이터 폴더를 바꿨습니다. 이전 압축 해제 캐시는 지웠고, 백업 등 다른 파일은 원래 위치에 남아 있습니다.',
  ],
  dataDirNewer: [
    'This data folder was set up by a newer version of the app. Update the app first.',
    '这个数据文件夹来自更新的版本，请先更新应用。',
    'このデータフォルダーは新しいバージョンで作られています。先にアプリを更新してください。',
    '이 데이터 폴더는 더 새로운 버전에서 만들어졌습니다. 먼저 앱을 업데이트하세요.',
  ],
  dataDirFailed: [
    'This folder cannot be used.',
    '无法使用这个文件夹。',
    'このフォルダーは使用できません。',
    '이 폴더는 사용할 수 없습니다.',
  ],
  packCacheMax: ['Unpacking cache limit', '解压缓存上限', '展開キャッシュの上限', '압축 해제 캐시 한도'],
  packCacheMaxHint: [
    'When it fills up, the archives not opened for the longest time are removed first.',
    '超出时先删除最久没打开的压缩包的缓存。',
    '上限を超えると、最も長く開いていない圧縮ファイルのキャッシュから削除します。',
    '한도를 넘으면 가장 오래 열지 않은 압축 파일의 캐시부터 지웁니다.',
  ],
  packCacheClear: ['Clear unpacking cache', '清空解压缓存', '展開キャッシュを消去', '압축 해제 캐시 지우기'],
  packCacheUsage: ['In use: {size}', '当前占用 {size}', '使用量 {size}', '사용량 {size}'],
  packCacheClearBtn: ['Clear', '清空', '消去', '지우기'],
  packCacheAsk: [
    'Clear the unpacking cache? The cache of archives open right now is kept.',
    '清空解压缓存？正在打开的压缩包的缓存会保留。',
    '展開キャッシュを消去しますか？ 開いている圧縮ファイルのキャッシュは残ります。',
    '압축 해제 캐시를 지울까요? 지금 열려 있는 압축 파일의 캐시는 남습니다.',
  ],
  packCacheCleared: [
    'Unpacking cache cleared',
    '已清空解压缓存',
    '展開キャッシュを消去しました',
    '압축 해제 캐시를 지웠습니다',
  ],
});

/** 解压缓存上限的可选值（GB）与默认值。 */
export const CACHE_SIZES = [1, 2, 5, 10, 20, 50] as const;
const CACHE_DEFAULT = 5;
const usable = (s: DataDirState) => s === 'granted' || s === 'opfs';
const bytes = (n: number) =>
  n >= GB ? (n / GB).toFixed(1).replace(/\.0$/, '') + ' GB' : Math.round(n / 1024 ** 2) + ' MB';
const named = (e: unknown) => (e as { name?: string } | null)?.name;

// 选择对话框（未选数据文件夹时）：选择文件夹 / 暂用浏览器存储 / 取消。沿用自绘确认框的外观（.confirm-box）。
type Answer = 'dir' | 'opfs' | null;
let askBox: { dialog: HTMLDialogElement; run(ctx: Ctx): Promise<Answer> } | null = null;
function askBoxOf(ctx: Ctx) {
  if (askBox) return askBox;
  const { make } = ctx;
  const dialog = make('dialog', 'confirm-box'),
    text = make('p', 'cf-text'),
    row = make('div', 'cf-actions'),
    no = make('button', 'cf-cancel'),
    opfs = make('button', 'dd-opfs'),
    pick = make('button', 'cf-ok primary');
  dialog.id = 'dataDirAsk';
  dialog.setAttribute('role', 'alertdialog');
  text.id = 'dataDirAskText';
  dialog.setAttribute('aria-describedby', text.id);
  row.append(no, opfs, pick);
  dialog.append(text, row);
  document.body.append(dialog);
  let done: ((a: Answer) => void) | null = null;
  const finish = (a: Answer) => {
    const fn = done;
    done = null;
    if (dialog.open) dialog.close();
    fn?.(a);
  };
  no.onclick = () => finish(null);
  opfs.onclick = () => finish('opfs');
  pick.onclick = () => finish('dir');
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    finish(null);
  });
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  onClosed(dialog, () => finish(null));
  backdropClose(dialog, () => finish(null));
  return (askBox = {
    dialog,
    run(c) {
      finish(null);
      text.textContent = c.t('dataDirAskText');
      no.textContent = c.t('cancel');
      opfs.textContent = c.t('dataDirAskOpfs');
      pick.textContent = c.t('dataDirAskPick');
      return new Promise<Answer>((resolve) => {
        done = resolve;
        dialog.showModal();
        pick.focus();
      });
    },
  });
}

export function install(ctx: Ctx, createCache: (maxBytes: () => number) => PackCache): void {
  const { make, icon, t } = ctx,
    host = ctx.host.data;
  ctx.prefs.sync('packCacheMax', null, CACHE_DEFAULT);
  const cache = createCache(() => GB * (Number(ctx.get('packCacheMax')) || CACHE_DEFAULT));

  // 选择 / 更换：换了位置提示旧缓存已删、备份留在原处；布局更新的文件夹不采用。
  async function choose(): Promise<boolean> {
    const before = await host.state(),
      label = host.label();
    try {
      if (!(await host.choose())) return false;
    } catch (e) {
      sayKey(named(e) === 'DataDirNewerError' ? 'dataDirNewer' : 'dataDirFailed', 6000);
      return false;
    }
    if (before !== 'none' && (before === 'opfs' || host.label() !== label)) sayKey('dataDirMoved', 8000);
    return true;
  }
  async function useOpfs(): Promise<boolean> {
    try {
      await host.useOpfs();
      return true;
    } catch {
      sayKey('dataDirFailed', 6000);
      return false;
    }
  }
  ctx.dataDir = {
    async ensure() {
      const s = await host.state();
      if (usable(s)) return true;
      if (s === 'prompt') return host.restore();
      const a = await askBoxOf(ctx).run(ctx);
      return a === 'dir' ? choose() : a === 'opfs' ? useOpfs() : false;
    },
    async cache() {
      return usable(await host.state()) ? cache : null;
    },
  };

  // 启动时：已选的文件夹本次会话还没授权 → 横幅（顶层，书架等对话框打开时也看得见），点一下恢复。
  // 横幅到要显示时才建：未选、用浏览器存储或已授权时页面里没有它。
  let bar: BannerHandle | null = null;
  const hide = () => {
    try {
      bar?.el.hidePopover();
    } catch {}
  };
  const check = () =>
    void host
      .state()
      .then((s) => {
        if (s !== 'prompt') return hide();
        bar ??= banner({
          id: 'dataDir',
          icon: 'folder',
          text: 'dataDirPrompt',
          popover: true,
          actions: [{ key: 'dataDirRestore', primary: true, run: () => void host.restore().finally(check) }],
        });
        bar.show();
      })
      .catch(() => {});
  check();

  // 设置 › 数据。行里的状态随数据文件夹的变化（本窗口或别的窗口）刷新。
  const fills = new Set<() => void>();
  host.onChange(() => {
    check();
    for (const fn of [...fills]) fn();
  });
  const live = (el: Element, fill: () => void) => {
    const run = () => (el.isConnected ? fill() : fills.delete(run));
    fills.add(run);
    fill();
  };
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
  function folderRow(): DocumentFragment {
    const text = make('div', 'set-text'),
      loc = make('div', 'dd-loc'),
      where = make('small', 'dd-where', '…'),
      reset = make('button', 'icon-btn dd-reset'),
      out = document.createDocumentFragment();
    // 位置名后的小 ×：重置（回到未选），确认后才做。
    reset.title = t('dataDirReset');
    reset.setAttribute('aria-label', reset.title);
    reset.append(icon('close'));
    reset.onclick = ctx.safe(async () => {
      if (await ctx.confirm(t('dataDirResetAsk'), { ok: t('dataDirReset'), danger: true })) await host.reset();
    });
    loc.append(where, reset);
    text.append(make('span', 'set-label', t('dataDirTitle')), loc, make('small', '', t('dataDirHint')));
    const restore = button('dd-restore', 'dataDirRestore', 'unlock', () => host.restore()),
      pick = button('dd-choose', 'dataDirChoose', 'folder', choose);
    restore.hidden = reset.hidden = true;
    out.append(text, restore, pick);
    live(
      text,
      () =>
        void host.state().then((s) => {
          const name = host.label() ?? '';
          where.textContent =
            s === 'none'
              ? t('dataDirNone')
              : s === 'opfs'
                ? t('dataDirOpfs')
                : s === 'prompt'
                  ? ctx.fmt('dataDirLocked', { name })
                  : name;
          restore.hidden = s !== 'prompt';
          reset.hidden = s === 'none';
          (pick.lastElementChild as HTMLElement).textContent = t(s === 'none' ? 'dataDirChoose' : 'dataDirChange');
        }),
    );
    return out;
  }
  function clearRow(): DocumentFragment {
    const text = make('div', 'set-text'),
      used = make('small', 'dd-usage', ctx.fmt('packCacheUsage', { size: '…' })),
      out = document.createDocumentFragment();
    text.append(make('span', 'set-label', t('packCacheClear')), used);
    const fill = () =>
      void cache
        .usage()
        .then((n) => (used.textContent = ctx.fmt('packCacheUsage', { size: bytes(n) })))
        .catch(() => {});
    const clear = button('danger dd-clear', 'packCacheClearBtn', 'trash', async () => {
      if (!(await ctx.confirm(t('packCacheAsk'), { ok: t('packCacheClearBtn'), danger: true }))) return;
      await cache.clear();
      sayKey('packCacheCleared');
      fill();
    });
    out.append(text, clear);
    live(text, fill);
    return out;
  }
  ctx.settings.push(
    { id: 'dataDir', group: 'data', type: 'custom', render: folderRow },
    {
      id: 'packCacheMax',
      group: 'data',
      type: 'choice',
      label: 'packCacheMax',
      hint: 'packCacheMaxHint',
      options: CACHE_SIZES.map((n) => ({ value: n, text: n + ' GB' })),
      get: () => Number(ctx.get('packCacheMax')) || CACHE_DEFAULT,
      set: (v) => ctx.put('packCacheMax', Number(v)),
    },
    { id: 'packCacheClear', group: 'data', type: 'custom', render: clearRow },
  );
}
