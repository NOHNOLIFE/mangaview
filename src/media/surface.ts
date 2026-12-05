// 媒体画面统一手势交互：单击播放/暂停或打开字幕，左键横拖快进/快退，右键横拖切字幕。
import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaPlayer, MediaState, MediaSurfaceOptions } from './types.ts';
import { extend } from '../core/lang.ts';
import { clock } from '../core/model.ts';
import { offset } from '../core/scrub.ts';
import { length, has, toAxis, stepBy, atEdge } from '../core/timeline.ts';
import { cueDir, cueStep } from '../core/subtitles.ts';
import { sideways, tap } from '../ui/dragscroll.ts';

extend({
  mvCuePrev: ['Previous subtitle', '上一条字幕', '前の字幕', '이전 자막'],
  mvCueNext: ['Next subtitle', '下一条字幕', '次の字幕', '다음 자막'],
  mvCueNoPrev: ['No previous subtitle', '没有上一条字幕', '前の字幕はありません', '이전 자막 없음'],
  mvCueNoNext: ['No next subtitle', '没有下一条字幕', '次の字幕はありません', '다음 자막 없음'],
  mvCueMissPrev: [
    "No subtitles: can't go to the previous subtitle",
    '缺少字幕，无法跳到上一条字幕',
    '字幕がないため前の字幕へ移動できません',
    '자막이 없어 이전 자막으로 이동할 수 없음',
  ],
  mvCueMissNext: [
    "No subtitles: can't go to the next subtitle",
    '缺少字幕，无法跳到下一条字幕',
    '字幕がないため次の字幕へ移動できません',
    '자막이 없어 다음 자막으로 이동할 수 없음',
  ],
});

interface ResolvedSurfaceOptions {
  player(el: Element): MediaPlayer | null;
  seek(e: PointerEvent, p: MediaPlayer): boolean;
  play(el: Element, p: MediaPlayer): boolean;
  width(p: MediaPlayer): Element;
  scroll(p: MediaPlayer): boolean;
  hud(p: MediaPlayer): MediaHud;
  press(p: MediaPlayer): void;
  tap?: boolean;
}
interface SidewaysSession {
  el: Element;
  fixed: boolean;
  move(dx: number, dy?: number): void;
  end(): void;
  cancel(): void;
}

export function install(ctx: Ctx, S: MediaState): void {
  const { api } = S,
    { t } = ctx;
  const areas = new Map<Element, ResolvedSurfaceOptions>();
  const elOf = (t: EventTarget | null | undefined): Element | null =>
    t instanceof Element ? t : t instanceof Node ? t.parentElement : null;
  const areaOf = (t: Element | null): Element | null => {
    for (let el: Element | null = t; el; el = el.parentElement) if (areas.has(el)) return el;
    return null;
  };
  function surface(root: Element, o: MediaSurfaceOptions): () => void {
    const opts: ResolvedSurfaceOptions = {
      seek: () => true,
      play: () => true,
      width: () => root,
      scroll: () => false,
      hud: () => S.hud,
      press: (p) => S.press(p, 'page'),
      ...o,
    };
    areas.set(root, opts);
    const untap = o.tap ? tap(root as HTMLElement, (_e: MouseEvent, down: PointerEvent) => click(down.target)) : null;
    return () => {
      if (areas.get(root) === opts) areas.delete(root);
      untap?.();
    };
  }
  const cueAt = (el: Element, p: MediaPlayer): Element | null =>
    p === S.track && ctx.media.subs.cues(p) ? (el.closest('.mv-cue') ?? null) : null;
  function click(target: EventTarget | null): boolean {
    const el = elOf(target),
      root = areaOf(el);
    if (!el || !root) return false;
    const o = areas.get(root)!,
      p = o.player(el);
    if (!p) return false;
    if (p.state === 'failed') return true;
    const cue = cueAt(el, p);
    if (cue && ctx.media.subs.open(p, cue)) return true;
    if (o.play(el, p)) o.press(p);
    return true;
  }
  function session(p: MediaPlayer, el: Element, hud: MediaHud, fixed: boolean): SidewaysSession {
    const tl = S.axisOf(p),
      L = length(tl),
      u0 = toAxis(tl, p.book, p.page, api.time(p)) ?? 0,
      width = el.getBoundingClientRect().width;
    let off: number | null = null,
      to = u0,
      shown = '';
    return {
      el,
      fixed,
      move(dx) {
        off = offset(dx, width, L, off);
        to = off ? stepBy(u0, off, L) : u0;
        const icon = off < 0 ? 'rewind' : 'fast-forward',
          text = clock(off > 0 && atEdge(to, 1, L) ? L : to);
        if (icon + text === shown) return; // 按整秒变化去重，同秒内不重画 HUD
        shown = icon + text;
        hud.show(icon, text, null, 0);
      },
      end() {
        hud.hide(700);
        if (!off || to === u0) return;
        const now = S.track,
          cur = now && has(tl, now.book, now.page) ? now : S.all().includes(p) ? p : null;
        if (cur) S.axisGo(tl, to, cur);
      },
      cancel() {
        if (shown) hud.hide(0);
      },
    };
  }
  function cueSession(p: MediaPlayer, el: Element, hud: MediaHud, fixed: boolean): SidewaysSession {
    let dir = 0;
    const cuesOf = () => ctx.media.subs.cues(p) ?? null;
    const goal = (): number | null => {
      const cues = cuesOf(),
        i = cues ? cueStep(cues, api.time(p), dir) : -1;
      return cues && i >= 0 ? cues[i].start : null;
    };
    return {
      el,
      fixed,
      move(dx) {
        const d = cueDir(dx, dir);
        if (d === dir) return;
        dir = d;
        const to = goal(),
          text = !cuesOf()
            ? t(d < 0 ? 'mvCueMissPrev' : 'mvCueMissNext')
            : to == null
              ? t(d < 0 ? 'mvCueNoPrev' : 'mvCueNoNext')
              : t(d < 0 ? 'mvCuePrev' : 'mvCueNext') + ' → ' + clock(to);
        hud.show(d < 0 ? 'rewind' : 'fast-forward', text, null, 0);
      },
      end() {
        hud.hide(700);
        const to = dir ? goal() : null;
        if (to != null && S.all().includes(p)) S.seek(p, to);
      },
      cancel() {
        if (dir) hud.hide(0);
      },
    };
  }
  sideways({
    grab(e: PointerEvent): SidewaysSession | null {
      const t = elOf(e.target),
        root = areaOf(t);
      if (!t || !root) return null;
      const o = areas.get(root)!,
        p = o.player(t);
      if (!p || p.state === 'failed' || !o.seek(e, p)) return null;
      const el = o.width(p),
        fixed = !o.scroll(p),
        idle: SidewaysSession = { el, fixed, move() {}, end() {}, cancel() {} };
      // 右键在非当前曲目上仍拦截横向手势（返回 idle），防止触发右键菜单。
      if (e.button === 2) return p === S.track ? cueSession(p, el, o.hud(p), fixed) : idle;
      if (p !== S.track || !api.duration(p)) return idle;
      return session(p, el, o.hud(p), fixed);
    },
  });

  const inside = (r: DOMRect, e: PointerEvent): boolean =>
    e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  surface(ctx.main, {
    player: (t) => S.playerOf(t.closest('.page.media')),
    seek: (e, p) =>
      !elOf(e.target)?.closest('[data-nodrag]') && (p.kind !== 'audio' || inside(p.subs!.getBoundingClientRect(), e)),
    play: (t) => !t.closest('.mv-shell'),
    width: (p) => p.node,
    scroll: (p) => S.full !== p,
  });
  ctx.media.surface = surface;
  ctx.media.tap = click;
}
