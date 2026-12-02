// 键鼠操作（工具栏的键盘按钮打开的 #help 对话框）：按左手、右手、鼠标三种用法画出的键位图，下方是图示覆盖不到的补充按键。
// 键位图只画用得到的局部键盘：有功能的键高亮，键帽上只写键名；其余键是暗淡的占位，只为保持真实的相对位置。
// 功能说明只在提示框里：悬停、键盘聚焦或点按一个功能键 / 阅读区边缘时显示（与它的 aria-label 相同）；占位键 aria-hidden。
// 说明只写功能名，不写“打开 / 关闭”“单击”等常规动作；*…* 包住的“长按”和文案里的“Shift”用各自的强调色显示。
// 功能键按类别分色（CATS，登记在 KEYS 的数据里）：标题行的图例列出各类别；提示框与 aria-label 里也写类别名，不只靠颜色。
// 左右手上等价的键（同一个功能对象）同色，悬停或聚焦一个键时另一只手上与它等价的键一起高亮（.twin）。
import { extend } from '../core/lang.ts';
import type { Ctx } from '../types/ctx.ts';
extend({
  hkTipDeck: [
    'Player mode (inside: Space, A D, ↑ ↓ Enter, Q E; Esc or Z exits)',
    '播放器模式（里面：空格、A D、↑ ↓ Enter、Q E；Esc 或 Z 退出）',
    'プレーヤーモード（中：Space、A D、↑ ↓ Enter、Q E；Esc / Z で終了）',
    '플레이어 모드 (안: Space, A D, ↑ ↓ Enter, Q E; Esc / Z 종료)',
  ],
  hkLeft: ['Left hand', '左手', '左手', '왼손'],
  hkRight: ['Right hand', '右手', '右手', '오른손'],
  hkMouse: ['Mouse', '鼠标', 'マウス', '마우스'],
  hkHint: ['Hover a key to see what it does', '悬停按键查看功能', 'キーに重ねると説明を表示', '키에 올리면 설명 표시'],
  hkCatNav: ['Scroll & books', '滚动与切书', 'スクロール・本', '스크롤·책'],
  hkCatMedia: ['Media', '媒体', 'メディア', '미디어'],
  hkCatView: ['Panels', '界面', 'パネル', '패널'],
  hkCatDel: ['Delete', '删除', '削除', '삭제'],
  hkSpace: ['Space', '空格', 'スペース', '스페이스'],
  hkTipEsc: [
    'Hide toolbar, control bar, floating panels',
    '收起工具栏、总控栏、浮动侧栏',
    'ツール・コントロールバー・浮いたパネルを隠す',
    '도구·컨트롤 바·떠 있는 패널 숨기기',
  ],
  hkTipUp: [
    'Scroll up, stopping on each media, Shift: previous book',
    '向上滚动，逐个停在媒体上；Shift 上一本',
    '上へスクロール、メディアごとに停止；Shift で前の本',
    '위로 스크롤, 미디어마다 멈춤; Shift: 이전 책',
  ],
  hkTipDown: [
    'Scroll down, stopping on each media, Shift: next book',
    '向下滚动，逐个停在媒体上；Shift 下一本',
    '下へスクロール、メディアごとに停止；Shift で次の本',
    '아래로 스크롤, 미디어마다 멈춤; Shift: 다음 책',
  ],
  hkTipSpace: [
    'Play / pause the media in front or the current one, else auto-scroll, Shift: auto-scroll',
    '播放 / 暂停眼前或当前的媒体，否则自动滚动，Shift 自动滚动',
    '目の前か現在のメディアを再生／一時停止、Shift で自動スクロール',
    '눈앞 또는 현재 미디어 재생 / 일시 정지, 없으면 자동 스크롤, Shift: 자동 스크롤',
  ],
  hkTipBack: [
    'Previous screen, *hold*: rewind media',
    '上一屏，*长按*媒体快退',
    '前の画面、*長押し*でメディアを巻き戻し',
    '이전 화면, *길게*: 미디어 되감기',
  ],
  hkTipFwd: [
    'Next screen, *hold*: fast-forward media',
    '下一屏，*长按*媒体快进',
    '次の画面、*長押し*でメディアを早送り',
    '다음 화면, *길게*: 미디어 빨리 감기',
  ],
  hkTipVolDown: [
    'Volume down, Shift: previous media',
    '音量减，Shift 上一个媒体',
    '音量を下げる、Shift で前のメディア',
    '볼륨 낮추기, Shift: 이전 미디어',
  ],
  hkTipVolUp: [
    'Volume up, Shift: next media',
    '音量加，Shift 下一个媒体',
    '音量を上げる、Shift で次のメディア',
    '볼륨 높이기, Shift: 다음 미디어',
  ],
  hkTipMark: [
    'Next bookmark, *hold*: add, Shift: reverse / mark range',
    '跳转书签，*长按*添加书签；Shift 反向 / 标记范围',
    '次のしおり、*長押し*で追加；Shift で逆方向／範囲をマーク',
    '다음 책갈피, *길게*: 추가; Shift: 반대로 / 범위 표시',
  ],
  hkTipShift: [
    "W S ↑ ↓: books; Q E ; ': media; F, Enter: reverse; Space: auto-scroll",
    "配合 W S ↑ ↓ 切书，Q E ; ' 切换媒体，F、Enter 反向，空格自动滚动",
    "W S ↑ ↓ で本、Q E ; ' でメディアの切替、F・Enter で逆方向、スペースで自動スクロール",
    "W S ↑ ↓: 책 전환, Q E ; ': 미디어 전환, F·Enter: 반대로, 스페이스: 자동 스크롤",
  ],
  hkTipRename: [
    'Rename the selected bookmark',
    '重命名选中的书签',
    '選択中のしおりの名前を変更',
    '선택한 책갈피 이름 바꾸기',
  ],
  hkTipBars: ['Toolbar and control bar', '工具栏与总控栏', 'ツールとコントロールバー', '도구와 컨트롤 바'],
  hkTipStart: [
    'Start of book, again: previous book',
    '书首，再按上一本',
    '先頭へ、もう一度で前の本',
    '처음으로, 한 번 더: 이전 책',
  ],
  hkTipEnd: [
    'End of book, again: next book',
    '书尾，再按下一本',
    '末尾へ、もう一度で次の本',
    '끝으로, 한 번 더: 다음 책',
  ],
  hkTipDelete: [
    "Delete this book's record (files kept)",
    '删除本书记录（不删原文件）',
    'この本の記録を削除（元のファイルは残す）',
    '이 책 기록 삭제 (원본 파일 유지)',
  ],
  // 鼠标：按键是“小图标 + 文字”的图例；阅读区示意的边缘标注是位置信息，说明在提示框里。
  hkMouseL: [
    'Turn screens (left / right half), on media: play / pause, drag: scroll (sideways on media: seek)',
    '翻屏（左 / 右半屏），点媒体播放 / 暂停，拖动滚动（在媒体上横向拖动定位）',
    '画面送り（左／右半分）、メディアは再生／一時停止、ドラッグでスクロール（メディア上の横ドラッグで再生位置を移動）',
    '화면 넘기기 (왼쪽 / 오른쪽 절반), 미디어: 재생 / 일시 정지, 드래그: 스크롤 (미디어에서 가로 드래그: 위치 이동)',
  ],
  hkMouseW: [
    'Scroll, middle click: auto-scroll (on media: player mode)',
    '滚动，中键自动滚动（媒体上：播放器模式）',
    'スクロール、中クリックで自動スクロール（メディア上：プレーヤーモード）',
    '스크롤, 가운데 클릭: 자동 스크롤 (미디어: 플레이어 모드)',
  ],
  hkMouseR: [
    'Bookmark panel, drag sideways: previous / next subtitle',
    '书签面板，横向拖动跳到上 / 下一条字幕',
    'しおりパネル、横ドラッグで前／次の字幕へ',
    '책갈피 패널, 가로 드래그: 이전 / 다음 자막',
  ],
  hkThumbBar: ['Thumbnails', '缩略图栏', 'サムネイル', '미리보기'],
  hkHalfL: ['Previous screen', '上一屏', '前の画面', '이전 화면'],
  hkHalfR: ['Next screen', '下一屏', '次の画面', '다음 화면'],
  hkTipTop: ['Rest at the top edge: toolbar', '停在顶缘：工具栏', '上端で止める：ツール', '위쪽 가장자리: 도구'],
  hkTipBottom: [
    'Rest at the bottom edge: file bar and control bar (current file, books, auto-scroll, volume)',
    '停在底缘：文件栏与总控栏（当前文件、切书、自动滚动、音量）',
    '下端：ファイルバーとコントロールバー（現在のファイル、本の切替、自動スクロール、音量）',
    '아래쪽 가장자리: 파일 바와 컨트롤 바 (현재 파일, 책 전환, 자동 스크롤, 볼륨)',
  ],
  hkTipLeft: [
    'Rest at the left edge: shelf bookmarks (when not pinned)',
    '停在左缘：书架书签（未常驻时）',
    '左端で止める：本棚のしおり（固定していないとき）',
    '왼쪽 가장자리: 책장 책갈피 (고정하지 않았을 때)',
  ],
  hkTipRight: [
    'Rest at the right edge: thumbnails (when not pinned)',
    '停在右缘：缩略图栏（未常驻时）',
    '右端で止める：サムネイル（固定していないとき）',
    '오른쪽 가장자리: 미리보기 (고정하지 않았을 때)',
  ],
  // 图示下方的补充按键
  hkMoreOverview: [
    'In full-screen views: choose, Space / Enter: jump',
    '全屏界面内：选择，空格 / Enter 跳转',
    '全画面内：選択、Space / Enter で移動',
    '전체 화면에서: 선택, Space / Enter: 이동',
  ],
  hkMoreSearch: [
    'Shelf, full-screen views: search',
    '书架页、全屏界面：搜索',
    '本棚・全画面：検索',
    '책장, 전체 화면: 검색',
  ],
  hkMoreShelf: [
    'Shelf: choose a book, Enter: read, Delete: delete record',
    '书架页：选书，Enter 阅读，Delete 删除记录',
    '本棚：本を選ぶ、Enter で読む、Delete で記録を削除',
    '책장: 책 선택, Enter: 읽기, Delete: 기록 삭제',
  ],
  hkMoreNav: [
    'Back / forward (mouse side buttons too)',
    '后退 / 前进（鼠标侧键同）',
    '戻る / 進む（マウスのサイドボタンも同じ）',
    '뒤로 / 앞으로 (마우스 측면 버튼도 동일)',
  ],
  hkMoreCopy: ['Copy the listed titles', '复制书架列出的书名', '本棚の書名をコピー', '책장 제목 복사'],
  hkMoreRate: [
    '*Hold*: rate the book 1–10 (0 is 10)',
    '*长按*给作品评 1–10 分（0 为 10 分）',
    '*長押し*で本を 1–10 点で評価（0 は 10 点）',
    '*길게*: 책 평점 1–10 (0은 10점)',
  ],
});

// ==== 键位数据。改键位（reader/keys.ts、media/keys.ts 及经 ctx.keys 接入的各模块的按键处理）要同步这里的 KEYS / MORE 和 README 的按键表。====
// 真实键盘（ANSI 布局）每一行从左到右：[键 id, 宽度(u)]；id 为 null 是键之间的空隙。
type CatId = 'nav' | 'media' | 'mark' | 'view' | 'del';
type RowId = 'fn' | 'num' | 'tab' | 'caps' | 'shift' | 'ctrl';
/** 一行里的一格：[键 id（null 是空隙）, 宽度（u）]。 */
type KeyCell = [id: string | null, width: number];
/** 有功能的键：tip 文案 key；cat 类别；hold / shift / mod 见下方说明。 */
interface KeyDef {
  tip: string;
  cat?: CatId;
  hold?: boolean;
  shift?: boolean;
  mod?: boolean;
}
interface Zone {
  id: string;
  title: string;
  rows: Array<RowId | null>;
  from: number;
  to: number;
}
const row = (s: string): KeyCell[] => s.split(' ').map((k): KeyCell => [k, 1]);
export const ROWS: Record<RowId, KeyCell[]> = {
  fn: [['Esc', 1], [null, 1], ...row('F1 F2 F3 F4'), [null, 0.5], ...row('F5 F6 F7 F8')],
  num: [...row('` 1 2 3 4 5 6 7 8 9 0 - ='), ['Backspace', 2], [null, 0.25], ...row('Insert Home PageUp')],
  tab: [['Tab', 1.5], ...row('Q W E R T Y U I O P [ ]'), ['\\', 1.5], [null, 0.25], ...row('Delete End PageDown')],
  caps: [['CapsLock', 1.75], ...row("A S D F G H J K L ; '"), ['Enter', 2.25]],
  shift: [['ShiftLeft', 2.25], ...row('Z X C V B N M , . /'), ['ShiftRight', 2.75], [null, 1.25], ['ArrowUp', 1]],
  ctrl: [
    ['ControlLeft', 1.25],
    ['MetaLeft', 1.25],
    ['AltLeft', 1.25],
    ['Space', 6.25],
    ['AltRight', 1.25],
    ['Fn', 1.25],
    ['ContextMenu', 1.25],
    ['ControlRight', 1.25],
    [null, 0.25],
    ...row('ArrowLeft ArrowDown ArrowRight'),
  ],
};
// 两块键盘局部：rows 为显示的行（null 是行间的小空隙），from / to 为显示的横向范围（u）；跨边界的键截断，边缘淡出。
export const ZONES: Zone[] = [
  { id: 'left', title: 'hkLeft', rows: ['fn', null, 'tab', 'caps', 'shift', 'ctrl'], from: 0, to: 8 },
  { id: 'right', title: 'hkRight', rows: ['num', 'tab', 'caps', 'shift', 'ctrl'], from: 10.5, to: 18.25 },
];
// 功能类别（图例按这个顺序；颜色在 help.css 的 [data-cat]，与长按、Shift 两种强调色及彼此明显区分）。
export const CATS: Array<{ id: CatId; name: string }> = [
  { id: 'nav', name: 'hkCatNav' }, // 滚动、翻屏、书首 / 书尾、切书
  { id: 'media', name: 'hkCatMedia' }, // 播放、音量、切换媒体、播放器模式
  { id: 'mark', name: 'bookmarks' }, // 书签的跳转、添加、重命名
  { id: 'view', name: 'hkCatView' }, // 书架、全屏书签 / 缩略图、工具栏与总控栏、Esc
  { id: 'del', name: 'hkCatDel' }, // 删除记录
];
// 有功能的键：tip 说明（文案 key）；cat：类别（CATS 的 id，Shift 键本身没有）；hold：有长按功能，shift：受 Shift 影响（键帽角上的小标记）；
// mod：Shift 键本身（用 Shift 的强调色）。左右手上等价的键共用同一个对象（twins），类别也就相同。
const up: KeyDef = { tip: 'hkTipUp', cat: 'nav', shift: true },
  down: KeyDef = { tip: 'hkTipDown', cat: 'nav', shift: true },
  back: KeyDef = { tip: 'hkTipBack', cat: 'nav', hold: true },
  fwd: KeyDef = { tip: 'hkTipFwd', cat: 'nav', hold: true },
  mark: KeyDef = { tip: 'hkTipMark', cat: 'mark', hold: true, shift: true },
  rev: KeyDef = { tip: 'hkTipShift', mod: true },
  marks: KeyDef = { tip: 'hkTipMarks', cat: 'view' },
  thumbs: KeyDef = { tip: 'hkTipThumbs', cat: 'view' },
  volDown: KeyDef = { tip: 'hkTipVolDown', cat: 'media', shift: true },
  volUp: KeyDef = { tip: 'hkTipVolUp', cat: 'media', shift: true };
export const KEYS: Record<string, KeyDef> = {
  Esc: { tip: 'hkTipEsc', cat: 'view' },
  F2: { tip: 'hkTipRename', cat: 'mark' },
  W: up,
  S: down,
  A: back,
  D: fwd,
  F: mark,
  C: marks,
  V: thumbs,
  B: { tip: 'viewShelf', cat: 'view' },
  T: { tip: 'hkTipBars', cat: 'view' },
  Z: { tip: 'hkTipDeck', cat: 'media' },
  Q: volDown,
  E: volUp,
  ShiftLeft: rev,
  Space: { tip: 'hkTipSpace', cat: 'media', shift: true },
  ';': volDown,
  "'": volUp,
  Enter: mark,
  ShiftRight: rev,
  '[': marks,
  ']': thumbs,
  Home: { tip: 'hkTipStart', cat: 'nav' },
  End: { tip: 'hkTipEnd', cat: 'nav' },
  PageUp: { tip: 'prev', cat: 'nav' },
  PageDown: { tip: 'next', cat: 'nav' },
  Delete: { tip: 'hkTipDelete', cat: 'del' },
  ArrowUp: up,
  ArrowDown: down,
  ArrowLeft: back,
  ArrowRight: fwd,
};
// 与这个键等价的键（另一只手上同一个功能）。
export const twins = (id: string): string[] =>
  Object.keys(KEYS).filter((k) => k !== id && KEYS[id] && KEYS[k] === KEYS[id]);
const NAMES: Record<string, string> = {
  Insert: 'Ins',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Delete: 'Del',
  CapsLock: 'Caps',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl',
  MetaLeft: 'Win',
  AltLeft: 'Alt',
  AltRight: 'Alt',
  ContextMenu: 'Menu',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
};
// 鼠标：三个按键的图例，以及阅读区示意（四条边缘呼出带提示框；左 / 右半屏翻屏只是标注）。
export const MOUSE: {
  buttons: Array<{ part: string; label: string }>;
  areas: Array<{ id: string; label: string; tip?: string }>;
} = {
  buttons: [
    { part: 'l', label: 'hkMouseL' },
    { part: 'w', label: 'hkMouseW' },
    { part: 'r', label: 'hkMouseR' },
  ],
  areas: [
    { id: 'top', label: 'setToolbar', tip: 'hkTipTop' },
    { id: 'left', label: 'shelfmarks', tip: 'hkTipLeft' },
    { id: 'half-l', label: 'hkHalfL' },
    { id: 'half-r', label: 'hkHalfR' },
    { id: 'right', label: 'hkThumbBar', tip: 'hkTipRight' },
    { id: 'bottom', label: 'controlBar', tip: 'hkTipBottom' },
  ],
};
// 图示覆盖不到的按键：[[按键…], 说明]，多个按键之间是“或”，“+”表示组合键。
export const MORE: Array<[keys: string[], text: string]> = [
  [['W A S D', '↑ ↓ ← →'], 'hkMoreOverview'],
  [['/', 'Ctrl+F'], 'hkMoreSearch'],
  [['↑ ↓ ← →'], 'hkMoreShelf'],
  [['Ctrl+C'], 'hkMoreCopy'],
  [['Alt+←', 'Alt+→'], 'hkMoreNav'],
  [['1 … 9 0'], 'hkMoreRate'], // shelf/rating.ts：阅读时作用于当前书，书架里作用于选中的卡片
];
// 说明文字拆成片段：*…* 是长按（.em-hold），“Shift”是修饰键（.em-shift），其余是普通文字。plain 为去掉标记的纯文本。
export const plain = (text: string): string => text.replace(/\*/g, '');
type Piece = [kind: 'hold' | 'shift' | '', text: string];
export function pieces(text: string): Piece[] {
  return text
    .split(/(\*[^*]+\*|\bShift\b)/)
    .filter(Boolean)
    .map((s): Piece => (s[0] === '*' ? ['hold', s.slice(1, -1)] : s === 'Shift' ? ['shift', s] : ['', s]));
}

// 固定存在于页面里的元素（index.html）；不 import ui/dom.ts，这个文件的数据部分要能在没有 DOM 的核心测试里加载。
const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
export function install(ctx: Ctx): void {
  const { t, make } = ctx,
    dialog = byId<HTMLDialogElement>('help'),
    body = byId('helpBody'),
    tip = make('div', 'hk-tip');
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  dialog.append(tip);
  const name = (id: string): string => (id === 'Space' ? t('hkSpace') : (NAMES[id] ?? id));
  const rich = (text: string): Array<string | HTMLElement> =>
    pieces(text).map(([kind, s]) => (kind ? make('span', 'em-' + kind, s) : s));
  const richEl = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls: string,
    text: string,
  ): HTMLElementTagNameMap[K] => {
    const el = make(tag, cls);
    el.append(...rich(text));
    return el;
  };
  // 功能项：可聚焦；说明（功能键前加键名）写进 aria-label，也是悬停 / 聚焦时提示框的文字。
  // 功能键的类别名放在键名之后（提示框里是带类别色的小标签）。
  function item(el: HTMLElement, text: string, key?: string, cat?: string): HTMLElement {
    el.tabIndex = 0;
    el.setAttribute('role', 'listitem');
    el.dataset.tip = text;
    if (key) el.dataset.name = key;
    if (cat) el.dataset.cat = cat;
    el.setAttribute('aria-label', [key, cat && catName(cat), plain(text)].filter(Boolean).join(' '));
    return el;
  }
  const catName = (id: string): string => t(CATS.find((c) => c.id === id)!.name);
  // 键帽上只有键名（单键宽放不下的长键名如 Home、PgUp 略小一号）；占位键的键名用 ::after 画（极淡），不进入 textContent 和读屏。长按 / Shift 的角标也是 CSS 画的。
  function key(id: string): HTMLElement {
    const f = KEYS[id],
      el = make('div', 'hk-key');
    el.dataset.key = id;
    if (!f) {
      el.dataset.cap = name(id);
      el.setAttribute('aria-hidden', 'true');
      return el;
    }
    el.classList.add('on');
    if (f.mod) el.classList.add('mod');
    if (f.shift) el.classList.add('has-shift');
    if (f.hold) el.classList.add('has-hold');
    el.append(make('span', 'hk-cap', name(id)));
    return item(el, t(f.tip), name(id), f.cat);
  }
  // 键帽按 1/4 键宽的网格列排布，列号由真实键盘上的位置算出。
  function zone(z: Zone): HTMLElement {
    const sec = make('section', 'hk-zone hk-' + z.id),
      grid = make('div', 'hk-keys');
    let cutL = false,
      cutR = false;
    grid.setAttribute('role', 'list');
    grid.setAttribute('aria-label', t(z.title));
    grid.style.gridTemplateColumns = 'repeat(' + Math.round((z.to - z.from) * 4) + ',1fr)';
    grid.style.gridTemplateRows = z.rows
      .map((r) => (!r ? '2px' : r === 'fn' || r === 'num' ? 'var(--hk-row1)' : 'var(--hk-row)'))
      .join(' ');
    z.rows.forEach((r, i) => {
      if (!r) return;
      let x = 0;
      for (const [id, w] of ROWS[r]) {
        const a = Math.max(x, z.from),
          b = Math.min(x + w, z.to);
        if (id && b - a >= 0.25) {
          const el = key(id);
          if (KEYS[id] && w <= 1 && name(id).length > 3) el.classList.add('long');
          el.style.gridArea =
            i + 1 + ' / ' + (Math.round((a - z.from) * 4) + 1) + ' / auto / span ' + Math.round((b - a) * 4);
          if (x < z.from) {
            el.classList.add('cut-l');
            cutL = true;
          }
          if (x + w > z.to) {
            el.classList.add('cut-r');
            cutR = true;
          }
          grid.append(el);
        }
        x += w;
      }
    });
    grid.classList.toggle('fade-l', cutL);
    grid.classList.toggle('fade-r', cutR);
    sec.append(make('h3', '', t(z.title)), grid);
    return sec;
  }
  function mouse(): HTMLElement {
    const sec = make('section', 'hk-zone hk-mouse'),
      wrap = make('div', 'hk-mouse-body'),
      btns = make('div', 'hk-buttons'),
      screen = make('div', 'hk-screen');
    btns.setAttribute('role', 'list');
    btns.setAttribute('aria-label', t('hkMouse'));
    for (const b of MOUSE.buttons) {
      const el = make('div', 'hk-btn'),
        ico = make('span', 'hk-mouse-ico');
      ico.dataset.part = b.part;
      ico.setAttribute('aria-hidden', 'true');
      ico.append(make('i', 'l'), make('i', 'r'), make('i', 'w'));
      el.dataset.mouse = b.part;
      el.setAttribute('role', 'listitem');
      el.append(ico, richEl('span', '', t(b.label)));
      btns.append(el);
    }
    screen.setAttribute('role', 'list');
    screen.setAttribute('aria-label', t('hkMouse'));
    for (const a of MOUSE.areas) {
      const el = make('div', 'hk-area hk-a-' + a.id);
      el.dataset.area = a.id;
      el.append(make('span', '', t(a.label)));
      if (a.tip) item(el, t(a.tip));
      else el.setAttribute('role', 'listitem');
      screen.append(el);
    }
    wrap.append(btns, screen);
    sec.append(make('h3', '', t('hkMouse')), wrap);
    return sec;
  }
  function more(): HTMLElement {
    const list = make('dl', 'hk-more');
    for (const [alternatives, text] of MORE) {
      const line = make('div'),
        keys = make('dt');
      alternatives.forEach((combo, i) => {
        if (i) keys.append(make('span', 'or', '/'));
        combo.split('+').forEach((k, j) => {
          if (j) keys.append('+');
          keys.append(make('kbd', '', k));
        });
      });
      line.append(keys, richEl('dd', '', t(text)));
      list.append(line);
    }
    return list;
  }
  // 图例：两种强调色（与键帽角标、提示框里的颜色一致）与各功能类别的颜色和名称。
  function legend(): HTMLElement {
    const p = make('p', 'hk-legend');
    p.append(
      make('span', 'lg-hold em-hold', t('hkHold')),
      make('span', 'lg-shift em-shift', 'Shift'),
      ...CATS.map((c) => {
        const s = make('span', 'lg-cat hk-cat', t(c.name));
        s.dataset.cat = c.id;
        return s;
      }),
      make('span', 'lg-hint', t('hkHint')),
    );
    return p;
  }
  // 图例放在标题行（窄窗口时自动换行），省出竖向空间。
  function render(): void {
    stale = false;
    hide();
    dialog.querySelector('.hk-legend')?.remove();
    dialog.querySelector('header>[data-close]')!.before(legend());
    body.replaceChildren(...ZONES.map(zone), mouse(), more());
  }

  // 悬停与键盘焦点是同一个“选中”：同一时间只有一个提示框；指针离开后回到焦点所在的项。
  // 提示框放在该项正下方，下面放不下就放上方，横向夹在对话框内，不遮住该项。
  // 选中一个功能键时，另一只手上与它等价的键一起高亮（.twin）。
  let pointed: HTMLElement | null = null;
  function pair(el: HTMLElement | null): void {
    for (const k of body.querySelectorAll('.hk-key.twin')) k.classList.remove('twin');
    const id = el?.dataset.key;
    if (id)
      for (const k of body.querySelectorAll<HTMLElement>('.hk-key.on'))
        if (twins(id).includes(k.dataset.key as string)) k.classList.add('twin');
  }
  function show(el: HTMLElement | null): void {
    if (!el?.dataset.tip || !dialog.open) {
      tip.hidden = true;
      pair(null);
      return;
    }
    pair(el);
    const cat = el.dataset.cat,
      chip = cat ? make('span', 'hk-cat', catName(cat)) : null;
    if (chip && cat) chip.dataset.cat = cat;
    tip.replaceChildren(
      ...(el.dataset.name ? [make('kbd', '', el.dataset.name), ' '] : []),
      ...(chip ? [chip, ' '] : []),
      ...rich(el.dataset.tip),
    );
    tip.hidden = false;
    tip.style.left = '0px'; // 先放到左端再量宽度：留在上一个位置会按剩下的宽度折行
    const d = dialog.getBoundingClientRect(),
      r = el.getBoundingClientRect(),
      w = tip.offsetWidth,
      h = tip.offsetHeight;
    const x = Math.max(8, Math.min(d.width - w - 8, r.left + r.width / 2 - w / 2 - d.left));
    const below = r.bottom + 6 - d.top,
      above = r.top - 6 - h - d.top;
    tip.style.left = x + 'px';
    tip.style.top = (below + h <= d.height - 8 || above < 8 ? Math.min(below, d.height - 8 - h) : above) + 'px';
  }
  function hide(): void {
    pointed = null;
    tip.hidden = true;
    pair(null);
  }
  const focused = (): HTMLElement | null =>
    body.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
  body.addEventListener('pointerover', (e) => {
    const el = (e.target as Element).closest<HTMLElement>('[data-tip]');
    if (el === pointed) return;
    pointed = el;
    show(el || focused());
  });
  body.addEventListener('pointerleave', () => {
    pointed = null;
    show(focused());
  });
  body.addEventListener('focusin', (e) => show((e.target as Element).closest<HTMLElement>('[data-tip]')));
  body.addEventListener('focusout', () => queueMicrotask(() => show(pointed || focused())));
  // 滚动后提示框跟着焦点项重新定位，焦点项滚出可见范围（或只是悬停）就收起。
  body.addEventListener(
    'scroll',
    () => {
      pointed = null;
      const el = focused(),
        r = el?.getBoundingClientRect(),
        b = body.getBoundingClientRect();
      show(r && r.bottom > b.top && r.top < b.bottom ? el : null);
    },
    { passive: true },
  );
  dialog.addEventListener('close', hide);
  // 键位图第一次打开时才建（没打开过就不建）；换语言后只在打开着时重建，否则标脏、下次打开再建。
  let stale = true;
  new MutationObserver(() => {
    if (dialog.open && stale) render();
  }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
  ctx.on('lang', () => {
    stale = true;
    if (dialog.open) render();
  });
}
