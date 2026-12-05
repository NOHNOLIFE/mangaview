// 正文运动器（ctx.motion）：统一管理单书内滑动、匀速推进、打断判定与重排锚定校正。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';
import type { MotionApi, MotionCancelReason, MotionToOptions, PagePos } from './types.ts';
import { glidePlan, slideStep, slideDone, approach, MAX_DT } from '../core/engine.ts';
import { at, point } from '../core/model.ts';
import { stop as stopFling } from '../ui/dragscroll.ts';

interface Slide {
  goal: PagePos;
  end: boolean;
  y: number;
  focus: number | null;
  owner: string;
  done: (() => void) | null;
  cancel: ((why: MotionCancelReason) => void) | null;
}

const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)');
export function motion(ctx: Ctx): MotionApi {
  const { main } = ctx,
    view = ctx.view;
  let pos = 0, // 浏览器将 scrollTop 取整到像素，此处保存小数位置；读回仅用于检测外部改动
    seen: number | null = null,
    v = 0,
    t = 0,
    book: Book | null = null,
    writer: string | null = null,
    moves = 0,
    slide: Slide | null = null,
    frame = 0;
  const stirred = new Map<string, number>(); // 发起方 → 上次挪动时刻（用户滚动与外部直接定位记作 'user'）
  const H = (): number => main.clientHeight;
  const clampTop = (y: number): number => Math.min(Math.max(0, view.max), Math.max(0, y));
  // 与 correctedTop 吻合的重排校正只平移小数位置，不视作打断。
  function sync(): void {
    const top = view.top;
    if (view.book !== book) {
      book = view.book;
      seen = null;
      if (slide) quit('book');
    }
    if (seen == null) {
      pos = top;
      seen = top;
      v = 0;
      return;
    }
    if (Math.abs(top - seen) <= 0.5) return;
    if (Math.abs(top - view.correctedTop) < 0.5) {
      pos += top - seen;
      seen = top;
      return;
    }
    pos = seen = top;
    v = 0;
    moves++;
    writer = null;
    if (slide) quit('user');
  }
  function put(y: number, owner: string): void {
    if (owner !== writer) {
      if (writer != null) moves++;
      writer = owner;
    }
    pos = clampTop(y);
    view.top = pos;
    seen = view.top;
    stirred.set(owner, performance.now());
  }
  // 按页内位置重算以跟随重排，书尾目标始终锁在 view.max。
  const yOf = (s: { goal: PagePos; end: boolean }): number =>
    s.end ? view.max : clampTop(point(view.panes[0].starts, s.goal) - H() / 2);
  function quit(why: MotionCancelReason | null = null): void {
    const s = slide;
    if (!s) return;
    slide = null;
    cancelAnimationFrame(frame);
    frame = 0;
    view.goal = null;
    view.follow();
    if (why) {
      if (s.focus != null) ctx.media.land(-1);
      s.cancel?.(why);
    } else {
      if (s.focus != null) ctx.media.land(s.focus);
      s.done?.();
    }
  }
  function tick(now: number): void {
    frame = 0;
    if (!slide) return;
    sync();
    if (!slide) return;
    const to = (slide.y = yOf(slide)),
      r = slideStep(pos, v, to, Math.min(MAX_DT, now - t));
    t = now;
    v = r.v;
    if (!slideDone(r.y, r.v, to)) {
      put(r.y, slide.owner);
      // 到了滚动范围的尽头（写不进去）也算到位
      if (Math.abs(pos - r.y) < 0.5) {
        frame = requestAnimationFrame(tick);
        return;
      }
    }
    put(to, slide.owner);
    v = 0;
    quit();
  }
  const M: MotionApi = {
    get goal() {
      return slide ? slide.y : null;
    },
    get owner() {
      return slide?.owner ?? null;
    },
    get sliding() {
      return !!slide;
    },
    here() {
      sync();
      return { y: pos, moves };
    },
    calm(owner, now = performance.now()) {
      let last = -Infinity;
      for (const [who, at] of stirred) if (who !== owner && at > last) last = at;
      return now - last;
    },
    cruise(y, now = performance.now(), owner = 'cruise') {
      sync();
      if (slide) quit('taken');
      const dt = now - t;
      v = dt > 0 && dt <= MAX_DT ? (clampTop(y) - pos) / dt : 0;
      t = now;
      put(y, owner);
    },
    to(
      target,
      {
        focus = null,
        far = true,
        instant = false,
        owner = 'to',
        done = null,
        cancel = null,
        now = performance.now(),
      }: MotionToOptions = {},
    ) {
      const starts = view.panes[0].starts;
      if (!view.book?.pages.length || starts.length !== view.book.pages.length + 1) return null;
      const fresh = view.book !== book; // 刚切了书（'select' 事件还没到）：跨书不做动画
      sync();
      const h = H();
      let baseGoal: { goal: PagePos; end: boolean };
      if (typeof target === 'number') {
        const y = clampTop(target);
        baseGoal = { goal: at(starts, y + h / 2), end: y >= view.max - 0.5 && view.max > 0 };
      } else baseGoal = { goal: view.onRow(target), end: false }; // 被折叠的页：落在它的折叠行上
      const s: Slide = { ...baseGoal, y: yOf(baseGoal), focus, owner, done, cancel };
      const was = slide;
      if (was) {
        slide = null; // 被接管：落焦由新的运动重新设
        cancelAnimationFrame(frame);
        frame = 0;
        if (was.focus != null && focus == null) ctx.media.land(-1);
        was.cancel?.('taken');
      }
      stopFling();
      if (Math.abs(now - t) > MAX_DT) v = 0; // 停下来有一会儿了：从静止起步
      const plan = glidePlan(Math.abs(s.y - pos), h, far);
      slide = s;
      view.goal = s.y;
      view.follow();
      if (focus != null) ctx.media.land(focus, s.y);
      if (instant || fresh || plan === 'jump' || view.single || calm?.matches || document.hidden) {
        put(s.y, owner);
        v = 0;
        t = now;
        if (document.hidden) view.paint(); // 没有动画帧：立即排版，播放器照常挂上
        quit();
        return s.y;
      }
      if (plan === 'hop') {
        const a = approach(s.y, Math.sign(s.y - pos), h);
        if (Math.sign(v) !== Math.sign(a.v) || Math.abs(v) < Math.abs(a.v)) v = a.v;
        put(a.y, owner);
        t = now;
      } else if (v === 0) t = now;
      // 正在运动（匀速推进或滑动）：同一帧里先按经过的时间走一步
      if (v !== 0 && now > t) tick(now);
      else frame = requestAnimationFrame(tick);
      return s.y;
    },
    stop(owner) {
      if (slide && (owner === undefined || slide.owner === owner)) quit('stop');
    },
  };
  // 窗口转入后台：没有动画帧，进行中的滑动直接到位。
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || !slide) return;
    put((slide.y = yOf(slide)), slide.owner);
    v = 0;
    view.paint();
    quit();
  });
  // 过滤自身回声与重排校正后记录用户滚动时刻；读 view.previousTop 避免重复触发布局读取。
  main.addEventListener(
    'scroll',
    () => {
      const top = view.previousTop;
      if (seen == null || top == null || Math.abs(top - seen) <= 0.5 || Math.abs(top - view.correctedTop) < 0.5) return;
      stirred.set('user', performance.now());
    },
    { passive: true },
  );
  ctx.on('select', () => sync()); // 记下当前书（切书后的第一次跳转不做动画）、停下切书前的滑动
  return M;
}
