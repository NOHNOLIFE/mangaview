// 按键：全局快捷键的分派（功能模块的按键经 ctx.keys 接入），W / S 的逐个媒体推进，长按翻页键（交给 ctx.pageHold）。
// W / S、↑ / ↓（长条）：按视窗位置走、经过全部页（规则在 core/engine.mjs 的 walk / parked / chained）：中线在图片上匀速滚动
// （stepSpeed：650 px/s × 总控的滚动速率），进入视频、音频页即带着当前速度滑到它居中处（autoscroll.mjs slideTo，不瞬移）、落焦（ctx.media.land）并停住；
// 先落焦、再滑动；滑动中松开按键也滑完，滑动中再按则接着滑向下一个；按住时停留 DWELL 后接着走
// （紧挨的媒体直接跳过去，图片从居中处滚出去）；按下时已停在媒体上则不停留、直接接着走。位置用书坐标（ctx.view，超长的书窗口化）。
import { $, main, shelf, safe, showing } from '../ui/dom.mjs';
import { books } from '../core/books.mjs';
import { current, step, flush, view } from './session.mjs';
import { pinned, preview } from './panel.mjs';
import { actions } from './actions.mjs';
import { bar, showBar } from './toolbar.mjs';
import { screenStep, screenSpan, toStart, toEnd, turnTo, turnTarget, stopTurn } from './tap.mjs';
import { flip } from './single.mjs';
import { remove } from '../shelf/remove.mjs';
import { Glide } from './autoscroll.mjs';
import { travel, stepSpeed, stopsOf, walk, parked, chained, leaving, DWELL } from '../core/engine.mjs';
import { pageKind } from '../core/model.mjs';
import { stop as stopFling } from '../ui/dragscroll.mjs';
let ctx;
let hold = null,
  halt = null,
  finishing = null; // 已松开、还在滑完最后一次落焦的推进
let landed = null; // W / S 上次落到的 {book, i}：书首、书尾几个媒体夹在同一处时用来分辨停在哪一个
let glide = null, // W / S 共用的推进器（滑动跨越先后两次按键）
  going = null; // 正在滑向的媒体 {book, i, dir}
// hard：立即停下（换了按键）；否则正在滑向媒体的滑完、落焦后再停。
function stop(hard = false) {
  hold = null;
  if (hard) finishing?.(true);
  halt?.(hard);
  finishing = hard ? null : (halt ?? finishing);
  halt = null;
}
// 长按翻页键（A / D / ← / →）：按满 HOLD_LONG 算长按，松开时不翻屏，交给 ctx.pageHold（{start(d),stop()}，留给媒体快进 / 快退；未接入时长按无功能）。
const HOLD_LONG = 550;
let pageHold = null;
function cancelPage() {
  const p = pageHold;
  if (!p) return;
  clearTimeout(p.fire);
  if (p.done) ctx.pageHold?.stop?.();
  pageHold = null;
}
// 翻屏（A / D / ← / → 短按）：滑过去，不瞬移（tap.mjs turnTo）；翻过去之后有视频进入播放范围时，这一次直接落在该视频居中处（位置由 ctx.media.align 算出），
// 否则照常翻一屏；滑动中再按，从正在滑向的位置再翻一屏、接着滑过去（不再对齐）；单文件模式下是翻页（screenStep）。
function turn(d) {
  const to = ctx.single?.active || turnTarget() != null ? null : ctx.media?.align?.(d, screenSpan());
  if (to == null) return screenStep(d);
  turnTo(to);
}
function startHold(code, d) {
  if (hold === code) return;
  stop(true);
  hold = code;
  halt = stepper(d);
}
// 这一帧的几何（书坐标的中线）：中线范围 lo..hi 与全部视频、音频页的停靠点；版面还没排好时为 null。
function geometry() {
  const book = current,
    starts = view.panes[0].starts,
    H = main.clientHeight;
  if (!book || !H || starts.length !== book.pages.length + 1) return null;
  const lo = H / 2,
    hi = Math.max(lo, view.height - H / 2),
    pages = [];
  book.pages.forEach((p, i) => {
    if (pageKind(p) !== 'image') pages.push({ i, top: starts[i], bottom: starts[i + 1] });
  });
  return { book, H, lo, hi, stops: stopsOf(pages, lo, hi) };
}
// 按住 W / S（dir：1 向下、-1 向上）：逐帧推进，返回停止函数（hard：立即停；否则正在滑向媒体的滑完再停）。
// 落到媒体：先落焦（ctx.media.land(i, 目标位置)）再滑过去（glide.slideTo），到位后停留。滑动中再按（going 还在）：当作已经到了正在滑向的媒体——
// 紧挨的也是媒体就从当前位置接着滑向它；同方向、下一页是图片则滑到位后不停留、直接滚出去；反方向则放弃这次滑动往回滚。
function stepper(dir) {
  const g = (glide ??= new Glide(view));
  let prev = performance.now(),
    frame = 0,
    until = 0, // 停在媒体上停留到这个时刻
    on = null, // 停留中的媒体页序号
    shifted = false, // 停留中被别人挪过位置
    leave = null, // 正在离开的媒体页序号
    eager = false, // 滑动中按下的：到位后不停留
    ending = false; // 已松开按键：滑完这一次后停下
  const last = (geo) => (landed?.book === geo.book ? landed.i : null);
  const quit = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  // 滑到位：落焦在到位的位置上，开始停留。
  const arrive = (now) => {
    const { book, i } = going;
    going = null;
    landed = { book, i };
    if (book === current) ctx.media?.land?.(i);
    on = i;
    until = eager ? now : now + DWELL;
    eager = false;
    shifted = false;
    leave = null;
  };
  // 放弃正在进行的滑动（被别人挪过、往回走）：取消落焦，焦点回到视窗中线所在的页。
  const drop = () => {
    going = null;
    g.reset();
    ctx.media?.land?.(-1);
  };
  // 落到第 r.i 页的媒体：先落焦，再滑到它居中处（不需要滑时直接到位）。v0：正在匀速滚动时的速度（像素 / 毫秒），带着它转入滑动。
  const land = (geo, r, now = performance.now(), v0 = 0) => {
    stopFling();
    stopTurn();
    const y = r.to - geo.H / 2;
    going = { book: geo.book, i: r.i, dir };
    ctx.media?.land?.(r.i, y);
    if (!g.slideTo(y, geo.H, now, true, v0)) arrive(now);
  };
  // 停在第 i 页的媒体上接着走：紧挨的也是媒体就滑过去（再停留），否则从这里滚出去。
  const depart = (geo, i, now) => {
    const r = chained(geo.stops, i, undefined, dir);
    if (r) return land(geo, r, now);
    on = null;
    leave = i;
  };
  const tick = (now) => {
    frame = requestAnimationFrame(tick);
    const dt = now - prev;
    prev = now;
    if (going) {
      const st = g.slideStep(now);
      if (st === 'going') return;
      if (st === 'done') arrive(now);
      else drop(); // 滑动中被别人挪过：放弃，按新位置接着走
      if (ending) return quit();
      if (st === 'done') return;
    }
    const geo = geometry();
    if (!geo) return;
    const { y, moved } = g.here(),
      c = y + geo.H / 2;
    if (on != null) {
      if (moved) shifted = true;
      if (now < until) return;
      // 停留完：没被挪过就从停着的媒体接着走，被挪过（滚轮、拖动、正文重排）则按新位置判断
      const i = shifted ? parked(geo.stops, c, last(geo)) : on;
      on = null;
      if (i != null) return depart(geo, i, now);
    }
    if (leave != null && !leaving(geo.stops, leave, c)) leave = null;
    const r = walk({
      c,
      d: travel(stepSpeed(ctx.transport?.scrollRate), dt),
      dir,
      lo: geo.lo,
      hi: geo.hi,
      stops: geo.stops,
      leave,
    });
    if (r.type === 'land') land(geo, r, now, (dir * stepSpeed(ctx.transport?.scrollRate)) / 1000);
    else if (r.type === 'scroll') {
      stopTurn();
      g.set(r.to - geo.H / 2);
    }
  };
  const geo = geometry();
  if (geo && going?.book === geo.book) {
    // 滑动中再按：当作已经到了正在滑向的媒体。
    const r = chained(geo.stops, going.i, undefined, dir);
    if (r) land(geo, r);
    else if (going.dir === dir) eager = true;
    else {
      leave = going.i;
      drop();
    }
  } else {
    if (going) drop();
    // 按下时已停在媒体上：不停留，直接接着走。
    const i = geo ? parked(geo.stops, g.here().y + geo.H / 2, last(geo)) : null;
    if (i != null) depart(geo, i);
  }
  frame = requestAnimationFrame(tick);
  return (hard) => {
    if (hard || !going) quit();
    else ending = true;
  };
}
export function install(c) {
  ctx = c;
  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.target.closest('input,textarea,[contenteditable="true"]')) return;
    if (e.ctrlKey || e.metaKey) {
      if (books.size && !$('help').open && e.key.toLowerCase() === 'c' && !window.getSelection()?.toString()) {
        e.preventDefault();
        safe(actions.copy)();
      }
      return;
    }
    // B：打开 / 关闭书架（书架页的搜索框等输入框内不拦截，上面已经返回）。
    if (
      shelf.open &&
      !e.altKey &&
      e.key.toLowerCase() === 'b' &&
      [...document.querySelectorAll('dialog[open]')].every((d) => d === shelf || d.classList.contains('overview'))
    ) {
      e.preventDefault();
      if (!e.repeat) shelf.close();
      return;
    }
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      showBar(false);
      if (!pinned) preview(false);
      main.focus();
      return;
    }
    if (e.altKey) return;
    if (e.key.toLowerCase() === 'b') {
      e.preventDefault();
      if (!e.repeat) actions.shelf();
      return;
    }
    if (e.key.toLowerCase() === 't') {
      e.preventDefault();
      // T：顶部工具栏与底部总控栏（含文件栏）一起开关：任一个没显示时两者都显示，否则都收起。没有打开的书时只有工具栏。
      if (!e.repeat) {
        const cb = current ? ctx.controlBar : null,
          open = !showing(bar) || (!!cb && !cb.showing());
        showBar(open);
        cb?.show(open);
        (open ? bar.querySelector('button') : main).focus();
      }
      return;
    }
    if (!current || (e.target.closest('button') && [' ', 'Enter'].includes(e.key))) return;
    for (const h of ctx.keys) if (h.down?.(e)) return; // 功能模块的按键（书签 F / Enter、全屏总览 C / V 等）
    const k = e.key.toLowerCase();
    // Shift+W / Shift+↑ 上一作品、Shift+S / Shift+↓ 下一作品：按下切换一次，按住不连续触发。
    if (e.shiftKey && ['w', 'arrowup', 's', 'arrowdown'].includes(k)) {
      e.preventDefault();
      if (!e.repeat) step(['w', 'arrowup'].includes(k) ? -1 : 1);
      return;
    }
    // S / ↓ 向下、W / ↑ 向上：逐个媒体推进（stepper）；单文件模式下是下一个 / 上一个文件，按住按间隔连续翻页。空格（含 Shift）是总控栏的「自动滚动」（media/keys.mjs），任何书里都有效，不滚动。
    if (['s', 'arrowdown', 'w', 'arrowup'].includes(k)) {
      e.preventDefault();
      const d = ['w', 'arrowup'].includes(k) ? -1 : 1;
      if (ctx.single?.active) flip(d, e.repeat);
      else startHold(e.code, d);
      return;
    }
    // D / → 、A / ←：短按（松开时）翻一屏；长按见 HOLD_LONG。
    if (['d', 'arrowright', 'a', 'arrowleft'].includes(k)) {
      e.preventDefault();
      if (e.repeat || pageHold) return;
      const p = (pageHold = { code: e.code, d: ['a', 'arrowleft'].includes(k) ? -1 : 1, done: false });
      p.fire = setTimeout(() => {
        p.done = true;
        ctx.pageHold?.start?.(p.d);
      }, HOLD_LONG);
      return;
    }
    if (!['home', 'end', 'pageup', 'pagedown', 'delete'].includes(k)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (k === 'home') toStart();
    else if (k === 'end') toEnd();
    else if (k === 'delete') safe(remove)(current);
    else if (ctx.single?.active)
      flip(k === 'pageup' ? -1 : 1); // 单文件模式：上一个 / 下一个文件
    else step(k === 'pageup' ? -1 : 1);
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === hold) stop();
    if (pageHold?.code === e.code) {
      const p = pageHold;
      cancelPage();
      if (!p.done) turn(p.d);
    }
    for (const h of ctx.keys) h.up?.(e);
  });
  window.addEventListener('blur', () => {
    stop();
    cancelPage();
    for (const h of ctx.keys) h.blur?.();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flush();
      stop();
    }
  });
}
