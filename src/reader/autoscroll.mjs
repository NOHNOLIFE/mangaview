// 匀速滚动的推进（Glide）：总控的自动滚动（reader/engine.mjs）与 W / S 的逐个媒体推进（keys.mjs）共用，每帧位移由调用方按 core/engine.mjs 算出。
// - 滚动的对象是有 top（读写）与 max 的滚动接口：正文为 ctx.view（书坐标，超长的书窗口化，见 reader/view.mjs），换窗不改变 top。
// - 按帧间实际时间推进（core/engine.mjs travel），位置以小数累计、直接写入 top。浏览器把 scrollTop 取整到像素
//   （实测 Chrome 在设备像素比 1 / 1.25 / 1.5 / 2 下都取整到 CSS 像素），所以不能每帧 scrollTop += 小数（会一直被取整掉，低速下不动）；
//   小数位置自己保存，读回的值只用来判断别人有没有动过。按设备像素步进的做法实测每帧位移分布相同，没有更稳，故取直接写小数位置。
// - 别人动过滚动位置（用户滚动、翻屏、拖动、正文重排的锚定、窗口缩放）：下一帧从新的位置接着推进，不跳回去。
// - 滑动（slideTo / slideStep，运动规律在 core/engine.mjs 的 slides / slideStep：先加速、再匀减速停在目标上，速度连续）：W / S 与自动滚动落到媒体居中处、翻屏（slider）不瞬移，滑过去；
//   中途换目标速度不断开；滑动中别人动过位置即放弃（由调用方按新位置接着走）。系统设了减少动态效果、距离太远时直接到位。
import { slides, slideStep, slideDone } from '../core/engine.mjs';

const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)');
export class Glide {
  constructor(el) {
    this.el = el;
    this.pos = 0;
    this.seen = null; // 上次写入后读回的 top
    this.sl = null; // 正在进行的滑动 {to, v（像素 / 毫秒）, t（上一帧的时间）}
  }
  // 当前位置：上次写入之后没有别人动过时是累计的小数位置；否则是 el 现在的位置（moved 为真）。
  here() {
    const top = this.el.top;
    if (this.seen != null && Math.abs(top - this.seen) <= 0.5) return { y: this.pos, moved: false };
    const moved = this.seen != null;
    this.pos = top;
    this.seen = top;
    return { y: top, moved };
  }
  // 滚到 y（夹在可滚动范围内），记下读回的值。
  set(y) {
    const el = this.el;
    this.pos = Math.min(Math.max(0, el.max), Math.max(0, y));
    el.top = this.pos;
    this.seen = el.top;
  }
  // 忘掉上次写入（重新开始时调用），进行中的滑动一并放弃。
  reset() {
    this.seen = null;
    this.sl = null;
  }
  // 开始滑到 y（viewH：视窗高度，now：这一帧的时间）：返回 true，之后每帧调用 slideStep；不需要滑（见上）时直接到位并返回 false。
  // far 为 false 时距离再远也滑过去（翻屏）。进行中的滑动换成这一次：从当前位置、带着当前的速度滑向新的目标；
  // v0：没有在滑时的初速（像素 / 毫秒，从匀速滚动转入滑动时传入，默认静止起步）。
  slideTo(y, viewH, now, far = true, v0 = 0) {
    const was = this.sl,
      h = this.here(),
      to = Math.min(Math.max(0, this.el.max), Math.max(0, y));
    if (calm?.matches || !slides(Math.abs(to - h.y), viewH, far)) {
      this.sl = null;
      this.set(to);
      return false;
    }
    this.sl = was && !h.moved ? { to, v: was.v, t: was.t } : { to, v: v0, t: now };
    return true;
  }
  // 滑动的这一帧：'going' 还在滑、'done' 到位、'moved' 别人动过位置（已放弃）；没有在滑为 null。
  slideStep(now) {
    const s = this.sl;
    if (!s) return null;
    if (this.here().moved) {
      this.sl = null;
      return 'moved';
    }
    const r = slideStep(this.pos, s.v, s.to, now - s.t);
    s.t = now;
    s.v = r.v;
    // 到了滚动范围的尽头（写不进去）也算到位。
    if (!slideDone(r.y, r.v, s.to)) {
      this.set(r.y);
      if (Math.abs(this.pos - r.y) < 0.5) return 'going';
    }
    this.set(s.to);
    this.sl = null;
    return 'done';
  }
}
// 一次性的滑动（翻屏用）：go(y, viewH) 从当前位置滑到 y，自己逐帧推进，到位或被别人挪动即结束；滑动中再调用即接着滑向新的目标。
// target：正在滑向的位置（没有在滑为 null），连续翻屏按它累计；stop() 停下。
export function slider(el) {
  const g = new Glide(el);
  let frame = 0,
    to = null;
  const tick = (now) => {
    if (g.slideStep(now) === 'going') frame = requestAnimationFrame(tick);
    else {
      frame = 0;
      to = null;
    }
  };
  return {
    get target() {
      return to;
    },
    go(y, viewH) {
      cancelAnimationFrame(frame);
      frame = 0;
      to = null;
      if (!g.sl) g.reset(); // 还在滑：带着当前的速度接着滑向新的目标
      if (!g.slideTo(y, viewH, performance.now(), false)) return;
      to = g.sl.to;
      frame = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      to = null;
      g.reset();
    },
  };
}
