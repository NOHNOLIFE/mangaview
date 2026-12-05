// 标题行 + 播放行共用组件（文件栏与播放器面板共用的 markKit / trackBar）。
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

const LOOK = {
  bookmark: { icon: 'bookmark', label: 'bmAdd' },
  section: { icon: 'bm-section', label: 'rangeMark' },
  origin: { icon: 'book-origin', label: 'originShowAny' },
} as const;
const MARKS = ['bookmark', 'section'] as const;

// 暂时不能用时不用原生 disabled，改用 aria-disabled + data-why，保留悬停与点击提示。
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
      if (b.dataset.why) return say(b.dataset.why);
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
  // 不登记 data-label，换语言时由 originStates 填入带原书名的提示。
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
  const setKey = (b: HTMLElement, key: string): void => {
    if (b.dataset.label != null) b.dataset.label = key;
    setLabel(b, t(key));
  };
  let tg: TrackFile | null = null;
  const player = (): MediaPlayer | null => tg?.player ?? null;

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

  function merged(p: MediaPlayer | null): Timeline | null {
    if (!p || M()?.track?.() !== p) return null;
    const tl = M()?.merge?.timelineOf?.(p);
    return tl?.spans?.length && has(tl, p.book, p.page) ? tl : null;
  }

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
