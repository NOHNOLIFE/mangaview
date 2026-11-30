// 进度条的悬停预览：鼠标停在进度条上时，在指针上方显示一个小浮层——视频是该时间点的画面 + 时间，音频是它的图（art.mjs：书的封面或占位图）
// + 该时间点的字幕（没有则不显示这一行）+ 时间。用于 shell.mjs makeBar 建的全部可交互的进度条（文件栏、画中画、音频卡片；
// 文件详情框里的不可交互，不接）。时间轴（core/timeline.mjs）上按指针所在的 span 取对应的文件与时间（合并进度条同样），时间显示为轴上的位置。
// - 指向书签 / 区段标记时标记的提示优先（marks.mjs 的 layer._hot），这时不显示预览，两者不重叠。
// - 画面的取法与硬盘约束（开发约定「硬盘与性能」）：
//   - 用一个独立的、静音的隐藏 <video>（全应用一个，不放进文档，preload=metadata）定位取帧，不动正在播放的那个；
//     ctx.frames 的队列只截缩略图用的那一张（播放位置 / 书签 / 片长约 10% 处），不能按任意时间取，所以不复用它。
//   - 时间按档取整：一条轴至多约 100 档（core/timeline.mjs slot：档宽 = max(1 秒, 轴长 / 100)），取档的中点，同一档只取一次；
//     按（文件，时间）缓存缩小后的位图（宽 WIDTH，ImageBitmap，不回读画布），会话内 LRU 封顶 CAP 张，淘汰的立即 close()。
//   - 同一时间只有一次定位在途：指针移动时只记最新的目标；没有在途的定位时，指针停留 DWELL 毫秒才发起读取（划过不读），
//     在途的定位完成后若最新的目标还没取到，紧接着取它（不排队）。打开文件、定位都有时限，读不出的文件本次会话不再取。
//   - 没取到之前先显示同一文件已缓存的、时间最近的画面（没有则只显示时间），取到后替换；离开进度条即取消在途的请求、
//     释放那个 <video> 的源（不保持文件打开）。
// - 浮层不拦指针（inert、pointer-events: none），popover（top layer）建在进度条所在的文档里（画中画窗口里的显示在画中画的文档里），
//   水平方向夹在所在面板内（画中画面板 .pip，否则是窗口），上方放不下时放到进度条下方。样式在 trackbar.css（.mv-peek）。
// peek(ctx, 进度条, source)：source() → {tl: 时间轴, player: 进度条作用的播放器} 或 null（这时不预览）。
import { withTimeout } from '../core/async.mjs';
import { clock, pageKind } from '../core/model.mjs';
import { cuesAt } from '../core/subtitles.mjs';
import { length, fromAxis, slot } from '../core/timeline.mjs';
import { audioArt } from './art.mjs';

const WIDTH = 240, // 缓存的位图宽度
  CAP = 200, // 会话内至多缓存这么多张
  DWELL = 80, // 指针停留这么久才读取（毫秒）
  OPEN = 8000, // 取文件、读元数据的时限
  SEEK = 4000, // 一次定位的时限
  GAP = 8,
  EDGE = 4;

// ---- 位图缓存：键为「文件 + 时间」，Map 的顺序即最近使用的顺序。
const cache = new Map(); // 键 → {bmp, fk, t}
const failed = new Set(); // 本次会话读不出的文件
const fileKey = (book, page) => (book?.id ?? '') + '\n' + page.name;
const keyOf = (fk, t) => fk + '@' + t.toFixed(2);
function hit(key) {
  const e = cache.get(key);
  if (e) {
    cache.delete(key);
    cache.set(key, e);
  }
  return e ?? null;
}
function store(key, e) {
  const old = cache.get(key);
  if (old) {
    cache.delete(key);
    if (old.bmp !== e.bmp) old.bmp.close?.();
  }
  cache.set(key, e);
  while (cache.size > CAP) {
    const [k, x] = cache.entries().next().value;
    cache.delete(k);
    x.bmp.close?.();
  }
}
// 同一文件已缓存的、时间离 t 最近的一张。
function nearest(fk, t) {
  let best = null;
  for (const e of cache.values()) if (e.fk === fk && (!best || Math.abs(e.t - t) < Math.abs(best.t - t))) best = e;
  return best;
}

// ---- 取帧：一个隐藏的 <video>，同一时间只有一次定位在途（R.busy），R.want 只记最新的目标。
const G = { v: null, fk: null, url: null, ctl: null };
const R = { want: null, owner: null, busy: false, timer: 0 };
function until(el, type, ms, signal) {
  return new Promise((ok, no) => {
    const done = (f) => (x) => {
      clearTimeout(tm);
      el.removeEventListener(type, yes);
      el.removeEventListener('error', bad);
      signal?.removeEventListener('abort', stop);
      f(x);
    };
    const yes = done(ok),
      bad = done(() => no(new DOMException('', 'EncodingError'))),
      stop = done(() => no(new DOMException('', 'AbortError'))),
      tm = setTimeout(
        done(() => no(new DOMException('', 'TimeoutError'))),
        ms,
      );
    el.addEventListener(type, yes, { once: true });
    el.addEventListener('error', bad, { once: true });
    signal?.addEventListener('abort', stop, { once: true });
  });
}
function limit(p, ms, signal) {
  const stop =
    signal &&
    new Promise((_, no) =>
      signal.addEventListener('abort', () => no(new DOMException('', 'AbortError')), { once: true }),
    );
  return withTimeout(stop ? Promise.race([p, stop]) : p, ms);
}
// 释放源：不保持文件打开。
function drop() {
  if (G.v && G.fk) {
    G.v.removeAttribute('src');
    G.v.load();
  }
  if (G.url) URL.revokeObjectURL(G.url);
  G.url = G.fk = null;
}
async function grab(ctx, job, signal) {
  const v = (G.v ??= Object.assign(document.createElement('video'), {
    muted: true,
    preload: 'metadata',
    playsInline: true,
    disableRemotePlayback: true,
  }));
  if (G.fk !== job.fk) {
    drop();
    const file = await limit(
      Promise.resolve().then(() => ctx.source(job.book, job.page)),
      OPEN,
      signal,
    );
    const meta = until(v, 'loadedmetadata', OPEN, signal);
    G.url = URL.createObjectURL(file);
    G.fk = job.fk;
    v.src = G.url;
    await meta;
    if (!v.videoWidth || !v.videoHeight) throw new DOMException('', 'EncodingError');
  }
  const d = Number.isFinite(v.duration) ? v.duration : Infinity,
    s = Math.max(0, Math.min(job.t, d - 0.05));
  if (Math.abs(v.currentTime - s) > 0.01 || v.readyState < 2) {
    const seeked = until(v, 'seeked', SEEK, signal);
    v.currentTime = s;
    await seeked;
  }
  if (v.readyState < 2) await until(v, 'loadeddata', SEEK, signal);
  const h = Math.max(1, Math.round((WIDTH * v.videoHeight) / v.videoWidth));
  return createImageBitmap(v, { resizeWidth: WIDTH, resizeHeight: h, resizeQuality: 'medium' });
}
function request(ctx, job, owner) {
  R.want = job;
  R.owner = owner;
  if (R.busy) return;
  clearTimeout(R.timer);
  R.timer = setTimeout(() => run(ctx), DWELL);
}
async function run(ctx) {
  R.timer = 0;
  const job = R.want;
  if (!job || R.busy) return;
  if (cache.has(job.key) || failed.has(job.fk)) return;
  R.busy = true;
  const ctl = (G.ctl = new AbortController());
  try {
    const bmp = await grab(ctx, job, ctl.signal);
    store(job.key, { bmp, fk: job.fk, t: job.t });
    if (R.want?.fk === job.fk) R.owner?.got();
  } catch (e) {
    if (e?.name !== 'AbortError') {
      if (e?.name !== 'TimeoutError') failed.add(job.fk); // 超时只算暂时读不到，下次悬停再取
      drop();
    }
  } finally {
    R.busy = false;
    if (G.ctl === ctl) G.ctl = null;
  }
  const next = R.want;
  if (!ctl.signal.aborted && next && next !== job && !cache.has(next.key) && !failed.has(next.fk)) run(ctx);
}
// 离开进度条：取消在途的请求、释放源（别的进度条已接手时不动）。
function cancel(owner) {
  if (R.owner !== owner) return;
  R.want = R.owner = null;
  clearTimeout(R.timer);
  R.timer = 0;
  G.ctl?.abort();
  G.ctl = null;
  drop();
}

// ---- 浮层：每个文档一个（画中画窗口里建在那个文档里）。
const pops = new WeakMap();
function popOf(ctx, doc) {
  let P = pops.get(doc);
  if (P?.el.isConnected) return P;
  const el = doc.createElement('div'),
    pic = doc.createElement('canvas'),
    art = doc.createElement('div'),
    sub = doc.createElement('div'),
    time = doc.createElement('div');
  el.className = 'mv-peek';
  el.popover = 'manual';
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  pic.className = 'mv-peek-pic';
  art.className = 'mv-peek-art';
  sub.className = 'mv-peek-sub';
  time.className = 'mv-peek-time';
  el.append(pic, art, sub, time);
  doc.body.append(el);
  P = { el, pic, art, sub, time, drawn: null, artPage: null };
  pops.set(doc, P);
  return P;
}
function paint(P, e) {
  if (!e) {
    P.pic.hidden = true;
    P.drawn = null;
    return;
  }
  P.pic.hidden = false;
  if (P.drawn === e.bmp) return;
  P.drawn = e.bmp;
  P.pic.width = e.bmp.width;
  P.pic.height = e.bmp.height;
  P.pic.getContext('2d').drawImage(e.bmp, 0, 0);
}

export function peek(ctx, bar, source) {
  let x = 0,
    frame = 0,
    over = false,
    cur = null; // 正显示的 {fk, t, key, kind}
  const owner = { got: () => cur && update() };
  const pop = () => popOf(ctx, bar.ownerDocument);
  function hide() {
    cur = null;
    const P = pops.get(bar.ownerDocument);
    if (P?.el.matches(':popover-open')) P.el.hidePopover();
  }
  function update() {
    if (!over || !bar.isConnected) return hide();
    const layer = bar.querySelector(':scope > .mv-marks');
    if (layer?._hot) return hide(); // 标记的提示优先
    const src = source(),
      tl = src?.tl,
      L = tl ? length(tl) : 0,
      r = bar.getBoundingClientRect();
    if (!L || !r.width) return hide();
    const f = Math.min(1, Math.max(0, (x - r.left) / r.width)),
      u = f * L,
      here = fromAxis(tl, u);
    if (!here) return hide();
    const { book, page } = here.span,
      kind = pageKind(page),
      fk = fileKey(book, page),
      P = pop();
    P.time.textContent = clock(u);
    P.el.dataset.kind = kind;
    if (kind === 'audio') {
      paint(P, null);
      P.art.hidden = false;
      if (P.artPage !== page) {
        P.artPage = page;
        P.art.replaceChildren(audioArt(ctx, ctx.make('span', 'mv-peek-cover'), book, page));
      }
      // 字幕：只取这个文件正在用的（已读到的）字幕，不为预览另读字幕文件。
      const p = src.player?.page === page ? src.player : null,
        cues = p ? ctx.media?.subs?.cues?.(p) : null,
        text = cuesAt(cues, here.t)
          .map((c) => c.text)
          .join('\n');
      P.sub.textContent = text;
      P.sub.hidden = !text;
      cur = { fk, kind };
    } else {
      P.art.hidden = true;
      P.sub.hidden = true;
      P.artPage = null;
      const s = fromAxis(tl, slot(tl, u).u),
        t = s && s.span.page === page && s.span.book === book ? s.t : here.t,
        key = keyOf(fk, t),
        e = hit(key);
      paint(P, e ?? nearest(fk, here.t));
      cur = { fk, t, key, kind };
      if (!e && !failed.has(fk)) request(ctx, { book, page, fk, t, key }, owner);
    }
    place(P, r);
  }
  function place(P, r) {
    const el = P.el,
      win = bar.ownerDocument.defaultView;
    if (!el.matches(':popover-open')) el.showPopover();
    const box = bar.closest('.pip')?.getBoundingClientRect() ?? { left: 0, top: 0, right: win.innerWidth },
      w = el.offsetWidth,
      h = el.offsetHeight;
    const left = Math.min(box.right - w - EDGE, Math.max(box.left + EDGE, x - w / 2));
    let top = r.top - h - GAP;
    if (top < box.top + EDGE) top = r.bottom + GAP;
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(top) + 'px';
  }
  // 每帧至多更新一次（标记的指向在同一个 pointermove 里由 marks.mjs 判定，等它判定完再看）。
  const soon = () => {
    if (!frame)
      frame = bar.ownerDocument.defaultView.requestAnimationFrame(() => {
        frame = 0;
        update();
      });
  };
  bar.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || e.buttons) {
      over = false;
      return hide();
    }
    over = true;
    x = e.clientX;
    soon();
  });
  bar.addEventListener('pointerleave', () => {
    over = false;
    hide();
    cancel(owner);
  });
  bar.addEventListener('pointerdown', () => {
    over = false;
    hide();
  });
  return { hide };
}
// 测试用：缓存的张数、在途与否、隐藏的 <video> 有没有源。
export const peekState = () => ({ cached: cache.size, busy: R.busy, open: !!G.fk, failed: failed.size });
