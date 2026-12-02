// 总控栏：底部的操作栏。鼠标贴近底缘稍作停留即弹出、移开后收起（设置里可关闭底缘弹出），按 T 与顶部工具栏一起显示 / 收起。
// 与顶部工具栏同高、同宽、同样式（limits.ts 的 BAR_H，样式在 controlbar.css）：固定两行，每行 44px，任何宽度、任何文件类型下高度都不变，内容不换行。
// 靠窗口边缘的一行是功能按钮，靠正文的一行是信息，所以这里上面是文件行、下面是控制行：
// - 文件行：行容器 #filebar（始终占位，内容由文件栏模块放入：图片显示文件名与书签 / 封面按钮，视频、音频显示播放键 + 进度条 + 时间，filebar.ts），
//   经 ctx.controlBar.fileRow 取得，与总控栏一起显示 / 收起，显示 / 收起时派发 'controlbar'（是否显示）。
// - 控制行（按钮排布与收起顺序在 core/control.ts 的 ROW / COLLAPSE / rowPlan）：「自动滚动」圆形主按钮（.cb-round.run，= 空格；运行中显示暂停图标，再按停止；
//   任何书里都可用）相对整个栏居中（两半边等宽的网格，不随两侧按钮的数量偏移），从左到右：
//   [上一本、书首、书尾、下一本]（靠左）  [滚动速率、滚动模式]（紧贴主按钮）(自动滚动) [单文件模式、循环、自动播放]（紧贴主按钮）  [「⋯」、「固定」]（靠右）。
//   「⋯」有按钮被收起时才出现；「固定」（`data-id="pin"`，按下 = 固定中）。区与区之间靠间距分开，不画分隔线；强调色只用于主按钮、开着的开关（单文件模式、自动播放、固定）
//   与轮换按钮的当前状态，切书与书首 / 书尾用普通色。视频、音频的功能（上一个 / 下一个媒体、播放速率、音量、字幕等）在文件行的媒体功能面板里。
//   滚动模式、循环是轮换按钮（ui/cycle.ts：图标为当前状态、始终强调色，点击轮换，悬停 / 聚焦弹出全部状态直接选，方向键左右逐个切换）。
//   自动播放是开关按钮（按下 = 开）：就是偏好 'autoplay'（media/autoplay.ts 登记与使用，设置面板里没有这一项）；图片模式下 aria-disabled（不用原生 disabled），
//   提示写原因（core/control.ts 的 autoplayOk），点击弹出同一句提示、不切换，偏好的值不变。
// 速率按钮只显示一位小数的数字（不带「×」，与其他图标按钮同宽），提示与小面板里带「×」。
// 二级按钮（速率、「⋯」）与轮换按钮的选项悬停或键盘聚焦即在按钮正上方弹出（「⋯」点击也弹出），移开收起（ui/hoverpop.ts）。
// 窄窗口：不换行、高度不变，主按钮始终在正中。哪半边放不下，就按 core/control.ts 的 COLLAPSE 顺序（书首、书尾、单文件模式、循环、自动播放、滚动速率、滚动模式、上一本、下一本）
// 依次把那半边里的按钮连同它的小面板收进「⋯」（同样悬停 / 聚焦即弹出，里面的速率按钮的小面板与它嵌套显示）；「自动滚动」与「固定」从不收起。任何宽度都不横向溢出。
// 固定（布局类偏好 'cbPin'，控制行最右端的按钮）：总控栏停靠在阅读区底部常显（.docked，占满阅读区宽度，仍是两行），
// 阅读区让出它的高度（根元素的 --cbpin = BAR_H，style.css；视窗中心的内容不动由正文的尺寸变化处理）；底缘呼出、移开收起、Esc 与 T 都不再收起它
// （T 只开关顶部工具栏）。视频全屏时不停靠，照常由底缘弹出。
// 书名与阅读进度在顶部工具栏的书名行（toolbar.ts）。
// 上一本 / 下一本不设 title：悬停或键盘聚焦弹出书详情框（ctx.bookPeek）显示此刻会切到的那本，筛选生效时带说明 cbScoped（aria-label 保留）。
// 状态在 ctx.transport（transport.ts）；禁用规则在 core/control.ts（变暗禁用，不隐藏、不移动）。位置稳定：速率的数字宽度固定（一位小数），按钮禁用只变暗。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';
import type { LoopMode, PlayMode, SyncPrefKey } from '../types/prefs.ts';
import type { ControlButtonId, RowPlan } from '../core/control.ts';
import type { DialHandle } from './controlbar-dial.ts';
import { extend } from '../core/lang.ts';
import { toggle as rawToggle } from '../panels/settings.ts';
import {
  RATES,
  RATE_STEP,
  rateOf,
  stepRate,
  rateText,
  rateLabel,
  disabledControls,
  autoplayOk,
  MODES,
  LOOPS,
  ROW,
  rowPlan,
} from '../core/control.ts';
import { make as rawMake, icon, setIcon, setLabel, openDialog, say } from '../ui/dom.ts';
import { DWELL, LEAVE } from './toolbar.ts';
import { edgeReveal as rawEdgeReveal, leaveWatch as rawLeaveWatch, atEdge as rawAtEdge } from './edge.ts';
import { toStart as goStart, toEnd as goEnd, atStart, atEnd } from './nav.ts';
import { morePop } from '../ui/hoverpop.ts';
import { cycle as rawCycle } from '../ui/cycle.ts';
import { dial } from './controlbar-dial.ts';
import { BAR_H } from './limits.ts';
import { neighbor as rawNeighbor } from './session.ts';

interface CycleHandle {
  button: HTMLButtonElement;
  pop: HTMLDivElement;
  sync(): void;
  hide(): void;
}
type LabelSource = string | (() => string);
interface ControlButton extends HTMLButtonElement {
  label?: LabelSource;
}
const make = rawMake as unknown as Ctx['make'];
const toggle = rawToggle as unknown as (
  ctx: Ctx,
  opt: {
    id: SyncPrefKey;
    group: string;
    label: string;
    hint?: string;
    def?: boolean;
    apply?: (on: boolean) => void;
  },
) => void;
const cycle = rawCycle as unknown as <T extends string>(opt: {
  id: string;
  states: { value: T; icon: string }[];
  get(): T;
  set(v: T): void;
  label(v: T): string;
  cls?: string;
  popCls?: string;
}) => CycleHandle;
const edgeReveal = rawEdgeReveal as unknown as (
  ctx: Ctx,
  opts: {
    side: 'top' | 'bottom' | 'left' | 'right';
    inset?: (() => number) | null;
    dwell: number;
    allow(): boolean;
    near?: ((e: PointerEvent) => boolean) | null;
    open(): void;
  },
) => { cancel(): void };
const leaveWatch = rawLeaveWatch as unknown as (opts: {
  leave: number;
  inside(e: PointerEvent): boolean;
  idle(): boolean;
  close(): void;
}) => { stay(): void; watch(e: PointerEvent): void };
const atEdge = rawAtEdge as unknown as (
  side: 'top' | 'bottom' | 'left' | 'right',
  e: PointerEvent,
  inset?: number,
  box?: DOMRect | null,
) => boolean;
const neighbor = rawNeighbor as unknown as (d: number) => Book | null;

extend({
  tbEdgeBottom: [
    'Show the control bar at the bottom edge',
    '鼠标移到底缘时弹出总控栏',
    '下端でコントロールバーを表示',
    '아래쪽 가장자리에서 컨트롤 바 표시',
  ],
  cbScoped: [
    'Only switches within the shelf filter results',
    '仅在书架筛选结果内切换',
    '本棚の絞り込み結果の中だけで切り替え',
    '책장 필터 결과 안에서만 전환',
  ],
  cbScrollRate: ['Scroll speed', '滚动速率', 'スクロール速度', '스크롤 속도'],
  cbSingle: ['Single file', '单文件模式', '1 ファイルずつ表示', '한 파일씩 보기'],
  cbModeOf: ['Scroll mode: {m}', '滚动模式：{m}', 'スクロールモード：{m}', '스크롤 모드: {m}'],
  cbComic: ['Image', '图片', '画像', '이미지'],
  cbMixed: ['Mixed', '混合', 'ミックス', '혼합'],
  cbMedia: ['Media', '影音', 'メディア', '미디어'],
  cbAutoScroll: ['Auto-scroll', '自动滚动', '自動スクロール', '자동 스크롤'],
  cbAutoScrollStop: ['Stop auto-scroll', '停止自动滚动', '自動スクロールを停止', '자동 스크롤 중지'],
  cbLoopFile: ['Loop: single file', '循环：单文件', 'ループ：1 ファイル', '반복: 파일 하나'],
  cbLoopBook: ['Loop: this book', '循环：本书', 'ループ：この本', '반복: 이 책'],
  cbLoopBooks: ['Loop: across books', '循环：跨书', 'ループ：本をまたぐ', '반복: 책 넘어'],
  cbPin: ['Pin the control bar', '固定总控栏', 'コントロールバーを固定', '컨트롤 바 고정'],
  toTop: ['Back to top', '回到顶部', '先頭へ', '맨 위로'],
  toEnd: ['Jump to end', '滚到底部', '末尾へ', '맨 아래로'],
});

const MODE_ICON: Record<PlayMode, string> = { comic: 'mode-comic', mixed: 'mode-mixed', media: 'mode-media' },
  MODE_LABEL: Record<PlayMode, string> = { comic: 'cbComic', mixed: 'cbMixed', media: 'cbMedia' },
  LOOP_ICON: Record<LoopMode, string> = { file: 'loop-file', book: 'loop-book', books: 'loop-books' },
  LOOP_LABEL: Record<LoopMode, string> = { file: 'cbLoopFile', book: 'cbLoopBook', books: 'cbLoopBooks' };

export function install(ctx: Ctx): void {
  const { main, t, fmt } = ctx;
  const T = () => ctx.transport;

  // ---- DOM：#controlbar 是弹出层，内含文件行的容器（#filebar，始终占位）与控制行。
  const bar = make('div');
  bar.id = 'controlbar';
  bar.setAttribute('role', 'toolbar');
  bar.hidden = true;
  const fileRow = make('div');
  fileRow.id = 'filebar';
  const row = make('div', 'cb-row');
  bar.append(fileRow, row);
  // 图标按钮：文字只在 title 与 aria-label（label 为文案 key 或返回文字的函数）。
  const btns: Record<string, ControlButton> = {};
  function btn(
    id: string,
    name: string,
    label: LabelSource,
    action: ((e: MouseEvent) => void) | null,
    cls = '',
  ): ControlButton {
    const b: ControlButton = make('button', 'cb-btn ' + cls);
    b.dataset.id = id;
    b.append(icon(name));
    b.label = label;
    if (action) b.addEventListener('click', action);
    btns[id] = b;
    return b;
  }
  const labelOf = (b: ControlButton): string =>
    typeof b.label === 'function' ? b.label() : b.label ? t(b.label) : '';
  const pressed = (b: HTMLElement, on: boolean): void => b.setAttribute('aria-pressed', String(!!on));
  // 「⋯」弹出层：窄窗口时收进来的次要按钮。悬停或键盘聚焦即在「⋯」正上方弹出，点了里面的按钮即收起
  // （速率按钮除外：它的小面板在弹出层上方接着用，与「⋯」嵌套显示）。
  const dials: DialHandle[] = [];
  const moreB = btn('more', 'more', 'more', null, 'cb-more'),
    morePopEl = make('div', 'cb-pop cb-more-pop'),
    moreH = morePop(moreB, morePopEl);
  moreB.hidden = true;
  let pinned = false; // 「固定」（下面的偏好登记后取值）

  // 左半边靠左的一组：上一本、书首、书尾、下一本；紧贴主按钮的一组：滚动速率、滚动模式。
  const prevBook = btn('prevBook', 'book-prev', 'prev', null, 'cb-book'),
    toStart = btn('toStart', 'to-top', 'toTop', null),
    toEnd = btn('toEnd', 'to-end', 'toEnd', null),
    nextBook = btn('nextBook', 'book-next', 'next', null, 'cb-book');
  prevBook.dataset.act = 'prev';
  nextBook.dataset.act = 'next';
  toStart.dataset.act = 'toStart';
  toEnd.dataset.act = 'toEnd';
  const scrollDial = dial({
    id: 'scrollRate',
    cls: 'cb-rate',
    label: () => t('cbScrollRate') + ' ' + rateLabel(T().scrollRate),
    face: (b) => {
      b.textContent = rateText(T().scrollRate);
    },
    click: () => T().setScrollRate(1),
    nudge: (d) => T().setScrollRate(stepRate(T().scrollRate, d, 'scroll')),
    slider: {
      min: RATES.scroll.min,
      max: RATES.scroll.max,
      step: RATE_STEP,
      get: () => T().scrollRate,
      set: (v) => T().setScrollRate(rateOf(v, 'scroll')),
      text: rateLabel,
    },
    presets: RATES.scroll.presets.map((v) => ({ value: v, text: rateLabel(v) })),
  });
  btns.scrollRate = scrollDial.button;

  // 滚动模式、循环是轮换按钮（ui/cycle.ts：一个按钮显示当前状态，点击轮换，悬停 / 聚焦弹出全部状态直接选，方向键左右逐个切换）。
  const cycles: CycleHandle[] = [];
  const modeCycle = cycle({
    id: 'mode',
    states: MODES.map((m) => ({ value: m, icon: MODE_ICON[m] })),
    get: () => T().mode,
    set: (m) => T().setMode(m),
    label: (m) => fmt('cbModeOf', { m: t(MODE_LABEL[m]) }),
    cls: 'cb-btn',
    popCls: 'cb-pop',
  });
  const loopCycle = cycle({
    id: 'loop',
    states: LOOPS.map((v) => ({ value: v, icon: LOOP_ICON[v] })),
    get: () => T().loop,
    set: (v) => T().setLoop(v),
    label: (v) => t(LOOP_LABEL[v]),
    cls: 'cb-btn',
    popCls: 'cb-pop',
  });
  cycles.push(modeCycle, loopCycle);
  btns.mode = modeCycle.button;
  btns.loop = loopCycle.button;
  const loop = loopCycle.button;
  // 自动滚动：控制行正中的圆形主按钮（强调色，运行中为暂停图标）。
  const play = btn('play', 'autoscroll', 'cbAutoScroll', () => T().toggle(), 'cb-round run'),
    single = btn('single', 'single-file', 'cbSingle', () => T().setSingle(!T().single), 'cb-toggle');
  // 自动播放：开关按钮（偏好 'autoplay'，media/autoplay.ts 登记；按下 = 开）。图片模式下不可用：aria-disabled + 变暗，提示写原因，点击弹出同一句提示、不切换。
  const autoplayOn = () => ctx.get('autoplay') === true,
    autoplayTip = () => t(autoplayOk(T().mode) ? 'mvAutoplayTip' : 'mvAutoplayComic'),
    flipAutoplay = () => {
      if (!autoplayOk(T().mode)) return say(autoplayTip());
      ctx.put('autoplay', !autoplayOn());
      syncAutoplay();
    },
    autoplay = btn('autoplay', 'autoplay', autoplayTip, flipAutoplay, 'cb-toggle');
  function syncAutoplay() {
    pressed(autoplay, autoplayOn());
    if (autoplayOk(T().mode)) autoplay.removeAttribute('aria-disabled');
    else autoplay.setAttribute('aria-disabled', 'true');
    setLabel(autoplay, autoplayTip());
  }

  // 固定：停靠在阅读区底部常显（见下「固定」），按下 = 固定中。
  const pinB = btn('pin', 'pin-bar', 'cbPin', () => pin(!pinned), 'cb-pin');
  dials.push(scrollDial);

  document.body.append(bar);

  // ---- 排布：按 core/control.ts 的 rowPlan 把按钮（连同它的小面板）、「⋯」放进控制行的四组与「⋯」弹出层。
  // 控制行是三列的网格：左半边 | 主按钮 | 右半边（两半边等宽，主按钮因此在正中，样式见 controlbar.css）。
  const popOf: Partial<Record<ControlButtonId, HTMLElement>> = {
    scrollRate: scrollDial.pop,
    mode: modeCycle.pop,
    loop: loopCycle.pop,
  };
  const nodesOf = (id: ControlButtonId): HTMLElement[] => {
    const pop = popOf[id];
    return pop ? [btns[id], pop] : [btns[id]];
  };
  const sideL = make('div', 'cb-side cb-side-l'),
    sideR = make('div', 'cb-side cb-side-r'),
    gLeft = make('div', 'cb-tools cb-far'), // 上一本、书首、书尾、下一本（靠左）
    gMidL = make('div', 'cb-tools cb-near'), // 滚动速率、滚动模式（紧贴主按钮）
    gMidR = make('div', 'cb-tools cb-near'), // 单文件模式、循环、自动播放（紧贴主按钮）
    gEdge = make('div', 'cb-tools cb-edge'); // 「⋯」、固定（靠右）
  sideL.append(gLeft, gMidL);
  sideR.append(gMidR, gEdge);
  row.append(sideL, play, sideR);
  let placed: string | null = null;
  function hidePops() {
    for (const d of dials) d.hide();
    moreH.hide();
    for (const x of cycles) x.hide();
  }
  function place(plan: RowPlan) {
    const key = [...plan.hidden].join();
    if (key === placed) return;
    placed = key;
    hidePops();
    const shown = (ids: readonly ControlButtonId[]) => ids.filter((id) => !plan.hidden.has(id)).flatMap(nodesOf);
    moreB.hidden = !plan.more;
    gLeft.replaceChildren(...shown(ROW.left));
    gMidL.replaceChildren(...shown(ROW.midLeft));
    gMidR.replaceChildren(...shown(ROW.midRight));
    gEdge.replaceChildren(moreB, morePopEl, pinB);
    morePopEl.replaceChildren(
      ...[...ROW.left, ...ROW.midLeft, ...ROW.midRight].filter((id) => plan.hidden.has(id)).flatMap(nodesOf),
    );
  }
  place(rowPlan(Infinity));

  // ---- 状态显示
  const showing = () => ctx.showing(bar);
  const others = () => !!ctx.current && ctx.readingList().some((b) => b !== ctx.current);
  function texts() {
    bar.setAttribute('aria-label', t('controlBar'));
    for (const b of Object.values(btns)) if (b.label && !b.classList.contains('cb-book')) setLabel(b, labelOf(b));
    for (const b of [prevBook, nextBook]) b.setAttribute('aria-label', labelOf(b)); // 上一本 / 下一本不设 title：悬停提示是书详情框（见下）
  }
  function syncBooks() {
    const o = others(),
      scoped = !!ctx.filtering();
    for (const b of [prevBook, nextBook]) {
      b.disabled = !o;
      b.classList.toggle('scoped', scoped);
      b.removeAttribute('title');
      b.setAttribute('aria-label', labelOf(b) + (scoped ? ' · ' + t('cbScoped') : ''));
    }
  }
  // 上一本 / 下一本的悬停 / 键盘聚焦提示：书详情框（ctx.bookPeek，shelf/bookpeek.ts；reader/ 不引用 shelf/，经 ctx，第一次需要时才接上）。
  // 书是此刻点它会切到的那本（session.ts 的 neighbor，没有可切的书时不弹）；书架筛选生效时框里写「仅在书架筛选结果内切换」；框排在整块总控栏的上方（over），不盖住文件行。
  let peeking = false;
  function wirePeek() {
    if (peeking || !ctx.bookPeek) return;
    peeking = true;
    ctx.bookPeek.attach(bar, (target: EventTarget | null) => {
      const el = target instanceof Element ? target.closest('.cb-book') : null;
      if (!el || !bar.contains(el)) return null;
      const book = neighbor(el === prevBook ? -1 : 1);
      return book ? { el, book, note: ctx.filtering() ? t('cbScoped') : '', over: bar } : null;
    });
  }
  function syncScroll() {
    toStart.disabled = atStart();
    toEnd.disabled = atEnd();
  }
  function syncTransport() {
    const tr = T(),
      off = disabledControls({ mode: tr.mode });
    syncAutoplay();
    pressed(single, tr.single);
    // 自动滚动：运行中是暂停图标（再按停止）。
    setIcon(play, tr.running ? 'pause' : 'autoscroll');
    play.label = tr.running ? 'cbAutoScrollStop' : 'cbAutoScroll';
    setLabel(play, t(play.label));
    pressed(play, tr.running);
    scrollDial.button.disabled = off.has('scrollRate');
    // 滚动模式、循环：图标与提示随当前状态（轮换按钮自己重画）。
    for (const x of cycles) x.sync();
    loop.dataset.loop = tr.loop;
    for (const d of dials) d.sync();
    pressed(pinB, pinned);
    bar.dataset.mode = tr.mode;
  }
  function syncAll() {
    texts();
    syncBooks();
    syncTransport();
    syncScroll();
  }

  // ---- 窄窗口：不换行、高度不变，一行放不下时按 core/control.ts 的规则把次要按钮收进「⋯」。
  const fit = () => !bar.hidden && place(rowPlan(row.clientWidth));

  // ---- 弹出与收起（底缘停留弹出，离开收起；T 与工具栏一起开关；Esc 收起）
  let open = false,
    auto = false; // 由底缘弹出（或指针进过栏）：指针离开后自动收起；按 T 打开的不随指针移动收起
  const leaving = leaveWatch({
    leave: LEAVE,
    inside: (e) =>
      (e.target instanceof Node && bar.contains(e.target)) ||
      nearBottom(e) ||
      (e.target instanceof Element && !!e.target.closest('.mv-subs-pop')), // 字幕菜单（媒体面板里点开的，在 body 上）算在栏里
    idle: () => !bar.matches(':hover') && !bar.querySelector(':focus-visible'),
    close: () => show(false),
  });
  const { stay } = leaving;
  function show(on: boolean, edge = false) {
    stay();
    if (!on && docked()) return; // 固定时常显
    if (on) auto = edge && !docked();
    ctx.fade(bar, on);
    document.body.classList.toggle('controlbar-open', on && !docked()); // 固定时页码提示让到总控栏上方，不隐藏（style.css）
    if (on) {
      wirePeek();
      syncAll();
      fit();
    } else hidePops();
    if (on !== open) {
      open = on;
      ctx.emit('controlbar', on);
    }
  }
  // 指针在浮出的侧栏（缩略图栏、书架书签栏）上时不算：否则总控栏盖住侧栏底部的格子（同工具栏的 overSide）。
  const nearBottom = (e: PointerEvent): boolean => {
    if (!atEdge('bottom', e)) return false;
    const r = main.getBoundingClientRect();
    return (
      e.clientX >= r.left &&
      e.clientX <= r.right &&
      !(e.target instanceof Element && e.target.closest('#panel, #shelfmarks'))
    );
  };
  ctx.view.onScroll(() => showing() && syncScroll());
  new ResizeObserver(() => showing() && fit()).observe(row); // 窗口缩放、侧栏停靠时阅读区宽度变化
  // 按钮不留焦点，F / Enter / 空格继续作用于正文；速率小面板里的滑杆、键盘操作的小面板除外。
  bar.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('.dial-pop') || (e.detail === 0 && target?.closest('.hover-pop'))) return;
    main.focus();
  });
  ctx.on('select', () => {
    dock();
    if (!ctx.current) show(false);
    else setTimeout(() => (showing() ? syncAll() : syncTransport()));
  });
  ctx.on('books', () => showing() && syncBooks());
  ctx.on('synced', (book) => book === ctx.current && syncTransport());
  // 开关与模式的状态随时更新（不显示时也保持最新，开销很小）。
  ctx.on('transport', syncTransport);
  ctx.on('media', (key) => key === 'full' && dock()); // 视频全屏时不停靠
  ctx.on('lang', () => showing() && (syncAll(), fit()));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && showing() && !docked()) show(false);
  });
  edgeReveal(ctx, {
    side: 'bottom',
    dwell: DWELL,
    allow: () => !!ctx.current && !showing() && !openDialog() && ctx.get('edgeBottom'),
    near: nearBottom,
    open: () => show(true, true),
  });
  document.addEventListener('pointermove', (e) => {
    if (!showing() || e.pointerType !== 'mouse' || docked()) return;
    if (e.target instanceof Node && bar.contains(e.target)) auto = true;
    if (auto) leaving.watch(e);
  });
  // ---- 固定：停靠在阅读区底部常显（仍是两行），阅读区让出它的高度（--cbpin = BAR_H）。
  const PIN = 'cbPin';
  ctx.prefs.add(PIN, false);
  pinned = ctx.get(PIN) === true;
  let isDocked = false;
  const docked = () => isDocked;
  function dock() {
    const want = pinned && !!ctx.current && !document.body.classList.contains('mv-fullvideo');
    if (want === isDocked) return;
    isDocked = want;
    bar.classList.toggle('docked', want);
    if (want) {
      show(true);
      document.documentElement.style.setProperty('--cbpin', BAR_H + 'px'); // 总控栏固定两行、高度恒为 BAR_H
    } else {
      document.documentElement.style.removeProperty('--cbpin');
      show(false);
    }
  }
  function pin(on: boolean) {
    on = !!on;
    if (on === pinned) return;
    pinned = on;
    ctx.put(PIN, on);
    pressed(pinB, pinned);
    ctx.emit('controlbar', showing(), 'pin');
    dock();
  }
  // 书首 / 书尾只滚动（已在首尾时变灰），切书交给两端的上一本 / 下一本；Home / End 在首尾再按一次切书的键盘行为不变（keys.ts）。
  ctx.actions.toStart = () => {
    if (!atStart()) goStart();
  };
  ctx.actions.toEnd = () => {
    if (!atEnd()) goEnd();
  };
  texts();
  toggle(ctx, { id: 'edgeBottom', group: 'edge', label: 'tbEdgeBottom' });
  // show(是否显示)：按 T 时与工具栏一起开关（keys.ts；固定时不收起）；fileRow：文件行的容器（#filebar，始终占位）；showing()：总控栏是否显示；
  // pinned()：是否开着「固定」；pin(开关)：固定 / 取消（派发 'controlbar'（是否显示, 'pin')）。
  ctx.controlBar = { show: (on) => show(!!on), fileRow, showing, pinned: () => pinned, pin };
}
