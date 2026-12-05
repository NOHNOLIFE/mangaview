// 播放器面板视图：挂载到任意容器并联动 queue / stage / trackbar，面板内快捷键由 deckkeys 拦截。
import { extend } from '../core/lang.ts';
import { SCOPES, toggleType } from '../core/playlist.ts';
import { pinResize, pinMode, pinParts, PINS, STAGE_MIN } from '../core/deck.ts';
import { cycle as makeCycle } from '../ui/cycle.ts';
import { peeker } from '../ui/peeker.ts';
import { setIcon, setLabel, keepFocus, pickCheck } from '../ui/dom.ts';
import { morePop } from '../ui/hoverpop.ts';
import { volumeDial as makeVolumeDial, dial } from '../reader/controlbar-dial.ts';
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
  MediaPlayer,
  PlayerControlState,
  QueueBookArrange,
  QueueFileArrange,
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
interface DeckViewInternal {
  media(key: MediaEventKey): void;
  queue(key: QueueEventKey): void;
  states(): void;
  range(): void;
  marks(book: Book): void;
  lang(): void;
}

const SORT_BOOKS: readonly (readonly [QueueBookArrange, string])[] = [
    ['nameAsc', 'bsNameAsc'],
    ['nameDesc', 'bsNameDesc'],
    ['timeAsc', 'bsFolderOld'],
    ['timeDesc', 'bsFolderNew'],
    ['shelf', 'deckShelfOrder'],
  ],
  SORT_FILES: readonly (readonly [QueueFileArrange, string])[] = [
    ['nameAsc', 'nameAsc'],
    ['nameDesc', 'nameDesc'],
    ['timeAsc', 'timeAsc'],
    ['timeDesc', 'timeDesc'],
    ['pages', 'deckPageOrder'],
  ];
export const SCOPE_ICON: Record<PlayScope, string> = { file: 'loop-file', list: 'loop-book', books: 'loop-books' };
export const SCOPE_LABEL: Record<PlayScope, string> = {
  file: 'cbLoopFile',
  list: 'deckLoopList',
  books: 'cbLoopBooks',
};
const PIN_ICON: Record<DeckPin, string> = { bar: 'pin-bar', all: 'pin-all', none: 'pin-none' },
  PIN_LABEL: Record<DeckPin, string> = { bar: 'deckPinBar', all: 'deckPinAll', none: 'deckPinNone' };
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
  d.sync();
  return d;
}
const PIN = 'deckPin',
  RESIZED = 300;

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
  ctx.on('select', () => each((v) => v.states()));
  ctx.on('synced', (book, keys) => keys.includes('bookmarks') && each((v) => v.marks(book)));
  ctx.on('lang', () => each((v) => v.lang()));
  ctx.on('transport', () => each((v) => v.states()));

  return function mount(box: HTMLElement, { keys = box, resize = false }: DeckMountOptions = {}): DeckViewHandle {
    const ready = Promise.resolve();
    const tp = (): MediaPlayer | null => M().track() ?? null;

    // 鼠标点击不夺焦点，避免之后按空格播放/暂停误触该按钮。
    function btn(id: string, name: string, label: string, action: () => void, cls = ''): HTMLButtonElement {
      const b: HTMLButtonElement = keepFocus(ctx.iconButton(name, t(label), action, cls));
      b.dataset.id = id;
      b.dataset.label = label;
      return b;
    }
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
    const hud = M().hud(stage);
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
    const pinCycle = makeCycle({
      id: 'pin',
      states: PINS.map((m) => ({ value: m, icon: PIN_ICON[m] })),
      get: () => mode,
      set: (m) => pin(m),
      label: (m) => t(PIN_LABEL[m]),
      cls: 'icon-btn deck-hb deck-pin',
    });
    const pinBtn = pinCycle.button;
    keepFocus(pinBtn);
    const vol = makeVolumeDial(ctx, { cls: 'deck-vol', hud });
    keepFocus(vol.button);
    const exitBtn = btn('exit', 'exit', 'deckExit', () => ctx.deck.exit(), 'deck-hb');
    bar.setTools([pinBtn, exitBtn], { origin: 'mark' });
    const scopeCycle = makeCycle({
      id: 'scope',
      states: SCOPES.map((s) => ({ value: s, icon: SCOPE_ICON[s] })),
      get: () => Q().scope,
      set: (s) => Q().setScope(s),
      label: (s) => t(SCOPE_LABEL[s]),
      cls: 'icon-btn',
    });
    keepFocus(scopeCycle.button);
    const rate = rateDial(ctx, { id: 'rate', cls: 'cb-rate deck-rate' });
    const subs = btn('subs', 'subtitles', 'mvSubs', () => {
      const p = tp();
      if (p) subsControl()?.click?.(p, ctx.player.api, subs);
      states();
    });
    // 字幕菜单按 [data-control="subs"] 判断是否点击同一按钮；文案随状态动态更新，不走统一 data-label。
    subs.dataset.control = 'subs';
    delete subs.dataset.label;
    const subsControl = () => ctx.player.controls().find((x) => x.id === 'subs');
    const B = {
      prev: btn('prev', 'skip-back', 'cbMediaPrev', () => Q().prev()),
      next: btn('next', 'skip-forward', 'cbMediaNext', () => Q().next()),
      scope: scopeCycle.button,
      filter: btn('filter', 'filter', 'deckFilter', () => {}),
      books: btn('sortBooks', 'sort-books', 'deckSortBooks', () => {}),
      files: btn('sortFiles', 'sort-files', 'deckSortFiles', () => {}),
      fav: btn('fav', 'star', 'deckFav', () => {}),
    };
    const mg = mergeButton(ctx, { root });
    toolsMid.append(B.prev, B.next, B.scope, mg.button, rate.button, subs, vol.button);
    listTools.append(B.filter, B.books, B.files, B.fav);
    tools.append(toolsMid, bar.tools);
    const pop = make('div', 'deck-pop'),
      filterBtn = {
        audio: btn('audio', 'music', 'deckAudio', () => Q().setTypes(toggleType(Q().types, 'audio')), 'keep-pop'),
        video: btn('video', 'film', 'deckVideo', () => Q().setTypes(toggleType(Q().types, 'video')), 'keep-pop'),
        marked: btn('marked', 'bookmark', 'deckMarked', () => Q().setMarked(!Q().marked), 'keep-pop'),
      };
    pop.append(...Object.values(filterBtn).map(pickCheck));
    function sortPop<K extends string>(
      list: readonly (readonly [K, string])[],
      run: (kind: K) => unknown,
    ): HTMLDivElement {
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

    const dockPinned = (): boolean => pinParts(mode).dock;
    const endInSide = (): boolean => mode === 'none';
    const volOpen = (): boolean => vol.pop.matches(':popover-open') || rate.pop.matches(':popover-open');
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
    // 切换位置前先收起弹出层，使其按新位置重新定位。
    function placeEnd(): void {
      const host = endInSide() ? L.foot : head;
      root.classList.toggle('end-in-side', endInSide());
      if (listTools.parentNode === host) return;
      filterPop.hide();
      for (const p of sortPops) p.hide();
      fav.close();
      host.append(listTools);
    }
    const paintPin = (): void => pinCycle.sync();
    function layout(m: DeckPin): void {
      const p = pinParts(m);
      root.classList.toggle('pinned', p.dock);
      root.classList.toggle('list-pinned', p.list);
      placeEnd();
      // 改为浮出时指针往往就在功能栏上，先保持浮出，移开后再淡出。
      dockPeek.want(!p.dock, 0);
      L.pin();
    }
    let resizing: { mode: DeckPin; done(apply?: boolean): void } | null = null;
    function pin(next: DeckPin): void {
      const from = mode;
      mode = next;
      ctx.put(PIN, next);
      paintPin();
      resizing?.done(false);
      if (!resize) return layout(next);
      // 应用窗口下同步 resizeBy 并等待 resize 事件再切换布局，使窗口缩放与重排落在同一帧（超时兜底）。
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
        ctx.host.windows.frame.resizeBy(r.dw, r.dh);
      } catch {
        done();
      }
    }
    root.classList.toggle('pinned', pinParts(mode).dock);
    root.classList.toggle('list-pinned', pinParts(mode).list);
    placeEnd();
    paintPin();
    // 缓存面板与功能栏几何尺寸，指针移动时不触发布局读取。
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
      // 指针在已浮出的列表上时功能栏不浮出，避免与列表底部操作区争抢指针。
      if (!dockPinned()) dockPeek.want(e.clientX >= b.left && e.clientX <= b.right && band && !L.over(e));
      L.hover(e, band, b);
    });
    root.addEventListener('pointerleave', () => {
      dockPeek.want(false);
      L.hide();
    });
    // 供样式将浮出时的字幕让到功能栏上方。
    const dockSize = new ResizeObserver(() => {
      unmeasure();
      root.style.setProperty('--dock-h', dock.offsetHeight + 'px');
    });
    dockSize.observe(dock);

    let artPage: Page | null = null,
      idleLang = '';
    function paintStage(): void {
      const tr = Q().track();
      stage.dataset.kind = tr?.kind ?? '';
      if (tr?.kind === 'audio') {
        if (artPage !== tr.page) {
          artPage = tr.page;
          art.replaceChildren(audioArt(ctx, make('span', 'deck-art'), tr.book, tr.page));
        }
      } else if (artPage) {
        artPage = null;
        art.replaceChildren();
      }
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
      const n = L.info();
      B.books.disabled = n.books < 2;
      B.files.disabled = n.n < 2;
    }
    function subsState(): void {
      const p = tp(),
        ctl = subsControl(),
        st: PlayerControlState = p && ctl?.state ? (ctl.state(p, ctx.player.api, subs) ?? {}) : { disabled: true };
      if (!p) subs.removeAttribute('aria-haspopup');
      subs.disabled = !!st.disabled || p?.state === 'failed';
      press(subs, !st.disabled && st.pressed);
      setLabel(subs, t(st.label ?? 'mvSubs'));
    }
    function progress(): void {
      if (bar.progress()) paintStage();
    }
    function refresh(list = true): void {
      paintStage();
      bar.refresh();
      states();
      if (list) L.paint();
    }

    const unsurface = M().surface(stage, {
      player: () => tp(),
      seek: (e) => !(e.target instanceof Element && e.target.closest('button')),
      play: (t) => !t.closest('button'),
      press: () => Q().toggle(),
      hud: () => hud,
      tap: true,
    });
    // Ctrl+滚轮留给浏览器缩放，弹出层内照常滚动。
    stage.addEventListener(
      'wheel',
      (e) => {
        if (!e.deltaY || e.ctrlKey || (e.target instanceof Element && e.target.closest('[popover],dialog'))) return;
        e.preventDefault();
        vol.nudge(e.deltaY < 0 ? 1 : -1);
      },
      { passive: false },
    );
    root.addEventListener('contextmenu', (e) => {
      if (!(e.target instanceof Element && e.target.closest('input,textarea,[contenteditable="true"]')))
        e.preventDefault();
    });

    const deckkeys = deckKeys(ctx, { keys, player: tp, hud, list: L });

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
      // 仅响应面板用得上的事件键，忽略阅读焦点/全屏等阅读区专属键。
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
      range() {
        bar.marks();
        bar.states();
      },
      marks(book) {
        bar.marks(book);
        bar.states();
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
