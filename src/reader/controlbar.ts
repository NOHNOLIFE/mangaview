// 底部总控栏：底缘呼出/固定停靠、窄窗逐级折叠到「⋯」与按钮状态同步。
import type { Ctx } from '../types/ctx.ts';
import type { LoopMode, PlayMode } from '../types/prefs.ts';
import type { ControlButtonId, RowPlan } from '../core/control.ts';
import type { DialHandle } from './controlbar-dial.ts';
import { extend } from '../core/lang.ts';
import { toggle } from '../panels/settings.ts';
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
import { make, icon, setIcon, setLabel, openDialog, say } from '../ui/dom.ts';
import { DWELL, LEAVE } from './toolbar.ts';
import { edgeReveal, leaveWatch, atEdge } from './edge.ts';
import { toStart as goStart, toEnd as goEnd, atStart, atEnd } from './nav.ts';
import { morePop } from '../ui/hoverpop.ts';
import { cycle } from '../ui/cycle.ts';
import { dial } from './controlbar-dial.ts';
import { BAR_H } from './limits.ts';
import { neighbor } from './session.ts';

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

  const bar = make('div');
  bar.id = 'controlbar';
  bar.setAttribute('role', 'toolbar');
  bar.hidden = true;
  const fileRow = make('div');
  fileRow.id = 'filebar';
  const row = make('div', 'cb-row');
  bar.append(fileRow, row);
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
  const labelOf = (b: ControlButton): string => (typeof b.label === 'function' ? b.label() : b.label ? t(b.label) : '');
  const pressed = (b: HTMLElement, on: boolean): void => b.setAttribute('aria-pressed', String(!!on));
  const dials: DialHandle[] = [];
  const moreB = btn('more', 'more', 'more', null, 'cb-more'),
    morePopEl = make('div', 'cb-pop cb-more-pop'),
    moreH = morePop(moreB, morePopEl);
  moreB.hidden = true;
  let pinned = false;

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
  const play = btn('play', 'autoscroll', 'cbAutoScroll', () => T().toggle(), 'cb-round run'),
    single = btn('single', 'single-file', 'cbSingle', () => T().setSingle(!T().single), 'cb-toggle');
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

  const pinB = btn('pin', 'pin-bar', 'cbPin', () => pin(!pinned), 'cb-pin');
  dials.push(scrollDial);

  document.body.append(bar);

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
    gLeft = make('div', 'cb-tools cb-far'),
    gMidL = make('div', 'cb-tools cb-near'),
    gMidR = make('div', 'cb-tools cb-near'),
    gEdge = make('div', 'cb-tools cb-edge');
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

  const showing = () => ctx.showing(bar);
  const others = () => !!ctx.current && ctx.readingList().some((b) => b !== ctx.current);
  function texts() {
    bar.setAttribute('aria-label', t('controlBar'));
    for (const b of Object.values(btns)) if (b.label && !b.classList.contains('cb-book')) setLabel(b, labelOf(b));
    for (const b of [prevBook, nextBook]) b.setAttribute('aria-label', labelOf(b)); // 悬停由 bookPeek 负责，不设原生 title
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
  // reader/ 不直接引用 shelf/，通过 ctx.bookPeek 懒挂书详情框。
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
    setIcon(play, tr.running ? 'pause' : 'autoscroll');
    play.label = tr.running ? 'cbAutoScrollStop' : 'cbAutoScroll';
    setLabel(play, t(play.label));
    pressed(play, tr.running);
    scrollDial.button.disabled = off.has('scrollRate');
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

  const fit = () => !bar.hidden && place(rowPlan(row.clientWidth));

  let open = false,
    auto = false; // auto 区分底缘/指针唤出（移开自动收起）与按 T 显式打开
  const leaving = leaveWatch({
    leave: LEAVE,
    inside: (e) =>
      (e.target instanceof Node && bar.contains(e.target)) ||
      nearBottom(e) ||
      (e.target instanceof Element && !!e.target.closest('.mv-subs-pop')), // 字幕菜单挂在 body 上，操作它时保持栏开启
    idle: () => !bar.matches(':hover') && !bar.querySelector(':focus-visible'),
    close: () => show(false),
  });
  const { stay } = leaving;
  function show(on: boolean, edge = false) {
    stay();
    if (!on && docked()) return;
    if (on) auto = edge && !docked();
    ctx.fade(bar, on);
    document.body.classList.toggle('controlbar-open', on && !docked()); // 固定时页码浮标让到上方，不隐藏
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
  // 指针在浮出的侧栏上时不触发底缘呼出，避免总控栏盖住侧栏底部格子。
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
  new ResizeObserver(() => showing() && fit()).observe(row);
  // 点击按钮后焦点归还正文使 F / Enter / 空格生效，dial 滑杆与键盘打开的小面板除外。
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
  ctx.on('transport', syncTransport);
  ctx.on('media', (key) => key === 'full' && dock()); // 视频全屏时取消底部停靠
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
      document.documentElement.style.setProperty('--cbpin', BAR_H + 'px');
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
  // 书首 / 书尾按钮仅滚动不切书，键盘 Home / End 在首尾再按仍切书。
  ctx.actions.toStart = () => {
    if (!atStart()) goStart();
  };
  ctx.actions.toEnd = () => {
    if (!atEnd()) goEnd();
  };
  texts();
  toggle(ctx, { id: 'edgeBottom', group: 'edge', label: 'tbEdgeBottom' });
  ctx.controlBar = { show: (on) => show(!!on), fileRow, showing, pinned: () => pinned, pin };
}
