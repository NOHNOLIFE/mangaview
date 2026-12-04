// 应用数据导入 / 导出的界面（「存储与备份」面板的「导入与导出」组与存储占用、清除全部数据，导入时的合并 / 替换对话框）；数据逻辑在 core/backup.ts。
// 导入（合并或替换）之前经 ctx.autoBackup.snapshot('restore') 另存一份自动备份；从自动备份恢复（panels/autobackup.ts）也走 importBackup。
// 导入的文件里按摘要引用的记忆图（自动备份的格式）从存储位置的 backups/images/ 读回（imageReader，限时；读不到的跳过）。
import { extend } from '../core/lang.ts';
import { storage } from '../core/store.ts';
import { build, parse, merge, replace, BackupError } from '../core/backup.ts';
import { withTimeout } from '../core/async.ts';
import { dialogHeader, onClosed } from '../ui/dialog.ts';
import { say, sayKey } from '../ui/dom.ts';
import type { Ctx } from '../types/ctx.ts';
import type { SessionSchema } from '../types/prefs.ts';
import type { FileTypeFilter, QuotaInfo } from '../types/platform.ts';
import type { BackupData, BackupEnv, ImageReader } from '../core/backup.ts';

extend({
  bakPackPass: [
    'Passwords you chose to remember for archives are included in backups, unencrypted.',
    '备份含已记住的压缩包密码（未加密）。',
    '記憶した圧縮ファイルのパスワードもバックアップに含まれます（暗号化されません）。',
    '기억한 압축 파일 비밀번호도 백업에 포함됩니다(암호화되지 않음).',
  ],
  bakNote: [
    'Backups include book records, tags, bookmarks, reading positions, settings and thumbnails, but not the original files or folder access. After importing on another computer or browser, reconnect each folder.',
    '备份包含书目记录、标签、书签、阅读位置、设置和缩略图，不含原文件和文件夹访问权限。换电脑或换浏览器导入后，需要重新关联文件夹。',
    'バックアップには本の記録・タグ・しおり・読書位置・設定・サムネイルが含まれますが、元のファイル本体とフォルダーへのアクセス権は含まれません。別の PC やブラウザーで読み込んだ後は、フォルダーを再度関連付けてください。',
    '백업에는 책 기록, 태그, 책갈피, 읽기 위치, 설정, 썸네일이 포함되며 원본 파일과 폴더 접근 권한은 포함되지 않습니다. 다른 컴퓨터나 브라우저에서 가져온 뒤에는 폴더를 다시 연결하세요.',
  ],
  bakExport: ['Export data', '导出数据', 'データを書き出す', '데이터 내보내기'],
  bakExportBtn: ['Export', '导出', '書き出す', '내보내기'],
  bakExportHint: [
    'Save a JSON backup file.',
    '保存为 JSON 备份文件。',
    'JSON バックアップファイルとして保存します。',
    'JSON 백업 파일로 저장합니다.',
  ],
  bakImport: ['Import data', '导入数据', 'データを読み込む', '데이터 가져오기'],
  bakImportBtn: ['Import', '导入', '読み込む', '가져오기'],
  bakImportHint: [
    'Restore from a backup file by merging or replacing.',
    '从备份文件恢复，可选择合并或替换。',
    'バックアップから復元します。統合か置き換えを選べます。',
    '백업 파일에서 복원합니다. 병합 또는 바꾸기를 선택할 수 있습니다.',
  ],
  bakStorage: ['Storage', '存储占用', 'ストレージ', '저장 공간'],
  bakCounts: [
    '{books} books · {thumbs} thumbnails',
    '{books} 本书 · {thumbs} 张缩略图',
    '{books} 冊 · サムネイル {thumbs} 枚',
    '책 {books}권 · 썸네일 {thumbs}개',
  ],
  bakUsage: [
    '{used} of {quota} ({p}%)',
    '{used} / 上限 {quota}（{p}%）',
    '{used} / 上限 {quota}（{p}%）',
    '{used} / 한도 {quota} ({p}%)',
  ],
  bakClear: ['Clear all data', '清除全部数据', 'すべてのデータを消去', '모든 데이터 지우기'],
  bakClearBtn: ['Clear', '清除', '消去', '지우기'],
  bakClearHint: [
    'Removes books, reading positions and thumbnails from this browser. The original files are not deleted.',
    '清空本浏览器中的书目、阅读进度和缩略图，不会删除原文件。',
    'このブラウザーの本・読書位置・サムネイルを消去します。元のファイルは削除されません。',
    '이 브라우저의 책, 읽기 위치, 썸네일을 지웁니다. 원본 파일은 삭제되지 않습니다.',
  ],
  bakExporting: ['Exporting…', '正在导出…', '書き出し中…', '내보내는 중…'],
  bakImporting: ['Importing…', '正在导入…', '読み込み中…', '가져오는 중…'],
  bakExported: [
    'Exported {books} books and {thumbs} thumbnails',
    '已导出 {books} 本书、{thumbs} 张缩略图',
    '{books} 冊とサムネイル {thumbs} 枚を書き出しました',
    '책 {books}권과 썸네일 {thumbs}개를 내보냈습니다',
  ],
  bakInvalid: [
    'This file is damaged or not in the expected format. Nothing was changed.',
    '文件已损坏或格式不正确，未做任何修改。',
    'ファイルが壊れているか形式が正しくありません。何も変更していません。',
    '파일이 손상되었거나 형식이 올바르지 않습니다. 아무것도 변경하지 않았습니다.',
  ],
  bakNotBackup: [
    'This is not a MangaView backup file. Nothing was changed.',
    '这不是 MangaView 备份文件，未做任何修改。',
    'MangaView のバックアップファイルではありません。何も変更していません。',
    'MangaView 백업 파일이 아닙니다. 아무것도 변경하지 않았습니다.',
  ],
  bakNewer: [
    'This backup comes from a newer version of MangaView. Update the app and try again.',
    '该备份来自更新版本的 MangaView，请先更新应用再导入。',
    '新しいバージョンの MangaView で作成されたバックアップです。アプリを更新してから読み込んでください。',
    '더 새로운 버전의 MangaView에서 만든 백업입니다. 앱을 업데이트한 뒤 다시 시도하세요.',
  ],
  bakAskTitle: ['Import backup', '导入备份', 'バックアップを読み込む', '백업 가져오기'],
  bakSummary: [
    '{books} books and {thumbs} thumbnails, exported {date}.',
    '包含 {books} 本书、{thumbs} 张缩略图，导出于 {date}。',
    '{books} 冊とサムネイル {thumbs} 枚（{date} に書き出し）。',
    '책 {books}권, 썸네일 {thumbs}개 ({date} 내보냄).',
  ],
  bakMerge: ['Merge', '合并', '統合', '병합'],
  bakReplace: ['Replace', '替换', '置き換え', '바꾸기'],
  bakBack: ['Back', '返回', '戻る', '뒤로'],
  bakMergeHint: [
    "Keep this device's books and reading positions and add the books that are only in the backup. Tags, bookmarks, presets and saved play lists are combined; settings are taken from the backup.",
    '保留本机的书和已有的阅读位置，补上备份里多出来的书；标签、书签、预设和收藏的播放列表取并集；设置以备份为准。',
    'この端末の本と読書位置を残し、バックアップにだけある本を追加します。タグ・しおり・プリセット・保存した再生リストは統合し、設定はバックアップのものになります。',
    '이 기기의 책과 읽기 위치는 유지하고 백업에만 있는 책을 추가합니다. 태그, 책갈피, 프리셋, 저장한 재생 목록은 합치고 설정은 백업 내용을 따릅니다.',
  ],
  bakReplaceHint: [
    'Delete all books, thumbnails and settings on this device, then restore the backup.',
    '删除本机全部书目、缩略图和设置，然后恢复备份内容。',
    'この端末の本・サムネイル・設定をすべて削除してからバックアップを復元します。',
    '이 기기의 모든 책, 썸네일, 설정을 삭제한 뒤 백업을 복원합니다.',
  ],
  bakReplaceTitle: [
    'Replace all data?',
    '替换全部数据？',
    'すべてのデータを置き換えますか？',
    '모든 데이터를 바꿀까요?',
  ],
  bakReplaceWarn: [
    'Everything stored in this browser (books, reading positions, tags, bookmarks, thumbnails and settings) will be deleted and cannot be recovered. The original files are not affected.',
    '本浏览器中现有的书目、阅读进度、标签、书签、缩略图和设置都将被删除且无法恢复。原文件不受影响。',
    'このブラウザーに保存されている本・読書位置・タグ・しおり・サムネイル・設定はすべて削除され、元に戻せません。元のファイルには影響しません。',
    '이 브라우저에 저장된 책, 읽기 위치, 태그, 책갈피, 썸네일, 설정이 모두 삭제되며 복구할 수 없습니다. 원본 파일에는 영향이 없습니다.',
  ],
  bakReplaceNow: ['Delete and replace', '删除并替换', '削除して置き換え', '삭제하고 바꾸기'],
  bakMerged: [
    'Import complete: {added} books added, {merged} merged.',
    '导入完成：新增 {added} 本，合并 {merged} 本。',
    '読み込み完了：{added} 冊追加、{merged} 冊統合。',
    '가져오기 완료: {added}권 추가, {merged}권 병합.',
  ],
  bakReplaced: [
    'Import complete: {books} books restored.',
    '导入完成：已恢复 {books} 本书。',
    '読み込み完了：{books} 冊を復元しました。',
    '가져오기 완료: 책 {books}권 복원.',
  ],
  bakRelink: [
    'Reconnect their folders to read imported books.',
    '导入的书需重新关联文件夹后才能阅读。',
    '読み込んだ本はフォルダーを再度関連付けると読めます。',
    '가져온 책은 폴더를 다시 연결해야 읽을 수 있습니다.',
  ],
});
const DONE = 'mv-backup-result' satisfies keyof SessionSchema;
export const types: FileTypeFilter[] = [{ description: 'MangaView backup', accept: { 'application/json': ['.json'] } }];
const size = (n: number | undefined): string =>
  typeof n !== 'number' || !Number.isFinite(n)
    ? '?'
    : n < 1024
      ? n + ' B'
      : n < 1048576
        ? (n / 1024).toFixed(1) + ' KB'
        : n < 1073741824
          ? (n / 1048576).toFixed(1) + ' MB'
          : (n / 1073741824).toFixed(2) + ' GB';
// 数据逻辑在 core/backup.ts，会话相关的依赖在这里接上。
export const env = (ctx: Ctx): BackupEnv => ({
  flush: ctx.flush,
  books: ctx.books,
  select: ctx.select,
  storage: storage(),
});
async function exportData(ctx: Ctx): Promise<void> {
  const d = new Date(),
    name = `mangaview-backup-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
  // 先弹保存框：生成文件可能较慢，之后再调用会失去用户手势（没有保存框的浏览器，目标的 write 触发下载）。
  const target = await ctx.host.files.beginSave(name, types);
  if (!target) return;
  sayKey('bakExporting', 120000);
  const out = await build(env(ctx));
  await target.write(out.blob);
  say(ctx.fmt('bakExported', { books: out.books, thumbs: out.thumbs }));
}

// 小对话框：第一步选合并 / 替换，选替换时再确认一次。返回 'merge' | 'replace' | null。
type ImportMode = 'merge' | 'replace';
function ask(ctx: Ctx, data: BackupData): Promise<ImportMode | null> {
  const { make, t } = ctx,
    d = make('dialog', 'bak-ask');
  d.setAttribute('aria-labelledby', 'bakAskTitle');
  document.body.append(d);
  const date = new Date(data.exported),
    when = isNaN(date.getTime()) ? '?' : date.toLocaleString(ctx.lang);
  const button = (key: string, cls: string, fn: () => void) => {
    const b = make('button', cls, t(key));
    b.type = 'button';
    b.onclick = fn;
    return b;
  };
  return new Promise((resolve) => {
    let result: ImportMode | null = null;
    const done = (v: ImportMode) => {
      result = v;
      d.close();
    };
    function step(warn: boolean): void {
      const { head, sync } = dialogHeader({ id: 'bakAskTitle', onClose: () => d.close() }),
        body = make('div', 'bak-body'),
        acts = make('div', 'bak-actions');
      sync(t(warn ? 'bakReplaceTitle' : 'bakAskTitle'));
      if (warn) {
        const p = make('p', 'bak-warn');
        p.append(ctx.icon('alert'), make('span', '', t('bakReplaceWarn')));
        body.append(p);
        acts.append(
          button('bakBack', '', () => step(false)),
          button('bakReplaceNow', 'danger', () => done('replace')),
        );
      } else {
        const choice = (key: string, hint: string) => {
          const el = make('div', 'bak-choice');
          el.append(make('strong', '', t(key)), make('span', '', t(hint)));
          return el;
        };
        const note = make('p', 'bak-note');
        note.append(ctx.icon('info'), make('span', '', t('bakNote')));
        body.append(
          make(
            'p',
            'bak-summary',
            ctx.fmt('bakSummary', { books: data.books.length, thumbs: data.thumbs.length, date: when }),
          ),
          choice('bakMerge', 'bakMergeHint'),
          choice('bakReplace', 'bakReplaceHint'),
          note,
        );
        acts.append(
          button('cancel', '', () => d.close()),
          button('bakReplace', 'danger', () => step(true)),
          button('bakMerge', 'primary', () => done('merge')),
        );
      }
      d.replaceChildren(head, body, acts);
      (warn ? (acts.firstChild as HTMLElement) : (acts.lastChild as HTMLElement)).focus();
    }
    onClosed(d, () => {
      d.remove();
      resolve(result);
    });
    step(false);
    d.showModal();
  });
}
// 按摘要读存储位置 backups/images/ 里的图（自动备份引用的记忆图）：位置不可用、没有或读不出（限时）都为 null。
const READ = 5000;
export function imageReader(ctx: Ctx): ImageReader {
  let dir: ReturnType<Ctx['host']['data']['images']> | null = null;
  return async (name) => {
    const imgs = await (dir ??= ctx.host.data.images().catch(() => null));
    return imgs ? withTimeout(imgs.read(name), READ).catch(() => null) : null;
  };
}
// 读备份文件：格式不对时提示并返回 null（未改动任何数据）。image：读回按摘要引用的图。
export async function readBackup(file: File, image?: ImageReader): Promise<BackupData | null> {
  try {
    return await parse(file, image);
  } catch (e) {
    if (e instanceof BackupError) {
      sayKey(e.key, 8000);
      return null;
    }
    throw e;
  }
}
async function importData(ctx: Ctx): Promise<void> {
  const file = await ctx.host.files.openFile(types);
  const data = file && (await readBackup(file, imageReader(ctx)));
  if (data) await importBackup(ctx, data);
}
/** 问合并 / 替换，先另存一份自动备份，再导入并重新载入。 */
export async function importBackup(ctx: Ctx, data: BackupData): Promise<void> {
  const mode = await ask(ctx, data);
  if (!mode) return;
  sayKey('bakImporting', 120000);
  await ctx.autoBackup.snapshot('restore');
  let result: SessionSchema['mv-backup-result'];
  // 其他窗口先停止写入，导入后与本窗口一起重新载入（windows.ts）。
  await ctx.hold();
  try {
    if (mode === 'merge') {
      const r = await merge(env(ctx), data);
      result = ['bakMerged', r, r.added > 0];
    } else {
      await replace(env(ctx), data);
      result = ['bakReplaced', { books: data.books.length }, data.books.length > 0];
    }
  } finally {
    ctx.reloadOthers(mode);
  }
  // 重新载入页面，让书架、当前书和各模块状态都从存储重新读取；结果提示在载入后按导入后的语言显示。
  storage().session.set(DONE, JSON.stringify(result));
  ctx.host.windows.reload();
}

// 存储占用（缩略图张数、配额估算）读一次缓存 1 分钟：设置面板反复打开、面板里任一项改动后重画都不重读。
const USAGE_TTL = 60000;
interface UsageCache {
  at: number;
  read: Promise<[number, QuotaInfo | null]>;
}
let usageCache: UsageCache | null = null;
const readUsage = (ctx: Ctx): Promise<[number, QuotaInfo | null]> =>
  usageCache && Date.now() - usageCache.at < USAGE_TTL
    ? usageCache.read
    : (usageCache = {
        at: Date.now(),
        read: Promise.all([storage().thumbs.count(), ctx.host.system.quota()]).catch((e) => {
          usageCache = null;
          throw e;
        }),
      }).read;
function usage(ctx: Ctx): DocumentFragment {
  const { make, t } = ctx,
    text = make('div', 'set-text'),
    value = make('span', 'bak-usage', '…'),
    out = document.createDocumentFragment();
  const counts = make('small', '', ctx.fmt('bakCounts', { books: ctx.books.size, thumbs: '…' }));
  text.append(make('span', 'set-label', t('bakStorage')), counts);
  out.append(text, value);
  readUsage(ctx)
    .then(([n, est]) => {
      counts.textContent = ctx.fmt('bakCounts', { books: ctx.books.size, thumbs: n });
      value.textContent = est
        ? ctx.fmt('bakUsage', {
            used: size(est.usage),
            quota: size(est.quota),
            p: est.quota ? Math.round(((est.usage ?? NaN) / est.quota) * 100) : 0,
          })
        : '';
    })
    .catch(() => {
      value.textContent = '';
    });
  return out;
}
export function install(ctx: Ctx): void {
  const done = storage().session.get(DONE);
  storage().session.remove(DONE);
  if (done)
    try {
      const [key, vars, relink] = JSON.parse(done);
      setTimeout(() => say(ctx.fmt(key, vars) + (relink ? ' ' + ctx.t('bakRelink') : ''), 8000), 300);
    } catch {}
  ctx.settings.push(
    {
      id: 'bakNote',
      group: 'stoMove',
      panel: 'storage',
      type: 'custom',
      render() {
        const p = ctx.make('p', 'bak-note');
        p.append(ctx.icon('info'), ctx.make('span', '', ctx.t('bakNote')));
        return p;
      },
    },
    {
      id: 'bakPackPass',
      group: 'stoMove',
      panel: 'storage',
      type: 'custom',
      render() {
        const p = ctx.make('p', 'bak-note');
        p.append(ctx.icon('lock'), ctx.make('span', '', ctx.t('bakPackPass'))); // 记住的压缩包密码是明文（source.pass，@sync）
        return p;
      },
    },
    {
      id: 'bakExport',
      group: 'stoMove',
      panel: 'storage',
      type: 'button',
      label: 'bakExport',
      hint: 'bakExportHint',
      action: 'bakExportBtn',
      icon: 'download',
      run: () => exportData(ctx),
    },
    {
      id: 'bakImport',
      group: 'stoMove',
      panel: 'storage',
      type: 'button',
      label: 'bakImport',
      hint: 'bakImportHint',
      action: 'bakImportBtn',
      icon: 'upload',
      run: () => importData(ctx),
    },
    { id: 'bakStorage', group: 'stoLoc', panel: 'storage', type: 'custom', render: () => usage(ctx) },
    {
      id: 'bakClear',
      group: 'stoLoc',
      panel: 'storage',
      type: 'button',
      label: 'bakClear',
      hint: 'bakClearHint',
      action: 'bakClearBtn',
      icon: 'trash',
      danger: true,
      run: async () => {
        await ctx.actions.clear();
      },
    },
  );
}
