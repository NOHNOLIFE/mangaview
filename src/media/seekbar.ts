// 进度条与时间显示（音频卡片、文件栏、文件详情框、播放器面板、悬停预览共用的组件）：makeBar（按时间轴画、可点击 / 拖动 / 方向键定位，带悬停预览 peek.ts）、
// paintBar / paintLine（画进度、返回时间文字）、makeTime（时间：悬停 / 聚焦时原位换成快退 / 快进）。对外是 ctx.player.seekBar / timeBox / paintBar / paintLine（media.ts）。
// 进度条上的书签标记在 marks.ts（ctx.player.drawMarks）。
import { extend } from '../core/lang.ts';
import { clock } from '../core/model.ts';
import { EMPTY, ownLine, length, toAxis, fromAxis, within } from '../core/timeline.ts';
import type { AxisPoint, Timeline } from '../core/timeline.ts';
import { setLabel } from '../ui/dom.ts';
import { peek } from './peek.ts';
import type { Book, Page, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaPlayer, PlayerCommandApi, SeekBarParts, TimeBox } from './types.ts';

extend({
  mvSeek: ['Playback position', '播放进度', '再生位置', '재생 위치'],
  mvBack: ['Rewind', '快退', '巻き戻し', '되감기'],
  mvFwd: ['Fast-forward', '快进', '早送り', '빨리 감기'],
});

export interface SeekbarShared {
  api: PlayerCommandApi;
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
  // 进度条（音频卡片、文件栏、文件详情框、播放器面板共用）：可点击、拖动、方向键定位；get() 为它当前作用的播放器（没有时为 null，不响应）。
  // 上面有一层 .mv-marks（书签标记，marks.ts），进度由 paintBar 画；可交互的进度条接上悬停预览（peek.ts）。
  // 进度条按时间轴画（core/timeline.ts）：默认是这个播放器自己的（lineOf：整个文件；页带时间范围 a / b 时只是这一段，
  // 点击与拖动只落在范围内，时间显示为「范围内已播 / 范围总长」）；宿主可以给 parts.line(播放器) 换成别的时间轴（trackbar.ts：合并进度条），
  // 目标落在别的文件上时交给 parts.jump(span, t)（没有时为 ctx.media.merge.seek）：拖动中只移动滑块，松开才切过去。
  // 返回 parts {bar, fill, knob, line, jump, hold, axis}；hold 为拖动中滑块所在的轴上位置（null 为跟随播放），axis 为上次画的时间轴。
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
      away: AxisPoint | null = null; // 拖到别的文件上：松开时切过去的 {span, t}
    // 定位到轴上的位置 u：在这个播放器的文件里照旧定位；在别的文件里拖动中只移动滑块，commit 时切过去。
    function aim(p: MediaPlayer, u: Seconds, commit: boolean): void {
      const tl = lineFor(parts, p),
        // 合并进度条：拖到最右端停在这一段之内（正好落在末尾会跳到下一段，core/timeline.ts within）。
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
  // 播放器自己的时间轴（见 makeBar）：按时长与页上的时间范围记在播放器上，没变就是同一个对象。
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
  // 画进度：parts 为 makeBar 的结果（播放器自己的就是 p），p 为作用的播放器（null 为空），at 为指定的时间（拖动、定位时）。
  // 位置与时间都是时间轴上的（见 makeBar）。
  function paintBar(parts: SeekBarParts, p: MediaPlayer | null, at?: Seconds): string {
    return paintLine(parts, p ? lineFor(parts, p) : EMPTY, p?.book, p?.page, p ? (at ?? api.time(p)) : 0);
  }
  // 按时间轴 tl 画进度：位置是 page 这个文件里的时间 t（page 为空画在开头）；文件详情框这类没有播放器的地方直接用它。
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
    parts.axis = tl; // 画的是哪条时间轴（宿主据此重画标记、按轴长设时间的宽度）
    parts.fill.style.transform = 'scaleX(' + f + ')';
    parts.knob.style.left = f * 100 + '%';
    parts.bar.setAttribute('aria-valuemax', String(Math.round(total || 0)));
    parts.bar.setAttribute('aria-valuenow', String(Math.round(now)));
    parts.bar.setAttribute('aria-valuetext', text);
    return text;
  }
  // 时间显示的宽度（ch）：按总时长的位数预留，播放中数字变化不推动其他控件。
  const timeWidth = (d: Seconds | null | undefined): number => (clock(d || 0) + ' / ' + clock(d || 0)).length;
  // 时间（音频卡片、文件栏共用）：当前 / 总时长；悬停或键盘聚焦时原位换成「快退」「快进」两个按钮（宽度不变，shell.css .mv-tbox）：
  // 点按一次 2 秒，长按与长按 A / D 的递增步长一致（同一份逻辑 S.hold，keys.ts），显示同样的提示浮层；键盘按一次 2 秒。
  // get() 为它作用的播放器（没有时为 null，不响应）；hud 为提示显示在哪个浮层（hud.ts，省略为阅读界面的；播放器面板传入自己的）。返回 {box, text（时间文字）, sync(播放器)（按钮可用与否）,
  // size(时长)（按位数设宽度，变了返回 true）, labels()（换语言）}。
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
      // 指针的点按已在按下 / 松开时处理；键盘（Enter / 空格）每按一次 2 秒。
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
