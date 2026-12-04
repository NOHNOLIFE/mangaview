// 导出书籍的对话框（#exportDialog；书卡片「更多」菜单与批量操作菜单的「导出…」经 openExport 打开）。提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md。
// 四步，都在这一个对话框里：
// 1. 设置：标题「导出 N 本书」、书名列表；形式二选一「文件夹」「压缩包（.zip，不压缩）」（首次默认压缩包，之后记住上次的选择：布局类偏好 exportForm，值沿用 'cbz'）；
//    勾选项「导出后启用新文件包」与一句说明（首次不勾，之后记住上次的选择：布局类偏好 exportRepoint）；
//    按书的情况列出提醒（找不到的书将跳过、加密包导出后没有密码、锁着的先问密码、压缩包超过 4GB、含大的媒体、虚拟书整文件复制、找不到的文件跳过）；
//    「选择位置并导出」「取消」。
// 2. 点「选择位置并导出」：同一次点击里调用 ctx.host.files.pickWriteFolder（保住用户手势）；按 rulesFor(ctx.host.system.platform()) 检查全部导出名，
//    有不合法的就换成改写表（每行「原名 → 改写后」，改动的字符高亮），按钮只有「全部改写并继续」「取消」；整批都合法时不出现。
// 3. 进度：先经 ctx.packPass 解锁加密包（放弃的书跳过）；整批一个按字节的进度条、当前书名与文件名、「取消」；逐本、逐文件串行（core/exportrun.ts）。
//    进行中 Esc、关闭按钮等同「取消」（中止当前写入并清掉这本书已写出的部分，已完成的书保留），点背景不关闭。
//    勾了「导出后启用新文件包」时，写完后对能启用的书逐本启用（shelf/repoint.ts repoint；进度里写「正在启用新文件包…」）。
// 4. 结果：成功几本；失败的书与原因；没导出的书（找不到、没解锁、已取消）；改写过名字的；跳过的文件；启用了新文件包的书与原位置（供用户自行清理）、
//    没有启用的书与原因（散图图集、有找不到的文件、读不了新文件包）；压缩包另提示「包与同名 .hib 要一起移动、改名」。按钮「完成」。
// 计划与写出的规则在 core/exportplan.ts、core/exportrun.ts；这里只做界面与装配（读经 ctx.resolver.openRaw / openText，压缩包与存档容器经 pack/zipwrite.ts zipWriter，
// 随存档带出的记忆图从缩略图库取：storage().thumbs）。
import type { Ctx } from '../types/ctx.ts';
import type { Book, ReadingAnchor } from '../types/model.ts';
import type { ReadingPosKey } from '../types/prefs.ts';
import type { WriteFolder } from '../types/platform.ts';
import type { BookPlan, ExportForm } from '../core/exportplan.ts';
import type { ExportJob, ExportOutcome, ExportProgress, ExportResult, SliceReason } from '../core/exportrun.ts';
import type { FixedName, NameRules } from '../core/filename.ts';
import { extend } from '../core/lang.ts';
import { t, fmt } from '../core/locale.ts';
import { PACK_EXT, notesOf, originBooks, planBook, sizeText } from '../core/exportplan.ts';
import { storage } from '../core/store.ts';
import { exportBooks } from '../core/exportrun.ts';
import { fixName, rulesFor } from '../core/filename.ts';
import { make, icon, say } from '../ui/dom.ts';
import { backdropClose, dialogHeader, onClosed } from '../ui/dialog.ts';
import { midName } from '../ui/names.ts';
import { bookName } from '../ui/virtmark.ts';
import { zipWriter } from '../pack/zipwrite.ts';
import { sliceMedia } from '../media/slice.ts';
import type { RepointReport } from './repoint.ts';
import { install as installRepoint, repoint } from './repoint.ts';

declare const __MV_VERSION__: string; // 构建时注入的应用版本（vite.config.ts 的 define，类型另见 vite-env.d.ts）

extend({
  exportMenu: ['Export…', '导出…', 'エクスポート…', '내보내기…'],
  bulkExport: ['Export… ({n})', '导出… {n}', 'エクスポート… {n}', '내보내기… {n}'],
  exportTitleOne: ['Export a book', '导出 1 本书', '1 冊をエクスポート', '책 1권 내보내기'],
  exportTitle: ['Export {n} books', '导出 {n} 本书', '{n} 冊をエクスポート', '책 {n}권 내보내기'],
  exportAs: ['Export as', '导出为', 'エクスポート形式', '내보내기 형식'],
  exportCbz: [
    'Archive (.zip, uncompressed)',
    '压缩包（.zip，不压缩）',
    'アーカイブ（.zip、無圧縮）',
    '압축 파일(.zip, 무압축)',
  ],
  exportGo: ['Choose location and export', '选择位置并导出', '保存先を選んでエクスポート', '위치를 선택하고 내보내기'],
  exportNoteMissing: [
    'These books cannot be found and will be skipped:',
    '这些书找不到，将跳过：',
    '次の本は見つからないため、スキップします：',
    '다음 책은 찾을 수 없어 건너뜁니다:',
  ],
  exportNoteEnc: [
    'Encrypted archives: the exported copies have no password protection.',
    '加密压缩包：导出的副本没有密码保护。',
    '暗号化されたアーカイブ：エクスポートしたコピーにはパスワード保護がありません。',
    '암호화된 압축 파일: 내보낸 사본에는 암호 보호가 없습니다.',
  ],
  exportNoteLocked: [
    'Locked archives: you will be asked for the password first; books left locked are skipped.',
    '锁着的压缩包：开始前会询问密码，没有解锁的书将跳过。',
    'ロックされたアーカイブ：開始前にパスワードを尋ねます。解除しなかった本はスキップします。',
    '잠긴 압축 파일: 시작하기 전에 암호를 묻습니다. 잠금을 풀지 않은 책은 건너뜁니다.',
  ],
  exportNote4g: [
    'Over 4 GB: FAT32 drives and older unzip tools cannot handle archives this large.',
    '超过 4GB：FAT32 格式的盘与旧的解压软件处理不了这么大的压缩包。',
    '4GB 超：FAT32 のドライブや古い解凍ソフトはこの大きさのアーカイブを扱えません。',
    '4GB 초과: FAT32 드라이브와 오래된 압축 해제 프로그램은 이렇게 큰 압축 파일을 다루지 못합니다.',
  ],
  exportNoteMedia: [
    'Large videos or audio: unzipping with other apps needs the same amount of free space again; reading here is not affected.',
    '含大的媒体文件：用其他软件解压需要同样大小的额外空间；只在本应用里看则不受影响。',
    '大きなメディアファイルを含みます：ほかのソフトで解凍すると同じ大きさの空き容量がさらに必要です。このアプリで読むだけなら影響しません。',
    '큰 미디어 파일 포함: 다른 프로그램으로 압축을 풀면 같은 크기의 여유 공간이 더 필요합니다. 이 앱에서만 보면 영향이 없습니다.',
  ],
  exportNoteRange: [
    'Virtual books: clipped media are cut without re-encoding at the nearest keyframes (in other players they may start or end a few seconds early or late); formats that can’t be cut are copied whole, with the time ranges kept in the book’s .hib file.',
    '虚拟书：截取了时间范围的媒体不转码剪成新文件，起止落在最近的关键帧（在其他播放器里可能多出几秒）；不能剪的格式整个文件复制，范围记在书的 .hib 存档里。',
    '仮想本：時間範囲を切り出したメディアは再エンコードせず最寄りのキーフレームで切り出します（他のプレーヤーでは前後に数秒はみ出すことがあります）。切り出せない形式はファイル全体をコピーし、範囲は本の .hib ファイルに記録します。',
    '가상 책: 시간 범위를 자른 미디어는 재인코딩 없이 가장 가까운 키프레임에서 잘라 새 파일로 만듭니다(다른 플레이어에서는 앞뒤로 몇 초 더 재생될 수 있음). 자를 수 없는 형식은 파일 전체를 복사하고, 범위는 책의 .hib 파일에 기록합니다.',
  ],
  exportNotePages: [
    '{n} files cannot be found and will be skipped.',
    '{n} 个文件找不到，将跳过。',
    '{n} 個のファイルが見つからないため、スキップします。',
    '파일 {n}개를 찾을 수 없어 건너뜁니다.',
  ],
  exportMoreBooks: ['and {n} more', '等 {n} 本', 'ほか {n} 冊', '외 {n}권'],
  exportNamesHint: [
    'These titles cannot be used as file names here and will be changed:',
    '这些书名不能直接用作文件名，将改写为：',
    'これらの書名はそのままファイル名に使えないため、次のように変更します：',
    '다음 제목은 파일 이름으로 쓸 수 없어 이렇게 바꿉니다:',
  ],
  exportRename: ['Rename all and continue', '全部改写并继续', 'すべて変更して続行', '모두 바꾸고 계속'],
  exportPreparing: ['Preparing…', '正在准备…', '準備しています…', '준비하는 중…'],
  exportDone: [
    'Books exported: {n}.',
    '已导出 {n} 本书。',
    '{n} 冊をエクスポートしました。',
    '책 {n}권을 내보냈습니다.',
  ],
  exportDoneFail: [
    'Books exported: {ok}; failed: {fail}.',
    '已导出 {ok} 本书，{fail} 本失败。',
    '{ok} 冊をエクスポートしました。{fail} 冊は失敗しました。',
    '책 {ok}권을 내보냈고 {fail}권은 실패했습니다.',
  ],
  exportDoneCancel: [
    'Cancelled. Books already exported are kept: {ok}.',
    '已取消。已导出的 {ok} 本书保留。',
    'キャンセルしました。エクスポート済みの {ok} 冊は残ります。',
    '취소했습니다. 이미 내보낸 책 {ok}권은 남아 있습니다.',
  ],
  exportFailed: ['Failed', '失败', '失敗', '실패'],
  exportNotDone: ['Not exported', '没有导出', 'エクスポートしなかった本', '내보내지 않음'],
  exportRenamed: ['Renamed', '改写了名字', '名前を変更', '이름을 바꿈'],
  exportSkipped: [
    'Missing files skipped',
    '跳过了找不到的文件',
    '見つからないファイルをスキップ',
    '찾을 수 없는 파일 건너뜀',
  ],
  exportSkippedN: ['{n} files', '{n} 个文件', '{n} 個', '파일 {n}개'],
  exportUncut: [
    'Clipped media copied whole (not cut)',
    '截取了范围的媒体整个复制（没有剪切）',
    '範囲を指定したメディアはそのままコピー（カットなし）',
    '구간을 지정한 미디어는 통째로 복사함(자르지 않음)',
  ],
  exportUncutRow: ['{file}: {why}', '{file}：{why}', '{file}: {why}', '{file}: {why}'],
  exportUncutFormat: [
    'format can’t be cut without re-encoding',
    '格式不支持无损剪切',
    'この形式は再エンコードなしでカットできません',
    '재인코딩 없이는 자를 수 없는 형식',
  ],
  exportUncutSubtitles: [
    'has embedded subtitle tracks',
    '带内挂字幕轨',
    '内蔵字幕トラックがあります',
    '내장 자막 트랙이 있음',
  ],
  exportUncutChapters: ['has chapters', '带章节', 'チャプターがあります', '챕터가 있음'],
  exportUncutTracks: [
    'has tracks that can’t be carried over',
    '有带不上的轨道',
    '引き継げないトラックがあります',
    '옮길 수 없는 트랙이 있음',
  ],
  exportUncutError: [
    'couldn’t be read or cut',
    '读不出或剪切出错',
    '読み込みまたはカットに失敗しました',
    '읽거나 자르지 못함',
  ],
  exportPackHint: [
    'Keep each .zip together with the .hib file of the same name when moving or renaming it.',
    '压缩包与同名的 .hib 文件要一起移动、一起改名。',
    '.zip と同じ名前の .hib ファイルは、移動・名前の変更をいっしょに行ってください。',
    '.zip와 같은 이름의 .hib 파일은 함께 옮기고 함께 이름을 바꾸세요.',
  ],
  exportFinish: ['Done', '完成', '完了', '완료'],
  exportRepoint: [
    'Use the new package after export',
    '导出后启用新文件包',
    'エクスポート後に新しいパッケージを使う',
    '내보낸 후 새 패키지 사용',
  ],
  exportRepointHint: [
    'The book in your library switches to the exported folder or archive (its .hib goes with it); bookmarks, tags and progress are kept. The original files are left untouched; delete them yourself if you like.',
    '库里的这本书改为使用导出的文件夹 / 压缩包（存档随它一起），书签、标签、进度都保留；原文件不动，可自行删除。',
    'ライブラリの本はエクスポートしたフォルダー / アーカイブ（.hib も一緒）を使うようになり、しおり・タグ・進行状況はそのまま残ります。元のファイルは変更しません。不要なら自分で削除できます。',
    '서고의 책이 내보낸 폴더 / 압축 파일(.hib 포함)을 사용하도록 바뀌며, 책갈피·태그·진행 상황은 그대로 유지됩니다. 원본 파일은 건드리지 않으니 필요 없으면 직접 삭제하세요.',
  ],
  exportRepointing: [
    'Switching to the new packages…',
    '正在启用新文件包…',
    '新しいパッケージに切り替えています…',
    '새 패키지로 전환하는 중…',
  ],
  exportRepointed: ['Now using the new package', '已启用新文件包', '新しいパッケージを使用中', '새 패키지 사용 중'],
  exportWasAt: ['Was: {at}', '原位置：{at}', '元の場所：{at}', '원래 위치: {at}'],
  exportWasVirtual: ['Now an ordinary book', '已成为普通书', '通常の本になりました', '일반 책이 되었습니다'],
  exportRepointKept: [
    'Kept as before',
    '没有启用新文件包，保持原样',
    '新しいパッケージを使わず、そのままです',
    '새 패키지를 사용하지 않고 그대로 둠',
  ],
  exportKeptLoose: [
    'Loose images are shared by the whole app',
    '散图图集是全局的',
    '個別の画像はアプリ全体で共有されています',
    '낱장 이미지는 앱 전체에서 공유됩니다',
  ],
  exportKeptPartial: [
    'Some files were missing',
    '有找不到的文件',
    '見つからないファイルがありました',
    '찾을 수 없는 파일이 있음',
  ],
  exportKeptFail: [
    'The new package could not be read',
    '读不了新文件包',
    '新しいパッケージを読み込めませんでした',
    '새 패키지를 읽을 수 없음',
  ],
  exportCleanHint: [
    'The original files are still where they were; delete them yourself if you no longer need them.',
    '原文件仍在原位置，不再需要的可自行删除。',
    '元のファイルは元の場所に残っています。不要なら自分で削除してください。',
    '원본 파일은 원래 위치에 그대로 있습니다. 필요 없으면 직접 삭제하세요.',
  ],
  exportWhyMissing: ['Cannot be found', '找不到', '見つかりません', '찾을 수 없음'],
  exportWhyLocked: ['Not unlocked', '没有解锁', 'ロック解除されていません', '잠금 해제 안 됨'],
  exportWhyCancel: ['Cancelled', '已取消', 'キャンセル', '취소됨'],
  exportWhyRead: ['A file cannot be read', '有文件读不出', '読めないファイルがあります', '읽을 수 없는 파일이 있음'],
  exportWhyWrite: ['Writing was refused', '写入被拒绝', '書き込みが拒否されました', '쓰기가 거부됨'],
  exportWhySpace: ['Not enough disk space', '磁盘空间不足', 'ディスクの空き容量が足りません', '디스크 공간 부족'],
  exportWhyPass: ['Password needed', '需要密码', 'パスワードが必要です', '암호 필요'],
  exportWhyUnsupported: [
    'Exporting is not supported in this browser',
    '这个浏览器不支持导出',
    'このブラウザーはエクスポートに対応していません',
    '이 브라우저는 내보내기를 지원하지 않습니다',
  ],
  exportWhyOther: ['Failed ({e})', '失败（{e}）', '失敗（{e}）', '실패({e})'],
  exportPickFail: [
    'Cannot write to this location',
    '无法写入这个位置',
    'この場所には書き込めません',
    '이 위치에 쓸 수 없습니다',
  ],
});

type Stage = 'setup' | 'names' | 'run' | 'done';
interface Pending {
  book: Book;
  /** 改写后的导出名（fixName 的结果）与原名（去首尾空白前）。 */
  fixed: FixedName;
  raw: string;
}
// 失败原因：错误的 name → 文案 key。
const WHY: Record<string, string> = {
  NotFoundError: 'exportWhyRead',
  NotReadableError: 'exportWhyRead',
  EncodingError: 'exportWhyRead',
  TimeoutError: 'exportWhyRead',
  NotAllowedError: 'exportWhyWrite',
  SecurityError: 'exportWhyWrite',
  NoModificationAllowedError: 'exportWhyWrite',
  InvalidModificationError: 'exportWhyWrite',
  InvalidStateError: 'exportWhyWrite',
  TypeError: 'exportWhyWrite',
  QuotaExceededError: 'exportWhySpace',
  PasswordError: 'exportWhyPass',
  NotSupportedError: 'exportWhyUnsupported',
};
const exportWhy = (name: string): string => (WHY[name] ? t(WHY[name]) : fmt('exportWhyOther', { e: name }));
const errName = (e: unknown): string => (e instanceof Error || e instanceof DOMException ? e.name : '') || 'Error';

let ctx: Ctx | null = null;
let ui: ReturnType<typeof build> | null = null;
let stage: Stage = 'setup',
  books: Book[] = [],
  rules: NameRules = 'windows',
  plans = new Map<Book, BookPlan>(),
  ctl: AbortController | null = null,
  busy = false,
  choose: ((ok: boolean) => void) | null = null;

const formNow = (): ExportForm => (ctx?.get('exportForm') === 'folder' ? 'folder' : 'cbz');
const repointNow = (): boolean => ctx?.get('exportRepoint') === true;
const titleOf = (b: Book): string => ctx!.title(b);
const isVirtualBook = (b: Book): boolean => ctx!.virtual.is(b);

function build() {
  const dlg = make('dialog', 'export-box'),
    head = dialogHeader({ id: 'exportTitle', onClose: () => requestClose() }),
    body = make('div', 'ex-body'),
    foot = make('div', 'ex-actions');
  dlg.id = 'exportDialog';
  dlg.setAttribute('aria-labelledby', 'exportTitle');
  body.id = 'exportBody';
  foot.id = 'exportActions';
  dlg.append(head.head, body, foot);
  document.body.append(dlg);
  // Esc：进行中等同取消，否则关闭；点背景：进行中不关闭。Esc 在 keydown 上拦下（没有用户激活时浏览器不派发可取消的 cancel，会直接关掉对话框）。
  dlg.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    requestClose();
  });
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    requestClose();
  });
  backdropClose(dlg, () => {
    if (stage !== 'run') requestClose();
  });
  onClosed(dlg, () => {
    ctl?.abort();
    choose?.(false);
    choose = null;
    books = [];
    plans = new Map();
  });
  return { dlg, head, body, foot };
}

// 关闭按钮 / Esc / 「取消」：进行中只中止（留在对话框里看结果），否则关闭。
function requestClose(): void {
  if (!ui) return;
  if (stage === 'run') {
    ctl?.abort();
    return;
  }
  choose?.(false);
  choose = null;
  if (ui.dlg.open) ui.dlg.close();
}

function setStage(next: Stage): void {
  stage = next;
  ui!.dlg.dataset.stage = next;
  const n = books.length;
  ui!.head.sync(n === 1 ? t('exportTitleOne') : fmt('exportTitle', { n }));
}

function button(text: string, fn: () => unknown, cls = ''): HTMLButtonElement {
  const b = make('button', cls, text);
  b.type = 'button';
  b.onclick = () => void Promise.resolve(fn()).catch((e) => say(String(e)));
  return b;
}

// 一行书名（虚拟书带标识，见 ui/virtmark.ts）。
function nameEl(tag: 'li' | 'span', b: Book, cls = ''): HTMLElement {
  const el = make(tag, cls);
  bookName(el, titleOf(b), isVirtualBook(b));
  el.title = titleOf(b);
  return el;
}

// 提醒里列出的书名（纯文字，前 3 本，其余写「等 N 本」）。
function namesLine(list: Book[]): string {
  const head = list.slice(0, 3).map(titleOf).join(', ');
  return list.length > 3 ? head + ' ' + fmt('exportMoreBooks', { n: list.length - 3 }) : head;
}

// ---- 1. 设置 -------------------------------------------------------------------------------------------
function drawSetup(): void {
  const { body, foot } = ui!;
  setStage('setup');
  const list = make('ul', 'ex-books');
  list.id = 'exportBooks';
  for (const b of books) list.append(nameEl('li', b));
  const form = make('div', 'ex-form');
  form.setAttribute('role', 'radiogroup');
  const label = make('span', '', t('exportAs'));
  label.id = 'exportAsLabel';
  form.setAttribute('aria-labelledby', label.id);
  form.append(label);
  const radios = (['folder', 'cbz'] as const).map((f) => {
    const b = button(t(f === 'folder' ? 'addFolder' : 'exportCbz'), () => pick(f));
    b.setAttribute('role', 'radio');
    b.dataset.form = f;
    return b;
  });
  form.append(...radios);
  const notes = make('ul', 'ex-notes');
  notes.id = 'exportNotes';
  notes.setAttribute('aria-live', 'polite');
  function pick(f: ExportForm): void {
    ctx!.put('exportForm', f);
    sync();
  }
  // 方向键在两个选项之间切换（单选组）。
  form.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const next = formNow() === 'folder' ? 'cbz' : 'folder';
    pick(next);
    radios.find((r) => r.dataset.form === next)?.focus();
  });
  function sync(): void {
    const f = formNow();
    for (const r of radios) {
      const on = r.dataset.form === f;
      r.setAttribute('aria-checked', String(on));
      r.tabIndex = on ? 0 : -1;
    }
    drawNotes(notes, f);
  }
  sync();
  // 勾选项「导出后启用新文件包」与一句说明。
  const swap = make('label', 'ex-repoint'),
    check = make('input'),
    hint = make('p', 'ex-repoint-hint', t('exportRepointHint'));
  check.type = 'checkbox';
  check.id = 'exportRepoint';
  check.checked = repointNow();
  hint.id = 'exportRepointHint';
  check.setAttribute('aria-describedby', hint.id);
  check.onchange = () => ctx!.put('exportRepoint', check.checked);
  swap.append(check, make('span', '', t('exportRepoint')));
  const opt = make('div', 'ex-opt');
  opt.append(swap, hint);
  body.replaceChildren(list, form, opt, notes);
  const go = button(t('exportGo'), start, 'primary');
  go.id = 'exportGo';
  foot.replaceChildren(button(t('cancel'), requestClose), go);
}

function drawNotes(box: HTMLElement, form: ExportForm): void {
  const live = books.filter((b) => !ctx!.expired(b)),
    missing = books.filter((b) => ctx!.expired(b)),
    notes = new Map(live.map((b) => [b, notesOf(b, plans.get(b)!)] as const)),
    by = (k: 'encrypted' | 'over4g' | 'bigMedia' | 'ranged') => live.filter((b) => notes.get(b)![k]),
    locked = live.filter((b) => originBooks(b).some((o) => ctx!.packPass.locked(o))),
    skipped = live.reduce((n, b) => n + notes.get(b)!.skipped, 0);
  const rows: Array<[key: string, list: Book[] | null, text?: string]> = [];
  if (missing.length) rows.push(['exportNoteMissing', missing]);
  if (by('encrypted').length) rows.push(['exportNoteEnc', by('encrypted')]);
  if (locked.length) rows.push(['exportNoteLocked', locked]);
  if (form === 'cbz' && by('over4g').length) rows.push(['exportNote4g', by('over4g')]);
  if (form === 'cbz' && by('bigMedia').length) rows.push(['exportNoteMedia', by('bigMedia')]);
  if (by('ranged').length) rows.push(['exportNoteRange', by('ranged')]);
  if (skipped) rows.push(['exportNotePages', null, fmt('exportNotePages', { n: skipped })]);
  box.replaceChildren(
    ...rows.map(([key, list, text]) => {
      const li = make('li');
      li.dataset.note = key;
      li.append(icon('alert'), make('span', '', text ?? t(key)));
      if (list && (books.length > 1 || key === 'exportNoteMissing')) li.append(make('small', '', namesLine(list)));
      return li;
    }),
  );
  box.hidden = !rows.length;
}

// ---- 2. 选择位置、检查名字 --------------------------------------------------------------------------------
async function start(): Promise<void> {
  if (busy || stage !== 'setup') return;
  busy = true;
  let dest: WriteFolder | null;
  try {
    // 同一次点击里调用（showDirectoryPicker 要用户手势），之前不 await 别的。
    dest = await ctx!.host.files.pickWriteFolder({ id: 'mv-export' });
  } catch (e) {
    const name = errName(e);
    if (name !== 'AbortError') say(name === 'NotSupportedError' ? t('exportWhyUnsupported') : t('exportPickFail'));
    return;
  } finally {
    busy = false;
  }
  if (!dest || stage !== 'setup' || !ui!.dlg.open) return;
  const form = formNow(),
    swap = repointNow(),
    live = books.filter((b) => !ctx!.expired(b)),
    jobs: Pending[] = live.map((book) => {
      const raw = titleOf(book);
      return { book, raw, fixed: fixName(raw, rules) };
    });
  const bad = jobs.filter((j) => !j.fixed.ok);
  if (bad.length && !(await askRename(bad))) return;
  await run(dest, form, jobs, swap);
}

// 改写表：每行「原名 → 改写后」，改动的字符用 <mark> 标出；「全部改写并继续」→ true，「取消」/ 关闭 → false。
function askRename(list: Pending[]): Promise<boolean> {
  const { body, foot } = ui!;
  setStage('names');
  const rows = make('ul', 'ex-renames');
  rows.id = 'exportRenames';
  for (const j of list) {
    const li = make('li'),
      to = make('span', 'ex-new');
    let at = 0;
    for (const [s, e] of j.fixed.marks) {
      if (s > at) to.append(j.fixed.name.slice(at, s));
      to.append(make('mark', '', j.fixed.name.slice(s, e)));
      at = e;
    }
    if (at < j.fixed.name.length) to.append(j.fixed.name.slice(at));
    const arrow = make('span', 'ex-arrow', '→');
    arrow.setAttribute('aria-hidden', 'true');
    li.append(make('span', 'ex-old', j.raw.trim()), arrow, to);
    rows.append(li);
  }
  body.replaceChildren(make('p', 'ex-hint', t('exportNamesHint')), rows);
  const ok = button(t('exportRename'), () => answer(true), 'primary');
  ok.id = 'exportRename';
  foot.replaceChildren(
    button(t('cancel'), () => answer(false)),
    ok,
  );
  ok.focus();
  function answer(v: boolean): void {
    const fn = choose;
    choose = null;
    fn?.(v);
    if (!v) requestClose();
  }
  return new Promise((resolve) => (choose = resolve));
}

// ---- 3. 进度 -------------------------------------------------------------------------------------------
async function run(dest: WriteFolder, form: ExportForm, pending: Pending[], swap: boolean): Promise<void> {
  const { body, foot } = ui!;
  setStage('run');
  ctl = new AbortController();
  const signal = ctl.signal;
  const now = make('div', 'ex-now'),
    book = make('p', 'ex-book', t('exportPreparing')),
    file = make('p', 'ex-file'),
    bar = make('div', 'ex-bar'),
    fill = make('i'),
    nums = make('p', 'ex-nums');
  book.id = 'exportBook';
  file.id = 'exportFile';
  nums.id = 'exportNums';
  bar.id = 'exportBar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-labelledby', 'exportBook');
  bar.append(fill);
  now.append(book, file, bar, nums);
  body.replaceChildren(now);
  const cancel = button(t('cancel'), () => ctl?.abort());
  cancel.id = 'exportCancel';
  foot.replaceChildren(cancel);
  cancel.focus();
  // 加密包：开始前解锁（同一本原书只问一次），放弃的书跳过。
  const tries = new Map<string, Promise<boolean>>(),
    locked: Book[] = [],
    jobs: ExportJob[] = [];
  for (const j of pending) {
    if (signal.aborted) break;
    let ok = true;
    for (const o of originBooks(j.book)) {
      if (!ctx!.packPass.pending(o)) continue;
      if (!tries.has(o.id))
        tries.set(
          o.id,
          ctx!.packPass.unlock(o, true).catch(() => false),
        );
      if (!(await tries.get(o.id))) ok = false;
    }
    if (ok) jobs.push({ book: j.book, name: j.fixed.name });
    else locked.push(j.book);
  }
  // 进度：每帧至多画一次。
  let last: ExportProgress | null = null,
    frame = 0,
    shownBook: Book | null = null;
  const paint = (): void => {
    frame = 0;
    const p = last;
    if (!p) return;
    if (p.book !== shownBook) {
      shownBook = p.book;
      bookName(book, titleOf(p.book), isVirtualBook(p.book));
      book.title = titleOf(p.book);
    }
    file.replaceChildren(midName(p.file));
    file.title = p.file;
    const pct = p.total ? Math.min(100, (p.done / p.total) * 100) : 0;
    fill.style.width = pct.toFixed(2) + '%';
    bar.setAttribute('aria-valuenow', String(Math.round(pct)));
    nums.textContent = p.index + 1 + ' / ' + jobs.length + ' · ' + sizeText(p.done) + ' / ' + sizeText(p.total);
  };
  let result: ExportResult = { outcomes: [], cancelled: signal.aborted };
  if (!signal.aborted && jobs.length) {
    const getPos = ctx!.get as unknown as (key: ReadingPosKey) => ReadingAnchor | null; // 按书的阅读位置不在 PrefSchema 里（同 reader/session.ts getPos）
    result = await exportBooks(jobs, {
      dest,
      form,
      rules,
      reader: ctx!.resolver,
      zip: zipWriter,
      thumb: (key) => storage().thumbs.get(key),
      version: __MV_VERSION__,
      pos: (b) => getPos(`pos:${b.id}`),
      now: () => Date.now(),
      // 让位于正文读图（多窗口时只有持有读盘锁的窗口排队；不持有时不等，导出是用户发起的前台任务）。
      turn: () => (ctx!.disk.owner ? ctx!.disk.turn() : Promise.resolve()),
      signal,
      plan: (b) => plans.get(b)!,
      slice: sliceMedia,
      progress(p) {
        last = p;
        frame ||= requestAnimationFrame(paint);
      },
    });
  }
  if (frame) cancelAnimationFrame(frame);
  // 启用新文件包（导出成功的书照常启用，取消时已完成的也算）：不可取消，进行中「取消」按钮不可用。
  let swapped: RepointReport | null = null;
  if (swap && result.outcomes.some((o) => o.ok)) {
    cancel.disabled = true;
    bookName(book, t('exportRepointing'), false);
    book.removeAttribute('title');
    file.replaceChildren();
    swapped = await repoint(result.outcomes);
  }
  ctl = null;
  if (!ui!.dlg.open) return;
  drawDone(form, pending, result, locked, signal.aborted, swapped);
}

// ---- 4. 结果 -------------------------------------------------------------------------------------------
function drawDone(
  form: ExportForm,
  pending: Pending[],
  result: ExportResult,
  locked: Book[],
  cancelled: boolean,
  swapped: RepointReport | null,
): void {
  const { body, foot } = ui!;
  setStage('done');
  const outs = result.outcomes,
    ok = outs.filter((o) => o.ok),
    failed = outs.filter((o) => !o.ok && !o.cancelled),
    missing = books.filter((b) => ctx!.expired(b)),
    done = new Set(outs.map((o) => o.book)),
    notRun = pending.filter((j) => !done.has(j.book) && !locked.includes(j.book)).map((j) => j.book), // 解锁时就取消了
    stopped = [...outs.filter((o) => o.cancelled).map((o) => o.book), ...notRun];
  const sum = make(
    'p',
    'ex-sum',
    cancelled
      ? fmt('exportDoneCancel', { ok: ok.length })
      : failed.length
        ? fmt('exportDoneFail', { ok: ok.length, fail: failed.length })
        : fmt('exportDone', { n: ok.length }),
  );
  sum.id = 'exportSum';
  sum.setAttribute('role', 'status');
  const report = make('div', 'ex-report');
  report.id = 'exportReport';
  const group = (key: string, rows: Array<[Book, string]>): void => {
    if (!rows.length) return;
    const sec = make('section'),
      ul = make('ul');
    sec.dataset.group = key;
    sec.append(make('h3', '', t(key)));
    for (const [b, why] of rows) {
      const li = make('li');
      li.append(nameEl('span', b, 'ex-name'), make('span', 'ex-why', why));
      ul.append(li);
    }
    sec.append(ul);
    report.append(sec);
  };
  group(
    'exportFailed',
    failed.map((o) => [o.book, exportWhy(o.error ?? 'Error')]),
  );
  group('exportNotDone', [
    ...missing.map((b): [Book, string] => [b, t('exportWhyMissing')]),
    ...locked.map((b): [Book, string] => [b, t('exportWhyLocked')]),
    ...stopped.map((b): [Book, string] => [b, t('exportWhyCancel')]),
  ]);
  const fixedOf = new Map(pending.map((j) => [j.book, j] as const));
  group(
    'exportRenamed',
    ok.filter((o) => o.retried || !fixedOf.get(o.book)?.fixed.ok).map((o) => [o.book, '→ ' + nameOut(o, form)]),
  );
  group(
    'exportSkipped',
    ok.filter((o) => o.skipped).map((o) => [o.book, fmt('exportSkippedN', { n: o.skipped })]),
  );
  group(
    'exportUncut',
    ok.flatMap((o) =>
      (o.uncut ?? []).map((u): [Book, string] => [
        o.book,
        fmt('exportUncutRow', { file: u.path, why: t(UNCUT[u.reason]) }),
      ]),
    ),
  );
  if (swapped) {
    group(
      'exportRepointed',
      swapped.done.map((d) => [
        d.book,
        d.virtual ? t('exportWasVirtual') : fmt('exportWasAt', { at: d.was.join(t('packImportSep')) }),
      ]),
    );
    group(
      'exportRepointKept',
      swapped.kept.map((k) => [k.book, t(KEPT[k.why])]),
    );
  }
  const nodes: HTMLElement[] = [sum, report];
  if (swapped?.done.some((d) => !d.virtual)) {
    const hint = make('p', 'ex-hint');
    hint.id = 'exportCleanHint';
    hint.append(icon('info'), make('span', '', t('exportCleanHint')));
    nodes.push(hint);
  }
  if (form === 'cbz' && ok.length) {
    const hint = make('p', 'ex-hint');
    hint.id = 'exportPackHint';
    hint.append(icon('info'), make('span', '', t('exportPackHint')));
    nodes.push(hint);
  }
  body.replaceChildren(...nodes);
  const fin = button(t('exportFinish'), requestClose, 'primary');
  fin.id = 'exportFinish';
  foot.replaceChildren(fin);
  fin.focus();
}
// 没有启用新文件包的原因 → 文案 key。
const KEPT: Record<RepointReport['kept'][number]['why'], string> = {
  loose: 'exportKeptLoose',
  partial: 'exportKeptPartial',
  failed: 'exportKeptFail',
};
// 退回整文件复制的原因（core/exportrun.ts SliceReason）→ 文案 key。
const UNCUT: Record<SliceReason, string> = {
  format: 'exportUncutFormat',
  subtitles: 'exportUncutSubtitles',
  chapters: 'exportUncutChapters',
  tracks: 'exportUncutTracks',
  error: 'exportUncutError',
};
// 写出的名字（压缩包带 .zip）。
const nameOut = (o: ExportOutcome, form: ExportForm): string => (o.name ?? '') + (form === 'cbz' ? PACK_EXT : '');

/** 打开导出对话框（书卡片的「更多」菜单与批量操作菜单）：list 为要导出的书（按显示顺序）。导出进行中再调用只把对话框带到前面。 */
export function openExport(list: readonly Book[]): void {
  if (!ctx || !list.length) return;
  ui ??= build();
  if (ui.dlg.open) {
    if (stage === 'run') return;
    ui.dlg.close();
  }
  books = [...list];
  rules = rulesFor(ctx.host.system.platform());
  plans = new Map(books.filter((b) => !ctx!.expired(b)).map((b) => [b, planBook(b, { rules })] as const));
  drawSetup();
  ctx.bookPeek.hide(); // 卡片上弹出的书详情框（top layer）不留在对话框上面
  ui.dlg.showModal();
  ui.foot.querySelector<HTMLElement>('#exportGo')?.focus();
}

export function install(c: Ctx): void {
  ctx = c;
  c.prefs.add('exportForm', 'cbz'); // 上次选的导出形式（布局类；首次默认压缩包）
  c.prefs.add('exportRepoint', false); // 上次是否勾了「导出后启用新文件包」（布局类；首次不勾）
  installRepoint(c);
}
