// 标题行 + 播放行：文件栏（reader/filebar.ts）与播放器功能栏（media/deckview.ts）共用的同一个组件。
// - 标题行（.tb-head）：文件名在行的正中（只显示最末一段、不带扩展名，过长省略中间、放不下时向左让出，完整路径在提示里；
//   视频、音频的文件名是定位按钮（ui/names.ts locateName：点击 / Enter 把正文定位到它，即 ctx.media.follow.locate，媒体功能面板的头部是同一个按钮），
//   图片是可选中的文字 fileName），右端是按钮区（.tb-tools，靠右排列、有几个排几个）：
//   一律以「添加书签」「标记范围」开头（作用于这里显示的文件，沿用 ctx.player.add 的登记：点击调用登记的 click(播放器)，
//   登记带 state 时按它的 disabled / icon / label；图标取登记的 icon），之后是宿主经 setTools 放入的按钮
//   （文件栏的图片行：设置为封面；播放器：「固定」的三段按钮），「在原书中显示」排在标记一组的末尾（文件栏的图片行在设置为封面之后，
//   播放器在「标记范围」之后、「固定」之前：setTools 的 {origin: 'mark'}）。
//   两个按钮在没有文件、文件打不开时禁用；因条件暂时不能用的不用原生 disabled（它吞掉悬停与点击），而是 aria-disabled + 变暗，
//   悬停提示写原因与办法、点击弹出同一句提示（say）、不执行：文件不在当前书里（书签模块只给当前书添加，tbOtherBook）。
// - 播放行（.tb-line）：播放 / 暂停（宿主的 press）、进度条（seekbar.ts makeBar：书签标记、悬停预览 peek.ts）、
//   时间（seekbar.ts makeTime：「轴上的位置 / 轴总长」，悬停换成快退 / 快进，提示在宿主给的浮层里）。
//   没有播放器、或文件不是视频 / 音频时带 .tb-void（文件栏据此只隐藏、不让位）；播放中带 .playing。
// - 进度条的时间轴（core/timeline.ts）：显示的是当前曲目、且 ctx.media.merge?.timelineOf?.(播放器) 返回含它的 {spans} 时用这条
//   （合并进度条，media/merge.ts），否则是播放器自己的（整个文件，页带时间范围时是那一段）。'media' 事件的 'merge' 到来时
//   宿主调用 refresh 重新取。定位：目标在这个文件里照旧定位，在别的文件里交给 ctx.media.merge.seek(span, t)（拖动中只移动滑块、松开才切）；
//   书签标记画出轴上所有文件的，点击别的文件上的标记同样经 merge.seek。播放越过 span 边界由播放一侧负责，这里只跟着显示。
// - 两处的差异作为参数传入：按钮的样子（button 工厂）、各元素另带的类名（names）、
//   宿主的显示时机（live() 为假时进度条与时间不响应）、提示浮层（hud）。状态只在宿主调用 refresh / states / progress 时更新。
// - 「添加书签」「标记范围」两个按钮与虚拟书的页上才出现的「在原书中显示」按钮的建立与状态是 markKit（trackBar 与总控栏的媒体功能面板 media/mediapanel.ts 共用，规则只写这一处）：
//   有前置标记（ctx.range.front()，在这本书里）时「标记范围」的图标左半边亮起，悬停 / 聚焦弹出「跳到前置标记」「取消标记」（marks/rangepop.ts）；
//   「在原书中显示」（ctx.marks.showOrigin，marks/origin.ts）只在虚拟书的页上出现，原书不可用时 aria-disabled 并说明原因。
// trackBar(ctx, {names, button, target, live?, press, playable?, hud?, after?}) →
//   {head, name, tools, line, play, seek, time, buttons: {bookmark, section, origin}, setTools(按钮数组, {origin?: 'mark'}), refresh() → 文件或类型是否变了,
//    states(), progress() → 时间轴是否变了, marks(书?), lang(), file()}。
//   names：{head, name, tools, line, play, time} 各元素另带的类名；button(id, 图标, 文案 key, 动作) → 按钮元素；
//   target() → {book, page, kind, player} 或 null（显示的文件）；press(文件)；playable(文件)：播放键可用与否（默认要有播放器）；点文件名是定位（ui/names.ts）；
//   after()：按钮点击之后（宿主重画）。
import { isAv } from '../core/model.ts';
import { setIcon, setLabel, say } from '../ui/dom.ts';
import { fileName, locateName } from '../ui/names.ts';
import { length, sig, has } from '../core/timeline.ts';
import type { Timeline } from '../core/timeline.ts';
import { extend } from '../core/lang.ts';
import { lit, rangePop } from '../marks/rangepop.ts';
import type { Book, Page, PageKind } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaPlayer, PlayerControl, PlayerControlState, SeekBarParts, TimeBox } from './types.ts';

extend({
  tbOtherBook: [
    'This file is not in the open book: bookmarks are added to the open book. Open its book first.',
    '这个文件不在当前打开的书里：书签只能添加到当前书，请先打开它所在的书',
    'このファイルは開いている本にありません：しおりは開いている本にだけ追加できます。先にその本を開いてください',
    '이 파일은 열려 있는 책에 없습니다. 책갈피는 열린 책에만 추가됩니다. 먼저 그 책을 여세요',
  ],
});

export interface TrackFile {
  book: Book;
  page: Page;
  kind: PageKind;
  player: MediaPlayer | null;
}
export type TrackButtonFactory = (id: string, icon: string, label: string, action: () => void) => HTMLButtonElement;
export interface MarkKitOptions {
  button: TrackButtonFactory;
  file(): TrackFile | null;
  after?: (() => void) | null;
}
export interface MarkKitButtons {
  bookmark: HTMLButtonElement;
  section: HTMLButtonElement;
  origin: HTMLButtonElement;
}
export interface MarkKitHandle {
  buttons: MarkKitButtons;
  states(): void;
  originStates(tg: TrackFile | null): void;
}
export interface TrackBarNames {
  head: string;
  name: string;
  tools: string;
  line: string;
  play: string;
  time: string;
}
export interface TrackBarOptions {
  names: TrackBarNames;
  button: TrackButtonFactory;
  target(): TrackFile | null | undefined;
  live?(): boolean;
  press(file: TrackFile): void;
  playable?(file: TrackFile | null): boolean;
  hud?: MediaHud;
  after?: (() => void) | null;
}
export interface TrackBarHandle {
  head: HTMLDivElement;
  name: HTMLDivElement;
  tools: HTMLDivElement;
  line: HTMLDivElement;
  play: HTMLButtonElement;
  seek: SeekBarParts;
  time: TimeBox;
  buttons: MarkKitButtons;
  setTools(nodes: Element[], opts?: { origin?: 'end' | 'mark' }): void;
  refresh(): boolean;
  states(): void;
  progress(): boolean;
  marks(book?: Book | null): void;
  lang(): void;
  file(): TrackFile | null;
}

// 两个书签按钮的默认图标与文案（登记里有图标时用登记的）。
const LOOK = {
  bookmark: { icon: 'bookmark', label: 'bmAdd' },
  section: { icon: 'bm-section', label: 'rangeMark' },
  origin: { icon: 'book-origin', label: 'originShowAny' },
} as const;
const MARKS = ['bookmark', 'section'] as const;

// 标记按钮（添加书签、标记范围，加上虚拟书的页上的「在原书中显示」）：button(id, 图标, 文案 key, 动作) 建按钮，file() 为作用的文件 {book, page, kind, player} 或 null，
// after() 在点击之后调用。按钮带 .tb-mark（在原书中显示是 .tb-origin）与 data-slot（id）；states() 按文件重画图标、提示与可用状态。
// 暂时不能用的不用原生 disabled（它吞掉悬停与点击）：aria-disabled + 原因（data-why），点击只弹出这句原因：文件不在当前书里（tbOtherBook）；
// 在原书中显示：原书不可用（originGone）。
export function markKit(ctx: Ctx, { button, file, after = null }: MarkKitOptions): MarkKitHandle {
  const { t } = ctx;
  const P = () => ctx.player;
  const setKey = (b: HTMLElement, key: string): void => {
    if (b.dataset.label != null) b.dataset.label = key;
    setLabel(b, t(key));
  };
  const control = (id: string): PlayerControl | undefined =>
    P()
      ?.controls()
      .find((c) => c.id === id);
  const makeMark = (id: (typeof MARKS)[number]): HTMLButtonElement => {
    const b = button(id, LOOK[id].icon, LOOK[id].label, () => {
      if (b.dataset.why) return say(b.dataset.why); // 暂时不能用：只说明原因
      control(id)?.click?.(file()?.player ?? undefined, P().api, b);
      after?.();
    });
    b.classList.add('tb-mark');
    b.dataset.slot = id;
    return b;
  };
  const bookmark = makeMark('bookmark'),
    section = makeMark('section');
  function states(): void {
    const tg = file(),
      p = tg?.player ?? null,
      failed = p?.state === 'failed';
    lit(ctx, buttons.section);
    originStates(tg);
    for (const id of MARKS) {
      const b = buttons[id],
        c = control(id),
        s: PlayerControlState = (p && c?.state?.(p, P().api, b)) || {};
      const off = !tg || failed || !c;
      // 暂时不能用的原因（空串为可用）：不在当前书里。
      const why = !off && tg.book && ctx.current && tg.book !== ctx.current ? t('tbOtherBook') : '';
      b.disabled = off || !!s.disabled;
      if (why) {
        b.dataset.why = why;
        b.setAttribute('aria-disabled', 'true');
      } else {
        delete b.dataset.why;
        b.removeAttribute('aria-disabled');
      }
      setIcon(b, s.icon ?? c?.icon ?? LOOK[id].icon);
      setKey(b, s.label ?? LOOK[id].label);
      if (why) {
        if (b.title !== why) b.title = why;
        if (b.getAttribute('aria-label') !== why) b.setAttribute('aria-label', why);
      }
    }
  }
  rangePop(ctx, section);
  // 在原书中显示：不是 .tb-mark（只有虚拟书的页上才出现，hidden）；提示带原书的书名（不登记 data-label，换语言时由 states 重写）。
  const origin = button('origin', LOOK.origin.icon, LOOK.origin.label, () => {
    if (origin.dataset.why) return say(origin.dataset.why);
    const f = file();
    if (f) ctx.marks.showOrigin(f.book, f.page, f.player ?? undefined);
    after?.();
  });
  delete origin.dataset.label;
  origin.classList.add('tb-origin');
  origin.dataset.slot = 'origin';
  origin.hidden = true;
  const buttons: MarkKitButtons = { bookmark, section, origin };
  function originStates(tg: TrackFile | null): void {
    const look: { shown: boolean; why: string; label: string } = tg
      ? ctx.marks.originLook(tg.book, tg.page)
      : { shown: false, why: '', label: t(LOOK.origin.label) };
    origin.hidden = !look.shown;
    if (look.why) {
      origin.dataset.why = look.why;
      origin.setAttribute('aria-disabled', 'true');
    } else {
      delete origin.dataset.why;
      origin.removeAttribute('aria-disabled');
    }
    setLabel(origin, look.label);
  }
  return { buttons, states, originStates };
}

export function trackBar(
  ctx: Ctx,
  {
    names,
    button,
    target,
    live = () => true,
    press,
    playable = (f) => !!f?.player,
    hud,
    after = null,
  }: TrackBarOptions,
): TrackBarHandle {
  const { t, make } = ctx;
  const P = () => ctx.player,
    M = () => ctx.media;
  // 按文案 key 换提示（带 data-label 的按钮同时记下 key，换语言时重画）。
  const setKey = (b: HTMLElement, key: string): void => {
    if (b.dataset.label != null) b.dataset.label = key;
    setLabel(b, t(key));
  };
  let tg: TrackFile | null = null; // 显示的文件 {book, page, kind, player}
  const player = (): MediaPlayer | null => tg?.player ?? null;

  // ---- DOM
  const head = make('div', 'tb-head ' + names.head),
    name = make('div', 'tb-name ' + names.name),
    tools = make('div', 'tb-tools ' + names.tools),
    line = make('div', 'tb-line ' + names.line);
  head.append(name, tools);
  const play = button('play', 'play', 'mvPlay', () => {
    if (live() && tg && playable(tg)) press(tg);
  });
  play.classList.add('tb-play', names.play);
  const seek = P().seekBar(() => (live() ? player() : null));
  seek.line = (p) => merged(p);
  seek.jump = (span, s) => M()?.merge?.seek?.(span, s);
  const time = P().timeBox(() => (live() ? player() : null), 'tb-time ' + names.time, hud);
  line.append(play, seek.bar, time.box);
  const kit = markKit(ctx, { button, file: () => tg, after });
  const buttons = kit.buttons;
  // 按钮区：两个书签按钮、宿主放入的按钮，「在原书中显示」只在它出现（虚拟书的页上）时才在区里（排法见文件开头），变了才重排。
  let extra: Element[] = [],
    originAt: 'end' | 'mark' = 'end';
  function layoutTools(): void {
    const o = buttons.origin,
      nodes: Element[] = [buttons.bookmark, buttons.section];
    if (o.hidden) nodes.push(...extra);
    else nodes.push(...(originAt === 'mark' ? [o, ...extra] : [...extra, o]));
    if (nodes.length !== tools.children.length || nodes.some((n, i) => n !== tools.children[i]))
      tools.replaceChildren(...nodes);
  }
  function setTools(nodes: Element[], { origin = 'end' }: { origin?: 'end' | 'mark' } = {}): void {
    extra = nodes;
    originAt = origin;
    layoutTools();
  }
  setTools([]);

  // ---- 时间轴：合并进度条（只对当前曲目），否则 null（进度条用播放器自己的）。
  function merged(p: MediaPlayer | null): Timeline | null {
    if (!p || M()?.track?.() !== p) return null;
    const tl = M()?.merge?.timelineOf?.(p);
    return tl?.spans?.length && has(tl, p.book, p.page) ? tl : null;
  }

  // ---- 状态
  let shownPage: Page | null = null,
    shownKind: PageKind | undefined = undefined,
    drawn: { p: MediaPlayer | null; tl: Timeline | null; key: string } = { p: null, tl: null, key: '' };
  function refresh(): boolean {
    tg = target() ?? null;
    let changed = false;
    if (tg?.page !== shownPage) {
      changed = true;
      shownPage = tg?.page ?? null;
      if (tg && shownPage) {
        const f = tg;
        name.replaceChildren(isAv(f.kind) ? locateName(f, M()?.follow) : fileName(f.page));
      } else name.replaceChildren();
    }
    if (tg?.kind !== shownKind) {
      changed = true;
      shownKind = tg?.kind;
    }
    states();
    progress();
    return changed;
  }
  function states(): void {
    const p = player(),
      failed = p?.state === 'failed',
      on = !!p && p.state === 'ready' && !p.el.paused;
    setIcon(play, on ? 'pause' : 'play');
    setKey(play, on ? 'mvPause' : 'mvPlay');
    play.disabled = !playable(tg) || failed;
    time.sync(p);
    line.classList.toggle('playing', on);
    line.classList.toggle('tb-void', !p || !isAv(tg?.kind));
    kit.states();
    layoutTools();
  }
  // 进度与时间；时间轴变了（读到时长、时间范围变化、合并段变化）时按轴长重设时间的宽度、重画书签标记。返回时间轴是否变了。
  function progress(): boolean {
    const p = player(),
      text = P().paintBar(seek, p);
    time.text.textContent = p ? text : '';
    const tl = p ? (seek.axis ?? null) : null;
    if (drawn.p === p && drawn.tl === tl) return false;
    const key = tl ? sig(tl) : '';
    if (drawn.p === p && drawn.key === key) {
      drawn.tl = tl;
      return false;
    }
    drawn = { p, tl, key };
    time.size(tl ? length(tl) : null);
    marks();
    return true;
  }
  // 书签标记：book 给出时只在轴上有这本书的文件时重画（书签增删）。
  function marks(book: Book | null = null): void {
    const p = player();
    if (book && tg?.book !== book && !seek.axis?.spans?.some((s) => s.book === book)) return;
    P().drawMarks!(seek.bar, p, merged(p), (s, f) => {
      if (!p) return;
      if (!f || (f.page === p.page && f.book === p.book)) return P().api.seek(p, s);
      const span = seek.axis?.spans?.find((x) => x.page === f.page && x.book === f.book && s >= x.a && s <= x.b);
      if (span) M()?.merge?.seek?.(span, s);
    });
  }
  function lang(): void {
    seek.bar.setAttribute('aria-label', t('mvSeek'));
    time.labels();
    states();
  }
  return {
    head,
    name,
    tools,
    line,
    play,
    seek,
    time,
    buttons,
    setTools,
    refresh,
    states,
    progress,
    marks,
    lang,
    file: () => tg,
  };
}
