// 播放器面板（播放器模式，media/deck.ts 把它装进盖满窗口的 #deckLayer）：只装在主文档里，可装进任意容器（mount，自动化测试也把它装进普通容器）。
// 它不是另一套播放：曲目、进度、播放列表都是 ctx.media.queue 的同一份，这里只是显示和操作。样式表在 index.html 静态链接（deckview.css 等）。
// - 自上而下：主体（.deck-body：内容区，当前曲目的画面经 ctx.media.stage.take 搬进来：视频按画面比例完整显示，音频是它的图（art.ts），
//   字幕照常；没有字幕可显示的音频在这里不显示音柱；固定时右侧停靠播放列表 decklist.ts）、功能栏（.deck-bar，占满面板宽度）：
//   标题行与播放行是与文件栏同一个组件（trackbar.ts，作用于当前曲目）：标题行（文件名居中：点击 / Enter 退出播放器模式并把正文定位到它，
//   完整路径在悬停提示里；右端是列表组：过滤、两个整理按钮、收藏列表，比按钮行的按钮小一号）、播放行（播放 / 暂停（按播放列表的状态）
//   + 进度条（书签标记，可点击拖动，悬停预览；合并进度条开着时是当前曲目所在的合并段）+ 时间（悬停换成快退 / 快进））、按钮行（中组在行内居中：上一个、下一个、循环范围（三态的轮换按钮 ui/cycle.ts）、
//   合并进度条（deckmerge.ts mergeButton：开关与选项的弹出层）、播放速率（`rateDial`，与媒体功能面板同一个组件）、字幕（ctx.player 登记的 'subs' 控件与菜单，与媒体功能面板同一个）、音量；右端是组件的按钮区（.deck-marks）：「添加书签」「标记范围」（虚拟书的页上还有「在原书中显示」）、「固定」、「退出播放器模式」。标题行右端的列表组依次是：过滤（悬停 / 聚焦 / 点击弹出二级按钮：音频、视频、只含书签；
//   有任何过滤生效时显示为按下）、整理书的顺序（二级按钮：书名正序 / 反序、文件夹时间正序 / 反序、书架顺序；列表里只有一本书时禁用）、
//   整理文件顺序（二级按钮：文件名正序 / 反序、修改时间正序 / 反序、书内顺序；不到两项时禁用；二级按钮是 ui/sortmenu.ts 的图标 + 短描述）——两者都是一次性的整理（同书架的「整理顺序」，queue.ts arrangeBooks / arrangeFiles），
//   点一次整理一次，之后顺序保持、当前曲目与播放状态不变——、收藏列表（最右，菜单见 deckfav.ts）。三行共用同一个左右内边距（deckview.css）。
//   「全部隐藏」段（功能栏与列表都不固定）时列表组从标题行搬到播放列表这一栏的底部一行（decklist.ts .deck-side-foot，随列表浮出；根元素的 .end-in-side），
//   其余两段在标题行右端；切换时先收起它的弹出层。它的弹出层开着时它所在的那一栏（功能栏或列表）不收起。
// - 音量：与总控栏的音量按钮是同一个组件（reader/controlbar-dial.ts volumeDial：悬停 / 聚焦弹出滑杆、档位与静音，滚轮逐档，点击静音），
//   在内容区上转滚轮也调音量（每格 5%，与按钮上的滚轮相同）。调音量的提示显示在这个面板的提示浮层里。
//   按钮只有图标，文字在 tooltip 与 aria-label；状态随 'media' / 'queue' / 'transport' 事件同步。
// - 「固定」（布局类偏好 'deckPin'，三段与旧值的读法见 core/deck.ts PINS / pinMode）：按钮行右端一个轮换按钮（ui/cycle.ts，同总控栏的循环：
//   三段各一个图标，提示与 aria-label 写当前段，悬停 / 聚焦弹出三段直接选）。功能栏固定（'bar'、'all'，根元素的 .pinned）时常显在面板底部（占满宽度）；
//   不固定（'none'）时收起、内容区占满：鼠标移到面板下部（功能栏所在的高度）稍停即浮在内容区上淡入，移开稍等淡出
//   （键盘聚焦其中、音量或右组的弹出层开着时不淡出）。播放列表只在 'all'（.list-pinned）时停靠在功能栏上方的右侧，其余两段靠近右缘浮出
//   （decklist.ts，功能栏的高度范围内不触发：功能栏最右的「固定」、时间点得到）；'none' 段里列表浮出时盖在功能栏之上、占满面板的高度，
//   指针在已浮出的列表上（如它底部一行的右组）时功能栏不浮出，两者不同时争指针。
// - 「退出播放器模式」：按钮行最右、「固定」之后的按钮（ctx.deck.exit()，图标 exit）；Esc 与 Z 同样退出（deckkeys.ts）。
// - 应用窗口里（mount 的 resize 选项为真，即 ctx.deck.frame.can()）切换「固定」时保持内容区的大小：同步调用窗口的 resizeBy，
//   等窗口的 'resize' 再切换布局（设超时兜底），两者落在同一帧；目标尺寸见 core/deck.ts pinResize（任意两段之间）。
//   浏览器拒绝、或被屏幕与尺寸上限截断时照常切换布局，由内容区让出空间。浏览器标签页里不调整窗口。
// - 右键：面板里屏蔽系统右键菜单（输入框除外，如收藏列表的名称框）。
// - 没有当前曲目时内容区是一句说明（.deck-idle）；有曲目时画面总在内容区里（stage.take 由 media/deck.ts 在进入时调用）。
// - 内容区与阅读界面的画面是同一套交互（media/surface.ts 的 ctx.media.surface）：单击（没有拖动）= 播放 / 暂停当前曲目，按住横向拖动 =
//   快进 / 快退（同一套判定与换算），按钮、带 data-nodrag 的元素除外；竖向拖动什么也不做。
// - 提示浮层（hud.ts，与阅读界面同一个组件、同一套样式，在内容区中上部，按内容区大小缩放）：这个面板里发生的操作——内容区的拖动与滚轮、
//   窗口里的按键（← → / A D、Q / E）、时间处的快退 / 快进、音量按钮——提示都显示在这里。
// - 按键（deckkeys.ts，装在 keys 上：播放器模式里是 window，普通容器是容器本身；处理过的按键不再冒泡，不会作用到全局快捷键）：
//   空格 播放 / 暂停；← → / A D 点按 2 秒、按住递增快退 / 快进（ctx.pageHold，与长按 A / D 同一份逻辑）；↑ ↓ 在列表里移动选中项，Enter 播放它；
//   Q / ; 、E / ' 音量（提示带音量条）；Shift+Q / ; 、Shift+E / ' 播放列表的上一个 / 下一个（按住不连续切换）；Esc、Z 退出播放器模式。
//   焦点在按钮上时空格、Enter 交给按钮；菜单、输入框里的按键不在这里处理。
// - 尺寸：容器是 size 查询容器（deck）；内容区占去其余高度（画面 object-fit 保持比例），窗口变矮时依次收起按钮行、标题行，
//   变窄时按钮行改为从左排起、按钮等分缩小，再窄收起时间，固定的播放列表放不下时改为浮出，任何尺寸都不溢出容器（deckview.css）。
// mount(容器, {keys, resize}) → {root, screen（交给 stage.take 的容器）, ready（已完成的 Promise，保持签名）, destroy()}；resize 为真时切换「固定」
// 会调整窗口的大小（只在应用窗口里）；destroy 时画面若在这里，先收回页内。
import { extend } from '../core/lang.ts';
import { SCOPES, toggleType } from '../core/playlist.ts';
import { pinResize, pinMode, pinParts, PINS, STAGE_MIN } from '../core/deck.ts';
import { cycle } from '../ui/cycle.ts';
import { peeker } from '../ui/peeker.ts';
import { setIcon, setLabel, keepFocus, pickCheck } from '../ui/dom.ts';
import { morePop } from '../ui/hoverpop.ts';
import { volumeDial, dial } from '../reader/controlbar-dial.ts';
import { RATES, RATE_STEP, rateOf, stepRate, rateText, rateLabel } from '../core/control.ts';
import { RATE_PRESETS } from '../core/mediapanel.ts';
import { audioArt } from './art.ts';
import { trackBar } from './trackbar.ts';
import { sortItem, relabel } from '../ui/sortmenu.ts';
import { playlist, install as installList } from './decklist.ts';
import { favorites } from './deckfav.ts';
import { mergeButton } from './deckmerge.ts';
import { deckKeys } from './deckkeys.ts';
import type { Book, Page } from '../types/model.ts';
import type { DeckPin, PlayScope } from '../types/prefs.ts';
import type { MediaEventKey, QueueEventKey } from '../types/events.ts';
import type { Ctx } from '../types/ctx.ts';
import type {
  DeckMountOptions,
  DeckViewHandle,
  MediaHud,
  MediaPlayer,
  PlayerControlState,
  QueueBookSort,
  QueueFileSort,
} from './types.ts';

extend({
  deckEmpty: [
    'Nothing is playing. Click a video or audio in the reader to play it.',
    '没有正在播放的媒体。在阅读区点视频或音频即可播放。',
    '再生中のメディアはありません。リーダーで動画か音声をクリックすると再生します。',
    '재생 중인 미디어가 없습니다. 리더에서 동영상이나 오디오를 클릭하면 재생됩니다.',
  ],
  deckList: ['Play list', '播放列表', '再生リスト', '재생 목록'],
  deckFav: ['Saved play lists', '收藏列表', '保存したリスト', '저장된 목록'],
  deckExit: ['Exit player mode', '退出播放器模式', 'プレーヤーモードを終了', '플레이어 모드 종료'],
  deckPinBar: ['Pinned: controls', '底部固定', '固定：コントロール', '고정: 컨트롤'],
  deckPinAll: [
    'Pinned: controls and play list',
    '底部和播放列表固定',
    '固定：コントロールと再生リスト',
    '고정: 컨트롤과 재생 목록',
  ],
  deckPinNone: ['All hidden', '全部隐藏', 'すべて隠す', '모두 숨김'],
  deckLoopList: ['Loop: play list', '循环：列表', 'ループ：リスト', '반복: 목록'],
  deckFilter: ['Filter', '筛选', '絞り込み', '필터'],
  deckAudio: ['Type: audio', '类型：音频', '種類：音声', '유형: 오디오'],
  deckVideo: ['Type: video', '类型：视频', '種類：動画', '유형: 동영상'],
  deckMarked: ['Only files with bookmarks', '只含书签', 'しおりのあるファイルだけ', '책갈피가 있는 파일만'],
  deckSortBooks: ['Arrange the books', '整理书的顺序', '本の順序を整理', '책 순서 정리'],
  deckSortFiles: ['Arrange the files', '整理文件顺序', 'ファイルの順序を整理', '파일 순서 정리'],
  deckShelfOrder: ['Shelf order', '书架顺序', '本棚の順序', '책장 순서'],
  deckPageOrder: ['Order in the book', '书内顺序', '本の中の順序', '책 안의 순서'],
});

export interface DialHandle {
  button: HTMLButtonElement;
  pop: HTMLDivElement;
  sync(): void;
  hide(): void;
}
interface VolumeDialHandle extends DialHandle {
  nudge(d: -1 | 1): void;
}
interface CycleHandle {
  button: HTMLButtonElement;
  pop: HTMLDivElement;
  sync(): void;
  hide(): void;
}
interface DeckViewInternal {
  media(key: MediaEventKey): void;
  queue(key: QueueEventKey): void;
  states(): void;
  range(): void;
  marks(book: Book): void;
  lang(): void;
}

const makeVolumeDial = volumeDial as unknown as (
  ctx: Ctx,
  opts?: { cls?: string; hud?: MediaHud | null },
) => VolumeDialHandle;
const makeCycle = cycle as unknown as <T extends string>(opts: {
  id: string;
  states: readonly { value: T; icon: string }[];
  get(): T;
  set(v: T): void;
  label(v: T): string;
  cls?: string;
  popCls?: string;
  button?: HTMLButtonElement | null;
}) => CycleHandle;

// 整理顺序的二级按钮（一次性，queue.ts arrangeBooks / arrangeFiles）：[种类, 文案]。时间：书按文件夹时间、文件按修改时间（与书架、阅读区的排序同名）。
const SORT_BOOKS: readonly (readonly [QueueBookSort, string])[] = [
    ['nameAsc', 'bsNameAsc'],
    ['nameDesc', 'bsNameDesc'],
    ['timeAsc', 'bsFolderOld'],
    ['timeDesc', 'bsFolderNew'],
    ['shelf', 'deckShelfOrder'],
  ],
  SORT_FILES: readonly (readonly [QueueFileSort, string])[] = [
    ['nameAsc', 'nameAsc'],
    ['nameDesc', 'nameDesc'],
    ['timeAsc', 'timeAsc'],
    ['timeDesc', 'timeDesc'],
    ['pages', 'deckPageOrder'],
  ];
// 循环范围（三态）的图标与文案 key：媒体功能面板（mediapanel.ts）共用。
export const SCOPE_ICON: Record<PlayScope, string> = { file: 'loop-file', list: 'loop-book', books: 'loop-books' },
  SCOPE_LABEL: Record<PlayScope, string> = { file: 'cbLoopFile', list: 'deckLoopList', books: 'cbLoopBooks' };
const PIN_ICON: Record<DeckPin, string> = { bar: 'pin-bar', all: 'pin-all', none: 'pin-none' },
  PIN_LABEL: Record<DeckPin, string> = { bar: 'deckPinBar', all: 'deckPinAll', none: 'deckPinNone' };
// 播放速率：显示当前倍数的按钮与小面板，与总控栏的滚动速率按钮是同一个组件（controlbar-dial.ts dial）；本面板与媒体功能面板（mediapanel.ts）共用。
// 小面板（返回的 pop）由调用方放进自己的根元素。
export function rateDial(ctx: Ctx, { id, cls }: { id: string; cls: string }): DialHandle {
  const { t } = ctx,
    T = () => ctx.transport;
  const d = dial({
    id,
    cls,
    label: () => t('mpRate') + ' ' + rateLabel(T().playRate),
    face: (b: HTMLButtonElement) => {
      b.textContent = rateText(T().playRate);
    },
    click: () => T().setPlayRate(1),
    nudge: (v: number) => T().setPlayRate(stepRate(T().playRate, v, 'play')),
    slider: {
      min: RATES.play.min,
      max: RATES.play.max,
      step: RATE_STEP,
      get: () => T().playRate,
      set: (v: number) => T().setPlayRate(rateOf(v, 'play')),
      text: rateLabel,
    },
    presets: RATE_PRESETS.map((v) => ({ value: v, text: rateLabel(v) })),
  }) as DialHandle;
  keepFocus(d.button);
  d.sync(); // 还没画过时按钮也有数字、名称与提示
  return d;
}
const PIN = 'deckPin',
  RESIZED = 300; // 调整窗口大小后最多等这么久的 'resize'，之后照常切换布局

export function install(ctx: Ctx): (box: HTMLElement, opts?: DeckMountOptions) => DeckViewHandle {
  const { t, make } = ctx;
  const Q = () => ctx.media.queue,
    M = () => ctx.media;
  ctx.prefs.add(PIN);
  installList(ctx);
  const views = new Set<DeckViewInternal>();
  const each = (fn: (v: DeckViewInternal) => void): void => {
    for (const v of views) fn(v);
  };
  ctx.on('media', (key) => each((v) => v.media(key)));
  ctx.on('queue', (key) => each((v) => v.queue(key)));
  ctx.on('marks', (book) => each((v) => v.marks(book)));
  ctx.on('range', () => each((v) => v.range()));
  // 换书：书签按钮能不能用（只给当前书添加）随之变化。
  ctx.on('select', () => each((v) => v.states()));
  ctx.on('synced', (book, keys) => keys.includes('bookmarks') && each((v) => v.marks(book)));
  ctx.on('lang', () => each((v) => v.lang()));
  // 播放速率（总控栏、媒体功能面板里改了也一样）。
  ctx.on('transport', () => each((v) => v.states()));

  return function mount(box: HTMLElement, { keys = box, resize = false }: DeckMountOptions = {}): DeckViewHandle {
    const ready = Promise.resolve();
    // 播放器：当前曲目的（与阅读界面的当前文件无关），没有为 null。
    const tp = (): MediaPlayer | null => M().track() ?? null;

    // ---- DOM
    // 按钮：鼠标点击不夺焦点（之后按空格仍是播放 / 暂停，不会再点一次它）；键盘仍可 Tab 聚焦。
    function btn(id: string, name: string, label: string, action: () => void, cls = ''): HTMLButtonElement {
      const b: HTMLButtonElement = keepFocus(ctx.iconButton(name, t(label), action, cls));
      b.dataset.id = id;
      b.dataset.label = label;
      return b;
    }
    // 按文案 key 设提示与读屏名称，并记下 key（labels() 在语言变了时据此刷新）。
    const setKey = (b: HTMLElement, key: string): void => {
      b.dataset.label = key;
      setLabel(b, t(key));
    };
    const press = (b: Element, on: boolean | undefined): void => b.setAttribute('aria-pressed', String(!!on));
    const root = make('div', 'deck'),
      body = make('div', 'deck-body'),
      stage = make('div', 'deck-stage'),
      art = make('div', 'deck-art-box'),
      screen = make('div', 'deck-screen'),
      idle = make('div', 'deck-idle'),
      dock = make('div', 'deck-bar'),
      tools = make('div', 'deck-tools'),
      toolsMid = make('div', 'deck-tools-mid'),
      listTools = make('div', 'tb-tools deck-listtools');
    stage.append(art, screen, idle);
    // 提示浮层：这个面板里的操作的提示都在这里（见文件开头）。
    const hud = M().hud(stage);
    // 标题行与播放行：与文件栏同一个组件（trackbar.ts），作用于当前曲目；它的按钮区（两个书签按钮 + 「固定」+ 退出）放在按钮行右端。
    const bar = trackBar(ctx, {
      names: {
        head: 'deck-head',
        name: 'deck-name',
        tools: 'deck-marks',
        line: 'deck-line',
        play: 'deck-play',
        time: 'deck-time',
      },
      button: (id, name, label, action) => btn(id, name, label, action, id === 'play' ? '' : 'deck-hb'),
      target: () => {
        const tr = Q().track();
        return tr ? { book: tr.book, page: tr.page, kind: tr.kind, player: tp() } : null;
      },
      press: () => Q().toggle(),
      playable: (f) => !!f,
      hud,
      after: () => later(),
    });
    const { head, line } = bar;
    let mode: DeckPin = pinMode(ctx.get(PIN));
    // 「固定」：三段的轮换按钮（PINS 的顺序），在按钮行右端。
    const pinCycle = makeCycle({
      id: 'pin',
      states: PINS.map((m) => ({ value: m, icon: PIN_ICON[m] })),
      get: () => mode,
      set: (m) => pin(m),
      label: (m) => t(PIN_LABEL[m]),
      cls: 'icon-btn deck-hb deck-pin',
    });
    const pinBtn = pinCycle.button;
    keepFocus(pinBtn); // 轮换按钮（ui/cycle.ts）：鼠标点击不夺焦点（同 btn）
    // 音量：总控栏的同一个组件（见文件开头），弹出层与按钮在同一个文档里；在按钮行里紧挨「合并进度条」。
    const vol = makeVolumeDial(ctx, { cls: 'deck-vol', hud });
    keepFocus(vol.button);
    // 退出播放器模式：按钮行最右，「固定」之后。
    const exitBtn = btn('exit', 'exit', 'deckExit', () => ctx.deck.exit(), 'deck-hb');
    bar.setTools([pinBtn, exitBtn], { origin: 'mark' });
    // 循环范围：三段的轮换按钮（SCOPES 的顺序）。
    const scopeCycle = makeCycle({
      id: 'scope',
      states: SCOPES.map((s) => ({ value: s, icon: SCOPE_ICON[s] })),
      get: () => Q().scope,
      set: (s) => Q().setScope(s),
      label: (s) => t(SCOPE_LABEL[s]),
      cls: 'icon-btn',
    });
    keepFocus(scopeCycle.button);
    // 播放速率与字幕：阅读界面被盖住，媒体功能面板用不了，这里放同样的两个控件。
    const rate = rateDial(ctx, { id: 'rate', cls: 'cb-rate deck-rate' });
    const subs = btn('subs', 'subtitles', 'mvSubs', () => {
      const p = tp();
      if (p) subsControl()?.click?.(p, ctx.player.api, subs);
      states();
    });
    subs.dataset.control = 'subs'; // 字幕菜单按 [data-control="subs"] 判断是否点在同一个按钮上（再点一次即收起）
    delete subs.dataset.label; // 文案随字幕的状态（states）
    const subsControl = () => ctx.player.controls().find((x) => x.id === 'subs');
    // 按钮行：中组（上一个、下一个、循环范围、合并进度条、播放速率、字幕、音量）居中，右组（过滤、整理、收藏列表）在右端。
    const B = {
      prev: btn('prev', 'skip-back', 'cbMediaPrev', () => Q().prev()),
      next: btn('next', 'skip-forward', 'cbMediaNext', () => Q().next()),
      scope: scopeCycle.button,
      filter: btn('filter', 'filter', 'deckFilter', () => {}),
      books: btn('sortBooks', 'sort-books', 'deckSortBooks', () => {}),
      files: btn('sortFiles', 'sort-files', 'deckSortFiles', () => {}),
      fav: btn('fav', 'star', 'deckFav', () => {}),
    };
    // 合并进度条（deckmerge.ts）：紧挨「循环范围」，弹出层放在面板根元素里。
    const mg = mergeButton(ctx, { root });
    toolsMid.append(B.prev, B.next, B.scope, mg.button, rate.button, subs, vol.button);
    listTools.append(B.filter, B.books, B.files, B.fav);
    // 书签与面板的按钮（组件的按钮区 bar.tools）在按钮行右端；管播放列表的一组在标题行右端（见文件开头）。
    tools.append(toolsMid, bar.tools);
    // 过滤的二级按钮：弹出层里的开关，点了不收起（keep-pop）。
    const pop = make('div', 'deck-pop'),
      filterBtn = {
        audio: btn('audio', 'music', 'deckAudio', () => Q().setTypes(toggleType(Q().types, 'audio')), 'keep-pop'),
        video: btn('video', 'film', 'deckVideo', () => Q().setTypes(toggleType(Q().types, 'video')), 'keep-pop'),
        marked: btn('marked', 'bookmark', 'deckMarked', () => Q().setMarked(!Q().marked), 'keep-pop'),
      };
    // 可多选的开关：按下时图标右上角带小勾（开发文档 guide/visual.md「可多选的图标按钮」）。
    pop.append(...Object.values(filterBtn).map(pickCheck));
    // 整理顺序的二级按钮：图标 + 短描述（ui/sortmenu.ts，与书架、阅读区的排序同一组件），点了即整理一次。
    function sortPop<K extends string>(list: readonly (readonly [K, string])[], run: (kind: K) => unknown): HTMLDivElement {
      const p = make('div', 'deck-pop deck-sort');
      for (const [kind, label] of list) {
        const b: HTMLButtonElement = sortItem(kind, label);
        b.addEventListener('click', () => run(kind));
        p.append(keepFocus(b));
      }
      return p;
    }
    const booksPop = sortPop(SORT_BOOKS, (k) => Q().arrangeBooks(k)),
      filesPop = sortPop(SORT_FILES, (k) => Q().arrangeFiles(k));
    dock.append(head, line, tools);
    body.append(stage);
    root.append(body, dock);
    box.append(root);
    root.append(pop, booksPop, filesPop, vol.pop, rate.pop);
    const filterPop = morePop(B.filter, pop),
      sortPops = [morePop(B.books, booksPop), morePop(B.files, filesPop)];

    // ---- 浮出：功能栏（不固定时）与播放列表（不固定或太窄时），状态机见 ui/peeker.ts。
    const dockPinned = (): boolean => pinParts(mode).dock;
    // 列表组（过滤、两个整理按钮、收藏列表）在哪里：「全部隐藏」时在播放列表这一栏的底部一行（随列表浮出），其余两段在标题行右端。
    const endInSide = (): boolean => mode === 'none';
    const volOpen = (): boolean => vol.pop.matches(':popover-open') || rate.pop.matches(':popover-open');
    // 列表组的弹出层开着：它所在的那一栏（功能栏或列表）不收起。
    const endBusy = (): boolean => filterPop.open() || sortPops.some((p) => p.open()) || fav.open();
    const dockBusy = (): boolean =>
      dock.matches(':hover') || dock.matches(':focus-within') || (!endInSide() && endBusy()) || volOpen() || mg.open();
    const dockPeek = peeker(root, 'dock-peek', dockBusy);
    const checkAll = (): void => {
      dockPeek.check();
      L.check();
    };
    const fav = favorites(ctx, { root, button: B.fav, size: () => L.info().n, onClose: () => checkAll() });
    for (const p of [pop, booksPop, filesPop, vol.pop, rate.pop, mg.pop])
      p.addEventListener('toggle', () => queueMicrotask(() => checkAll()));
    dock.addEventListener('focusin', () => dockPinned() || dockPeek.want(true, 0));
    dock.addEventListener('focusout', () => queueMicrotask(() => dockPeek.check()));
    const L = playlist(ctx, { root, busy: () => endInSide() && endBusy() });
    body.append(L.side);
    // 把列表组放到当前段该在的地方；切换时先收起它的弹出层（按钮换了位置，弹出层按新的位置再弹）。
    function placeEnd(): void {
      const host = endInSide() ? L.foot : head;
      root.classList.toggle('end-in-side', endInSide());
      if (listTools.parentNode === host) return;
      filterPop.hide();
      for (const p of sortPops) p.hide();
      fav.close();
      host.append(listTools);
    }
    // 「固定」：按段切换功能栏（.pinned）与列表（.list-pinned）的布局；按钮的图标与提示写当前段。
    const paintPin = (): void => pinCycle.sync();
    function layout(m: DeckPin): void {
      const p = pinParts(m);
      root.classList.toggle('pinned', p.dock);
      root.classList.toggle('list-pinned', p.list);
      placeEnd();
      // 功能栏改为浮出时指针就在它上面：保持浮出，移开再淡出。
      dockPeek.want(!p.dock, 0);
      L.pin();
    }
    let resizing: { mode: DeckPin; done(apply?: boolean): void } | null = null; // 等待窗口 'resize' 的 {mode, done}
    function pin(next: DeckPin): void {
      const from = mode;
      mode = next;
      ctx.put(PIN, next);
      paintPin();
      resizing?.done(false);
      if (!resize) return layout(next);
      // 应用窗口：内容区保持原来的大小，改为调整窗口（见文件开头）。
      const r = pinResize({
        from,
        to: next,
        width: window.innerWidth,
        side: L.width(),
        dock: dock.offsetHeight,
        stageMin: STAGE_MIN,
      });
      if (!r.dw && !r.dh) return layout(next);
      let timer = 0;
      const done = (apply = true): void => {
        if (resizing?.done !== done) return;
        resizing = null;
        clearTimeout(timer);
        window.removeEventListener('resize', onResize);
        if (apply) layout(next);
      };
      const onResize = (): void => done();
      resizing = { mode: next, done };
      window.addEventListener('resize', onResize);
      timer = setTimeout(done, RESIZED);
      try {
        window.resizeBy(r.dw, r.dh);
      } catch {
        done();
      }
    }
    root.classList.toggle('pinned', pinParts(mode).dock);
    root.classList.toggle('list-pinned', pinParts(mode).list);
    placeEnd();
    paintPin();
    // 指针在面板上移动：下部（功能栏所在的高度）浮出功能栏；右缘浮出播放列表（decklist.ts），功能栏的高度范围内右缘不触发。
    // 指针移动的几何（面板的矩形、功能栏的高）：缓存，面板或功能栏的尺寸变了、指针进入时才重取，移动时不读布局。
    let geo: { box: DOMRect; dockH: number } | null = null;
    const unmeasure = (): void => {
      geo = null;
    };
    root.addEventListener('pointerenter', unmeasure);
    const rootSize = new ResizeObserver(unmeasure);
    rootSize.observe(root);
    root.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const { box: b, dockH } = (geo ??= { box: root.getBoundingClientRect(), dockH: dock.offsetHeight }),
        band = e.clientY >= b.bottom - dockH && e.clientY <= b.bottom;
      // 指针在已浮出的列表上（如列表底部一行的按钮）时功能栏不浮出：列表盖在功能栏之上，两者不同时争指针。
      if (!dockPinned()) dockPeek.want(e.clientX >= b.left && e.clientX <= b.right && band && !L.over(e));
      L.hover(e, band, b);
    });
    root.addEventListener('pointerleave', () => {
      dockPeek.want(false);
      L.hide();
    });
    // 浮出的操作面板盖在内容区上时，字幕让到它上面（--dock-h）。
    const dockSize = new ResizeObserver(() => {
      unmeasure();
      root.style.setProperty('--dock-h', dock.offsetHeight + 'px');
    });
    dockSize.observe(dock);

    // ---- 内容区与状态
    let artPage: Page | null = null,
      idleLang = '';
    function paintStage(): void {
      const tr = Q().track();
      stage.dataset.kind = tr?.kind ?? '';
      // 音频：书的封面或按文件名配色的占位图。
      if (tr?.kind === 'audio') {
        if (artPage !== tr.page) {
          artPage = tr.page;
          art.replaceChildren(audioArt(ctx, make('span', 'deck-art'), tr.book, tr.page));
        }
      } else if (artPage) {
        artPage = null;
        art.replaceChildren();
      }
      // 没有曲目：一句说明（换了语言才重建）。
      idle.hidden = !!tr;
      if (!tr && idleLang !== ctx.lang) {
        idleLang = ctx.lang;
        idle.replaceChildren(make('p', '', t('deckEmpty')));
      }
    }
    function states(): void {
      const on = Q().playing(),
        q = Q();
      bar.states();
      // 播放键按播放列表的状态（含等着播放）。
      setIcon(bar.play, on ? 'pause' : 'play');
      setKey(bar.play, on ? 'mvPause' : 'mvPlay');
      line.classList.toggle('playing', on);
      stage.classList.toggle('playing', on);
      B.prev.disabled = !q.canStep(-1);
      B.next.disabled = !q.canStep(1);
      scopeCycle.sync();
      rate.sync();
      subsState();
      press(B.filter, q.filtering());
      press(filterBtn.audio, q.types.includes('audio'));
      press(filterBtn.video, q.types.includes('video'));
      press(filterBtn.marked, q.marked);
      // 整理：书籍顺序要有两本以上的书，文件顺序要有两项以上。
      const n = L.info();
      B.books.disabled = n.books < 2;
      B.files.disabled = n.n < 2;
    }
    // 字幕：与媒体功能面板同一个控件的状态（没有字幕、没有曲目时变暗）。
    function subsState(): void {
      const p = tp(),
        ctl = subsControl(),
        st: PlayerControlState = p && ctl?.state ? (ctl.state(p, ctx.player.api, subs) ?? {}) : { disabled: true };
      if (!p) subs.removeAttribute('aria-haspopup');
      subs.disabled = !!st.disabled || p?.state === 'failed';
      press(subs, !st.disabled && st.pressed);
      setLabel(subs, t(st.label ?? 'mvSubs'));
    }
    // 进度与时间（组件）；时间轴或曲目变了时内容区跟着重画。
    function progress(): void {
      if (bar.progress()) paintStage();
    }
    function refresh(list = true): void {
      paintStage();
      bar.refresh();
      states();
      if (list) L.paint();
    }

    // ---- 内容区的交互（media/surface.ts）：单击播放 / 暂停当前曲目，横向拖动定位，提示在这个面板里。
    const unsurface = M().surface(stage, {
      player: () => tp(),
      seek: (e) => !(e.target instanceof Element && e.target.closest('button')),
      play: (t) => !t.closest('button'),
      press: () => Q().toggle(),
      hud: () => hud,
      tap: true,
    });
    // 内容区上转滚轮：调音量（每格一档 5%，同音量按钮上的滚轮），提示在这个面板的浮层里；Ctrl + 滚轮留给浏览器缩放，弹出层里的照常滚动。
    stage.addEventListener(
      'wheel',
      (e) => {
        if (!e.deltaY || e.ctrlKey || (e.target instanceof Element && e.target.closest('[popover],dialog'))) return;
        e.preventDefault();
        vol.nudge(e.deltaY < 0 ? 1 : -1);
      },
      { passive: false },
    );
    // 屏蔽系统右键菜单（输入框除外）。
    root.addEventListener('contextmenu', (e) => {
      if (!(e.target instanceof Element && e.target.closest('input,textarea,[contenteditable="true"]'))) e.preventDefault();
    });

    // ---- 按键（deckkeys.ts）
    const deckkeys = deckKeys(ctx, { keys, player: tp, hud, list: L });

    // ---- 更新（动画帧）
    let frame = 0,
      listDirty = false;
    function later(list = true): void {
      listDirty ||= list;
      if (!frame)
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          refresh(listDirty);
          listDirty = false;
        });
    }
    function labels(): void {
      for (const b of root.querySelectorAll<HTMLButtonElement>('button[data-label]'))
        if (b.dataset.label) setKey(b, b.dataset.label);
      relabel(root);
      pinCycle.sync();
      scopeCycle.sync();
      rate.sync();
      root.setAttribute('aria-label', t('deckPanel'));
      bar.lang();
      L.lang();
    }
    const view: DeckViewInternal = {
      // 'media' 事件只响应面板用得上的键（白名单）：别的（'current'、'focus'：阅读焦点，'full'）与面板无关，面板只显示当前曲目。
      media(key) {
        if (key === 'time') return progress();
        if (key === 'state') {
          states();
          progress();
          return L.paint();
        }
        if (key === 'volume') return vol.sync();
        if (key === 'track') {
          L.track();
          return later(false);
        }
        if (key === 'merge') {
          // 合并进度条的分段、读取进度变了：列表的小线、按钮与选项、进度条随之更新。
          L.relist();
          mg.refresh();
          return later(false);
        }
        if (key === 'display' || key === 'deck' || key === 'controls') later();
      },
      queue(key) {
        if (key === 'list') {
          L.relist();
          fav.refresh();
        }
        if (key === 'favorites') fav.refresh();
        states();
      },
      states,
      // 前置标记（标记范围）变了：「标记范围」按钮的亮起、进度条上的标记。
      range() {
        bar.marks();
        bar.states();
      },
      marks(book) {
        bar.marks(book);
        bar.states(); // 书签变化后按钮的可用状态随之更新
      },
      lang() {
        labels();
        vol.sync();
        mg.refresh(true);
        fav.refresh();
        later();
      },
    };
    views.add(view);
    labels();
    L.relist();
    refresh();
    ready.then(() => window.requestAnimationFrame(() => L.reveal(true)));
    return {
      root,
      screen,
      ready,
      destroy() {
        if (!views.delete(view)) return;
        deckkeys.destroy();
        L.destroy();
        filterPop.hide();
        for (const p of sortPops) p.hide();
        vol.hide();
        fav.close();
        pinCycle.hide();
        scopeCycle.hide();
        mg.destroy();
        unsurface();
        hud.hide();
        dockSize.disconnect();
        rootSize.disconnect();
        if (M().stage.container === screen) M().stage.drop();
        root.remove();
      },
    };
  };
}
