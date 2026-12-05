import { extend } from '../core/lang.ts';
import { clock } from '../core/model.ts';
import { EMPTY, ownLine, length, toAxis, fromAxis, within } from '../core/timeline.ts';
import type { AxisPoint, Timeline } from '../core/timeline.ts';
import { setLabel } from '../ui/dom.ts';
import { peek } from './peek.ts';
import type { Book, Page, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaPlayer, PlayerApiCore, SeekBarParts, TimeBox } from './types.ts';

extend({
  mvSeek: ['Playback position', '播放进度', '再生位置', '재생 위치'],
  mvBack: ['Rewind', '快退', '巻き戻し', '되감기'],
  mvFwd: ['Fast-forward', '快进', '早送り', '빨리 감기'],
});

export interface SeekbarShared {
  api: PlayerApiCore;
  seek(p: MediaPlayer, t: Seconds): void;
  hud: MediaHud;
  button(name: string, label: string, action: (e: MouseEvent) => unknown, cls?: string): HTMLButtonElement;
  hold: {
    start(p: MediaPlayer, d: -1 | 1, hud?: MediaHud): boolean;
    stop(): void;
  };
  makeBar?: (get: () => MediaPlayer | null) => SeekBarParts;
  makeTime?: (get: () => MediaPlayer | null, cls: string, hud?: MediaHud) => TimeBox;
  paintBar?: (parts: SeekBarParts, p: MediaPlayer | null, at?: Seconds) => string;
  paintLine?: (
    parts: SeekBarParts,
    tl: Timeline,
    book: Book | null | undefined,
    page: Page | null | undefined,
    t: Seconds,
  ) => string;
}

export function install(ctx: Ctx, S: SeekbarShared): void {
  const { t, make } = ctx,
    { api } = S;
  function makeBar(get: () => MediaPlayer | null): SeekBarParts {
    const bar = make('div', 'mv-bar'),
      track = make('div', 'mv-track'),
      fill = make('i', 'mv-fill'),
      knob = make('i', 'mv-knob');
    bar.dataset.nodrag = '';
    bar.tabIndex = 0;
    bar.setAttribute('role', 'slider');
    bar.setAttribute('aria-label', t('mvSeek'));
    bar.setAttribute('aria-valuemin', '0');
    track.append(fill);
    bar.append(track, make('div', 'mv-marks'), knob);
    const parts: SeekBarParts = { bar, fill, knob, line: null, jump: null, hold: null };
    let scrub = false,
      away: AxisPoint | null = null;
    function aim(p: MediaPlayer, u: Seconds, commit: boolean): void {
      const tl = lineFor(parts, p),
        // 合并进度条拖到最右端时夹在当前段内，避免正好落在末尾跳到下一段。
        r = fromAxis(tl, parts.line?.(p) ? within(u, length(tl)) : u);
      if (!r) return;
      if (r.span.page === p.page && r.span.book === p.book) {
        away = null;
        parts.hold = null;
        S.seek(p, r.t);
        return;
      }
      away = r;
      if (!commit) {
        parts.hold = u;
        paintBar(parts, p);
        return;
      }
      away = null;
      parts.hold = null;
      (parts.jump ?? ctx.media.merge.seek)(r.span, r.t);
    }
    const to = (e: PointerEvent, commit = false): void => {
      const p = get(),
        r = bar.getBoundingClientRect(),
        L = p ? length(lineFor(parts, p)) : 0;
      if (!p || !L || !r.width) return;
      aim(p, Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * L, commit);
    };
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !get()) return;
      e.preventDefault();
      scrub = true;
      bar.setPointerCapture(e.pointerId);
      to(e);
    });
    bar.addEventListener('pointermove', (e) => {
      if (scrub) to(e);
    });
    bar.addEventListener('lostpointercapture', () => {
      scrub = false;
      const p = get(),
        r = away;
      away = null;
      parts.hold = null;
      if (p && r) (parts.jump ?? ctx.media.merge.seek)(r.span, r.t);
    });
    bar.addEventListener('keydown', (e) => {
      const p = get(),
        tl = p && lineFor(parts, p),
        L = tl ? length(tl) : 0;
      if (!p || !tl || !L) return;
      const now = toAxis(tl, p.book, p.page, api.time(p)) ?? 0;
      const k = e.key,
        next =
          k === 'ArrowLeft' || k === 'ArrowDown'
            ? now - 5
            : k === 'ArrowRight' || k === 'ArrowUp'
              ? now + 5
              : k === 'Home'
                ? 0
                : k === 'End'
                  ? L
                  : null;
      if (next == null) return;
      e.preventDefault();
      e.stopPropagation();
      aim(p, Math.min(L, Math.max(0, next)), true);
    });
    peek(ctx, bar, () => {
      const p = get();
      return p ? { tl: lineFor(parts, p), player: p } : null;
    });
    return parts;
  }
  function lineOf(p: MediaPlayer): Timeline {
    const d = api.duration(p),
      { a, b } = p.page,
      c = p._line;
    if (c && c.d === d && c.a === a && c.b === b) return c.tl;
    const tl = ownLine(p.book, p.page, d);
    p._line = { d, a, b, tl };
    return tl;
  }
  const lineFor = (parts: SeekBarParts, p: MediaPlayer): Timeline => parts.line?.(p) ?? lineOf(p);
  function paintBar(parts: SeekBarParts, p: MediaPlayer | null, at?: Seconds): string {
    return paintLine(parts, p ? lineFor(parts, p) : EMPTY, p?.book, p?.page, p ? (at ?? api.time(p)) : 0);
  }
  function paintLine(
    parts: SeekBarParts,
    tl: Timeline,
    book: Book | null | undefined,
    page: Page | null | undefined,
    t: Seconds,
  ): string {
    const total = length(tl),
      now = parts.hold ?? (page ? (toAxis(tl, book, page, t) ?? 0) : 0),
      f = total ? Math.min(1, Math.max(0, now / total)) : 0,
      text = clock(now) + ' / ' + (total ? clock(total) : '-:--');
    parts.axis = tl;
    parts.fill.style.transform = 'scaleX(' + f + ')';
    parts.knob.style.left = f * 100 + '%';
    parts.bar.setAttribute('aria-valuemax', String(Math.round(total || 0)));
    parts.bar.setAttribute('aria-valuenow', String(Math.round(now)));
    parts.bar.setAttribute('aria-valuetext', text);
    return text;
  }
  // 按总时长位数预留 ch 宽度，防止播放中数字跳动推动其他控件。
  const timeWidth = (d: Seconds | null | undefined): number => (clock(d || 0) + ' / ' + clock(d || 0)).length;
  function makeTime(get: () => MediaPlayer | null, cls: string, hud: MediaHud = S.hud): TimeBox {
    const box = make('span', 'mv-tbox ' + cls),
      text = make('span', 'mv-clock'),
      steps = make('span', 'mv-steps');
    function step(name: string, label: string, d: -1 | 1): HTMLButtonElement {
      const b = S.button(name, t(label), () => {}, 'mv-step');
      b.dataset.d = String(d);
      let held = false;
      const end = (): void => {
        if (!held) return;
        held = false;
        S.hold.stop();
      };
      b.addEventListener('pointerdown', (e) => {
        const p = get();
        if (e.button !== 0 || !p || b.disabled) return;
        b.setPointerCapture?.(e.pointerId);
        held = S.hold.start(p, d, hud);
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(type, end);
      // 指针点按已由 pointerdown/up 处理，click 仅响应键盘（detail === 0）。
      b.addEventListener('click', (e) => {
        const p = get();
        if (!e.detail && p && S.hold.start(p, d, hud)) S.hold.stop();
      });
      return b;
    }
    const back = step('rewind', 'mvBack', -1),
      fwd = step('fast-forward', 'mvFwd', 1);
    steps.append(back, fwd);
    box.append(text, steps);
    return {
      box,
      text,
      sync(p) {
        back.disabled = fwd.disabled = !p || p.state === 'failed';
      },
      size(d) {
        const w = String(timeWidth(d));
        if (box.dataset.w === w) return false;
        box.dataset.w = w;
        box.style.width = w + 'ch';
        return true;
      },
      labels() {
        setLabel(back, t('mvBack'));
        setLabel(fwd, t('mvFwd'));
      },
    };
  }
  Object.assign(S, { makeBar, makeTime, paintBar, paintLine });
}
