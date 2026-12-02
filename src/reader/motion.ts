// 正文的运动器（ctx.motion，nav.ts 安装）：单书内的一切跳转与推进都经它写正文的位置（书坐标的 ctx.view.top），同一时间只有一个运动。
// - 滑动 to(位置, {focus, far, instant, owner, done, cancel, now})：位置是页内位置 {i, f}（该点到视窗中线；被折叠的页落在它的折叠行中央，
//   view.onRow）或书坐标的视窗顶部（数字）。返回目标的视窗顶部（书坐标），
//   没有打开的书为 null。曲线在 core/engine.ts（glidePlan / slideStep / approach）：近处整段滑过去；远处（超过 SLIDE_FAR 屏，far 为 false 时不限，翻屏）
//   不滚过中间的内容（途经的页都要读盘），先直接定位到目标前半屏（按运动方向）再减速滑入。
//   focus（页序号）：先落焦（ctx.media.land(i, 目标)）再运动，到位 land(i)，被用户打断 land(-1)。done() 到位时、cancel(原因) 没有到位时调用
//   （'user' 用户滚动、'taken' 被新的运动接管、'book' 切书、'stop' 被 stop 停下）。
// - 进行中再次调用（或匀速推进转入滑动）：带着当前速度改向新目标，不重新起步；同一帧里先按经过的时间走一步，没有停顿的一帧。
// - 匀速推进 cruise(y, now, owner)：自动滚动与 W / S 的逐帧位置（reader/autoscroll.ts），记下速度供转入滑动时接上；进行中的滑动被它接管。
// - 正文重排的校正（view.ts layout 把位置校正到 correctedTop：图片解码、媒体读到尺寸后）不算打断：位置随之平移，目标按页内位置重算；
//   只有别处写位置（用户的滚轮、拖动、滚动条，其他模块的直接定位）才算打断。here(now) → {y, moves}：moves 是打断计数（用户的滚动，
//   以及别的 owner 的写入），推进方比较前后两次的值判断"被别人挪过"。
// - 停稳了多久 calm(owner, now) → 毫秒：除 owner 自己的运动之外，位置已经这么久没动过（用户的滚动、别处的直接定位记作 'user'，
//   其余按各自的 owner 记）；用户滚动的时刻在正文的 scroll 事件里记下（不读布局、不改这里的状态）。
// - 缩略图栏在起跳时直接定位到目标处（view.goal），运动期间不逐帧跟随，到位后再跟随。
// - 直接到位（不做动画）：instant（跨书之后的定位）、系统设了减少动态效果、窗口在后台（没有动画帧；随后立即重画，播放器照常挂上）、
//   单文件模式（沿用翻页）、不到 1 像素；跨书（刚切了书，'select' 事件还没到：调用方切书后同一任务里定位，如书签的跨书跳转）。
// - stop(owner)：停下进行中的滑动（给出 owner 时只停它自己的）；goal：正在滑向的视窗顶部（没有为 null），owner：它的发起方。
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
  let pos = 0, // 小数位置（浏览器把 scrollTop 取整到像素，自己保存；读回的值只用来判断别人有没有动过）
    seen: number | null = null, // 上次写入后读回的 top
    v = 0, // 速度（像素 / 毫秒）
    t = 0, // 上次写入的时刻
    book: Book | null = null,
    writer: string | null = null, // 上次写入的 owner
    moves = 0,
    slide: Slide | null = null, // {goal, end, y, focus, owner, done, cancel}
    frame = 0;
  const stirred = new Map<string, number>(); // 发起方 → 它上次挪动位置的时刻（用户的滚动与别处的直接定位记作 'user'）
  const H = (): number => main.clientHeight;
  const clampTop = (y: number): number => Math.min(Math.max(0, view.max), Math.max(0, y));
  // 读回位置：别处动过即算打断（重排的校正除外：平移小数位置）；换了书从头算。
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
  // 目标的视窗顶部：按页内位置重算（重排后跟着内容走），书尾的目标始终是书尾。
  const yOf = (s: { goal: PagePos; end: boolean }): number =>
    s.end ? view.max : clampTop(point(view.panes[0].starts, s.goal) - H() / 2);
  // 结束进行中的滑动：到位（done）或没有到位（原因）。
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
    // 当前位置与打断计数（见文件开头）。
    here() {
      sync();
      return { y: pos, moves };
    },
    // 除 owner 自己的运动之外，位置已经多久没动过（毫秒；从没动过为 Infinity）。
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
  // 用户的滚动记下时刻（calm 用）：既不是运动器自己写入的回声（与写入后读回的 seen 相同），也不是重排的校正（correctedTop）。
  // 位置取正文视图在同一个事件里先读好的 previousTop（view.ts 的监听先登记），这里不读布局、不改运动器的状态。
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
