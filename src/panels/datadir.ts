// 存储位置（代码里叫数据文件夹）与解压缓存的界面：「存储与备份」面板里的「存储位置」（恢复授权 / 改回浏览器存储 / 选择或更换）「解压缓存上限」「清空解压缓存」三行、
// 启动时要恢复授权的横幅 #dataDir，以及 ctx.dataDir（cache，见 panels/types.ts 的 DataDirCtx）。
// 默认用浏览器存储，不弹框询问；浏览器不支持选文件夹（host.canChoose()）时不显示「选择 / 更换」。
// 数据文件夹的实现在 platform/web/datadir.ts（ctx.host.data），解压缓存在 platform/web/packcache.ts（由 app.ts 经 install 的第二个参数注入工厂）；
// 上限的可选值与默认值（10GB）在 core/packlru.ts（CACHE_SIZES / CACHE_DEFAULT，播放器建议调到多少也用它）。
// 规则见 {HiBako_H}/pwa/docs/guide/engineering/data.md「存储位置」：启动时只查权限，为 'prompt' 时出横幅、点一下恢复；
// 更换位置时旧位置的解压缓存删掉（datadir.ts 做），备份等用户数据留在原处并提示；换到的文件夹里已有自动备份时问要不要恢复（ctx.autoBackup.offer）。
import { extend } from '../core/lang.ts';
import { CACHE_DEFAULT, CACHE_SIZES, GB } from '../core/packlru.ts';
import { banner } from '../ui/banner.ts';
import type { BannerHandle } from '../ui/banner.ts';
import { sayKey } from '../ui/dom.ts';
import type { Ctx } from '../types/ctx.ts';
import type { PackCache } from '../types/pack.ts';
import type { DataDirState } from '../types/platform.ts';

extend({
  dataDirTitle: ['Storage location', '存储位置', '保存場所', '저장 위치'],
  dataDirHint: [
    "Holds the automatic backups and the unpacking cache for archives. By default it is the browser's own storage, on the system drive, which is cleared together with the browser's data. Choose another folder to keep backups safe or to save space on the system drive. A cloud-synced folder suits backups, but the unpacking cache would be synced too.",
    '存放自动备份和压缩包的解压缓存。默认在浏览器存储里（位于系统盘，清除浏览器数据时一起清掉）。想让备份更安全或节省系统盘空间，可换到其他文件夹；云盘同步的文件夹适合放备份，但解压缓存也会被同步。',
    '自動バックアップと圧縮ファイルの展開キャッシュを置きます。既定はブラウザーのストレージ（システムドライブ上、ブラウザーのデータを消去すると一緒に消えます）です。バックアップを安全に残したいときやシステムドライブの空きを空けたいときは別のフォルダーに変えられます。クラウド同期のフォルダーはバックアップには向きますが、展開キャッシュも同期されます。',
    '자동 백업과 압축 파일의 압축 해제 캐시를 둡니다. 기본은 브라우저 저장소(시스템 드라이브, 브라우저 데이터를 지우면 함께 지워짐)입니다. 백업을 안전하게 두거나 시스템 드라이브 공간을 아끼려면 다른 폴더로 바꿀 수 있습니다. 클라우드 동기화 폴더는 백업에는 알맞지만 압축 해제 캐시도 동기화됩니다.',
  ],
  dataDirHintFixed: [
    "Holds the automatic backups and the unpacking cache for archives, in the browser's own storage.",
    '存放自动备份和压缩包的解压缓存，在浏览器存储里。',
    '自動バックアップと圧縮ファイルの展開キャッシュをブラウザーのストレージに置きます。',
    '자동 백업과 압축 파일의 압축 해제 캐시를 브라우저 저장소에 둡니다.',
  ],
  dataDirNone: [
    'Not available in this browser',
    '这个浏览器不支持',
    'このブラウザーでは使えません',
    '이 브라우저에서는 쓸 수 없음',
  ],
  dataDirOpfs: [
    'Browser storage (default)',
    '浏览器存储（默认）',
    'ブラウザーのストレージ（既定）',
    '브라우저 저장소(기본)',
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
  dataDirReset: [
    'Back to browser storage',
    '改回浏览器存储',
    'ブラウザーのストレージに戻す',
    '브라우저 저장소로 되돌리기',
  ],
  dataDirResetAsk: [
    'Stop using this folder and go back to browser storage? Its unpacking cache is deleted; backups and other files stay where they are.',
    '不再使用这个文件夹，改回浏览器存储？其中的解压缓存会删除，备份等其他文件留在原处。',
    'このフォルダーの使用をやめてブラウザーのストレージに戻しますか？ 展開キャッシュは削除し、バックアップなどのファイルは元の場所に残します。',
    '이 폴더를 더 이상 쓰지 않고 브라우저 저장소로 되돌릴까요? 압축 해제 캐시는 지우고, 백업 등 다른 파일은 원래 위치에 남깁니다.',
  ],
  dataDirResetOk: ['Go back', '改回', '戻す', '되돌리기'],
  dataDirPrompt: [
    'Restore access to the storage folder (automatic backups, unpacking cache).',
    '点一下恢复存储文件夹（自动备份、解压缓存）的访问权限。',
    '保存先フォルダー（自動バックアップ・展開キャッシュ）へのアクセスを復元してください。',
    '저장 폴더(자동 백업, 압축 해제 캐시)에 대한 접근 권한을 복원하세요.',
  ],
  dataDirMoved: [
    'Storage location changed. The old unpacking cache was deleted; backups and other files stay in the old location.',
    '已更换存储位置：旧位置的解压缓存已删除，备份等其他文件留在原处，可自行处理。',
    '保存場所を変更しました。古い展開キャッシュは削除しました。バックアップなどのファイルは元の場所に残っています。',
    '저장 위치를 바꿨습니다. 이전 압축 해제 캐시는 지웠고, 백업 등 다른 파일은 원래 위치에 남아 있습니다.',
  ],
  dataDirNewer: [
    'This folder was set up by a newer version of the app. Update the app first.',
    '这个文件夹来自更新的版本，请先更新应用。',
    'このフォルダーは新しいバージョンで作られています。先にアプリを更新してください。',
    '이 폴더는 더 새로운 버전에서 만들어졌습니다. 먼저 앱을 업데이트하세요.',
  ],
  dataDirFailed: [
    'This folder cannot be used.',
    '无法使用这个文件夹。',
    'このフォルダーは使用できません。',
    '이 폴더는 사용할 수 없습니다.',
  ],
  packCacheMax: ['Unpacking cache limit', '解压缓存上限', '展開キャッシュの上限', '압축 해제 캐시 한도'],
  packCacheMaxHint: [
    'Compressed or encrypted files in archives are kept here once viewed, so they open without unpacking again. A single file is cached only up to half the limit; larger videos can only be unpacked while playing, which is slow, so raise the limit if your archives hold large videos, or better, unpack them before adding. When it fills up, the archives not opened for the longest time go first.',
    '压缩包里压缩过或加密的文件，看过一次后存在这里，再看不用重新解压。单个文件最多缓存上限的一半，更大的视频只能边解压边播放（很慢）：包里有大视频时调高，最好先解压再添加。超出时先删最久没打开的压缩包的缓存。',
    '圧縮ファイル内の圧縮・暗号化されたファイルは、一度見るとここに保存され、次は展開し直さずに開けます。1 ファイルは上限の半分までしか保存せず、それより大きい動画は再生しながら展開するため遅くなります。大きな動画を含む場合は上限を上げるか、できれば展開してから追加してください。上限を超えると、最も長く開いていない圧縮ファイルのキャッシュから削除します。',
    '압축 파일 안의 압축·암호화된 파일은 한 번 보면 여기에 저장되어 다음에는 다시 풀지 않고 열립니다. 파일 하나는 한도의 절반까지만 저장하며, 더 큰 동영상은 재생하면서 풀어야 해서 느립니다. 큰 동영상이 있으면 한도를 높이거나, 되도록 압축을 푼 뒤 추가하세요. 한도를 넘으면 가장 오래 열지 않은 압축 파일의 캐시부터 지웁니다.',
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

const usable = (s: DataDirState) => s === 'granted' || s === 'opfs';
const bytes = (n: number) =>
  n >= GB ? (n / GB).toFixed(1).replace(/\.0$/, '') + ' GB' : Math.round(n / 1024 ** 2) + ' MB';
const named = (e: unknown) => (e as { name?: string } | null)?.name;

export function install(ctx: Ctx, createCache: (maxBytes: () => number) => PackCache): void {
  const { make, icon, t } = ctx,
    host = ctx.host.data;
  ctx.prefs.sync('packCacheMax', null, CACHE_DEFAULT);
  const cache = createCache(() => GB * (Number(ctx.get('packCacheMax')) || CACHE_DEFAULT));

  // 选择 / 更换：换走的位置有缓存或是所选文件夹时，提示旧缓存已删、备份等留在原处；布局更新的文件夹不采用。
  async function choose(): Promise<boolean> {
    const label = host.label(),
      had = await cache.usage().catch(() => 0);
    try {
      if (!(await host.choose())) return false;
    } catch (e) {
      sayKey(named(e) === 'DataDirNewerError' ? 'dataDirNewer' : 'dataDirFailed', 6000);
      return false;
    }
    if (host.label() !== label && (had > 0 || label !== null)) sayKey('dataDirMoved', 8000);
    await ctx.autoBackup.offer();
    return true;
  }
  ctx.dataDir = {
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

  // 「存储与备份」面板。行里的状态随存储位置的变化（本窗口或别的窗口）刷新。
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
    // 位置名后的小垃圾桶：不再用所选文件夹、改回浏览器存储（确认后才做）；只在用着所选文件夹时显示。
    reset.title = t('dataDirReset');
    reset.setAttribute('aria-label', reset.title);
    reset.append(icon('trash'));
    reset.onclick = ctx.safe(async () => {
      if (await ctx.confirm(t('dataDirResetAsk'), { ok: t('dataDirResetOk'), danger: true })) await host.reset();
    });
    loc.append(where, reset);
    const can = host.canChoose();
    text.append(
      make('span', 'set-label', t('dataDirTitle')),
      loc,
      make('small', '', t(can ? 'dataDirHint' : 'dataDirHintFixed')),
    );
    const restore = button('dd-restore', 'dataDirRestore', 'unlock', () => host.restore()),
      pick = button('dd-choose', 'dataDirChoose', 'folder', choose);
    restore.hidden = reset.hidden = true;
    pick.hidden = !can;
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
          reset.hidden = host.label() === null;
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
    { id: 'dataDir', group: 'stoLoc', panel: 'storage', type: 'custom', render: folderRow },
    {
      id: 'packCacheMax',
      group: 'stoCache',
      panel: 'storage',
      type: 'choice',
      label: 'packCacheMax',
      hint: 'packCacheMaxHint',
      options: CACHE_SIZES.map((n) => ({ value: n, text: n + ' GB' })),
      get: () => Number(ctx.get('packCacheMax')) || CACHE_DEFAULT,
      set: (v) => ctx.put('packCacheMax', Number(v)),
    },
    { id: 'packCacheClear', group: 'stoCache', panel: 'storage', type: 'custom', render: clearRow },
  );
}
