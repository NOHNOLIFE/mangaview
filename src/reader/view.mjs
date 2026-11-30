import { at, point, offsets, shownName, stem, splitTail, pageKind, videoWidth } from '../core/model.mjs';
import { collapse, runAt, FOLD_TILE_H } from '../core/fold.mjs';
import {
  pageKey,
  fileStamp,
  pageThumb,
  hasPageThumb,
  pageStale,
  pageChecked,
  keepPageThumb,
  dropPage,
  shrinkOff,
  offMain,
  vector,
} from './thumbs.mjs';
import { stop as stopFling, dragging } from '../ui/dragscroll.mjs';
import { withTimeout, idle } from '../core/async.mjs';

// 正文、预读、预览与封面共用两个读取/解码名额。已脱离视口的排队任务不碰硬盘。
// 小图（缩略图栏、全屏缩略图）走 thumbs.mjs 的会话内存缓存：命中即显示、不读原图；正文读图时也顺手生成小图，
// 缩略图栏和全屏缩略图就不必为同一页再读一次硬盘。顺手生成的小图不在主线程解码、缩小（一页约 20ms 以上，正落在滚动中，会掉帧）：
// 还没有小图的正文图整个读进内存一次（SHARE_MAX 以内），显示用的 <img> 和 Worker 里的缩小共用这份数据，逐张排队。
// 浏览器的文件读取偶尔会挂起不返回：丢弃的任务立即让出名额，超时的任务按失败处理，单个文件卡住不会拖住整个队列。
const jobs = new Map(),
  SMALL_W = 256,
  SMALL_H = 4096;
// read：单张图读取 + 解码的上限（毫秒），留足机械硬盘唤醒的时间。
// strip：正文长条在 DOM 里的高度上限（像素，见 Reader 的「窗口化」）：Chrome 把元素高度夹在约 3355 万 px，页面缩放时按比例更小，500% 下仍安全。
export const limits = { read: 30000, strip: 6000000 };
const SHARE_MAX = 48 * 1024 * 1024; // 读进内存与 Worker 共用的文件大小上限；更大的图不预先生成小图
const SHIFT_IDLE = 200; // 滚动停下这么久（毫秒）后再考虑换窗
const FOLD_MS = 200; // 折叠变化时视野内的过渡（毫秒）
// 保险区（见 Reader 的「保险区」）的高度：正文首页之前、末页之后各一段。
export const ZONE_H = 96;
// 移除一行折叠行（或缩略图栏里的折叠块）：其中的小图停止读取（release）。
function dropRow(row) {
  for (const c of row.querySelectorAll('.fold-cell')) release(c);
  row.remove();
}
let running = 0;

// ---- 小图（缩略图栏、全屏缩略图）的加载时机：
// - 解码、缩小在 Worker 里进行（thumbworker.mjs），不占主线程；Worker 解不了的（SVG）退回 <img> 解码。
// - 所在列表滚动快于 FAST 像素 / 毫秒（高速拖动、滑行，或正文快速滚动带着缩略图栏走）时不开始新的读取，
//   降到 FAST 以下 SETTLE 毫秒后再读；会话缓存里已有的照常立即显示（不读硬盘）。
// - 占位尺寸固定（图片在格子里按比例完整显示）：拖动、滑行、快速滚动期间解码出的真实尺寸先不报告，停下后再报告，由使用方统一重排一次。
export const FAST = 1.5,
  SETTLE = 150;
let fastUntil = 0,
  wake = 0;
const fast = () => performance.now() < fastUntil;
const seen = new WeakMap(),
  boxes = new WeakSet(); // 含小图的滚动容器
function hasSmall(el) {
  if (boxes.has(el)) return true;
  for (const j of jobs.values())
    if (j.small && el.contains(j.slot)) {
      boxes.add(el);
      return true;
    }
  return false;
}
document.addEventListener(
  'scroll',
  (e) => {
    const el = e.target;
    if (!(el instanceof Element) || !hasSmall(el)) return;
    const now = performance.now(),
      top = el.scrollTop,
      p = seen.get(el);
    seen.set(el, { top, t: now });
    if (!p || now - p.t > 100 || Math.abs(top - p.top) <= FAST * (now - p.t)) return;
    fastUntil = now + SETTLE;
    clearTimeout(wake);
    wake = setTimeout(pump, SETTLE + 10);
  },
  { capture: true, passive: true },
);
// 小图的真实尺寸：拖动、滑行或快速滚动时先记下，停下后再交给 ready。
const waiting = [];
let waitTimer = 0;
function report(j, w, h) {
  if (!j.ready || j.dead) return;
  if (!dragging() && !fast()) return j.ready(w, h);
  waiting.push([j, w, h]);
  waitTimer ||= setInterval(() => {
    if (dragging() || fast()) return;
    clearInterval(waitTimer);
    waitTimer = 0;
    for (const [j, w, h] of waiting.splice(0)) if (!j.dead) j.ready(w, h);
  }, 100);
}
// Worker 解码（thumbs.mjs 的 shrinkOff）：返回 {bitmap, blob, w, h}；Worker 不可用或解不了时为 null（调用方改用 <img>）。
const offThread = (file, blobOnly = false) => shrinkOff(file, { maxW: SMALL_W, maxH: SMALL_H, blobOnly });
// 正文图顺手生成小图：data 是已读进内存的那份数据，在 Worker 里解码、缩小，一次一张。
// 排队的至多 LATER_MAX 张（每张持有读进内存的整份数据）：快速滚过大书时最旧的丢掉，那些页下次读到时再生成。
const LATER_MAX = 24,
  later = [];
let making = false;
function thumbLater(key, data, stamp) {
  later.push({ key, data, stamp });
  if (later.length > LATER_MAX) later.shift();
  if (!making) makeLater();
}
async function makeLater() {
  making = true;
  for (let job; (job = later.shift());) {
    try {
      if (hasPageThumb(job.key)) continue;
      const out = await offThread(job.data, true);
      if (out?.blob) keepPageThumb(job.key, out.blob, out.w, out.h, job.stamp);
    } catch {}
  }
  making = false;
}
function free(j) {
  if (j.held) {
    j.held = false;
    running--;
    queueMicrotask(pump);
  }
}
const within = (p) => withTimeout(p, limits.read);
export function release(slot) {
  if (slot._dispose) {
    const fn = slot._dispose;
    slot._dispose = null;
    fn();
  } // 媒体页：卸载源、释放解码器（media.mjs）
  const job = jobs.get(slot);
  if (job) {
    job.dead = true;
    free(job);
    if (job.url) URL.revokeObjectURL(job.url);
    jobs.delete(slot);
  }
  slot.replaceChildren();
}
// key：页面缓存键（thumbs.mjs 的 pageKey），省略则不用缓存。
export function imageJob(slot, file, priority, small, ready, fail, key = null) {
  const job = jobs.get(slot);
  if (job) {
    job.priority = priority;
    return;
  }
  const j = { slot, file, priority, small, ready, fail, key };
  jobs.set(slot, j);
  const hit = small && key && pageThumb(key);
  if (hit) {
    j.started = true;
    show(j, hit);
    return;
  }
  queueMicrotask(pump);
}
function show(j, e) {
  const img = new Image();
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.src = e.url;
  j.slot.replaceChildren(img);
  queueMicrotask(() => report(j, e.w, e.h));
  if (pageStale(e)) verify(j, e);
}
// 校验只读文件信息（不读图），单独两个名额，不占读图队列；文件变了就丢掉缓存、重新排队读图。
const checks = [];
let checking = 0;
function verify(j, e) {
  if (e.checking) return;
  e.checking = true;
  checks.push([j, e]);
  drain();
}
function drain() {
  while (checking < 2 && checks.length) {
    const [j, e] = checks.shift();
    if (j.dead) {
      e.checking = false;
      continue;
    }
    checking++;
    within(Promise.resolve().then(j.file))
      .then((f) => {
        if (fileStamp(f) === e.stamp) pageChecked(e);
        else {
          dropPage(j.key);
          if (!j.dead) {
            j.started = false;
            pump();
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        e.checking = false;
        checking--;
        drain();
      });
  }
}
function pump() {
  const hold = fast(); // 高速滚动中：小图先不读
  while (running < 2) {
    let best;
    for (const j of jobs.values())
      if (!j.started && !(hold && j.small) && (!best || j.priority < best.priority)) best = j;
    if (!best) break;
    best.started = best.held = true;
    running++;
    load(best).finally(() => free(best));
  }
}
function shrink(img, w, h) {
  const scale = Math.min(1, SMALL_W / w, SMALL_H / h),
    canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}
function keep(key, canvas, w, h, file) {
  const stamp = fileStamp(file);
  canvas.toBlob(
    (b) => {
      if (b) keepPageThumb(key, b, w, h, stamp);
    },
    'image/webp',
    0.8,
  );
}
async function load(j) {
  try {
    await within(read(j));
  } catch (e) {
    if (!j.dead) {
      j.dead = true;
      if (j.url) {
        URL.revokeObjectURL(j.url);
        j.url = null;
      }
      j.fail?.(e);
    }
  }
}
async function read(j) {
  if (j.small && j.key) {
    const hit = pageThumb(j.key);
    if (hit) {
      show(j, hit);
      return;
    }
  } // 排队期间正文已生成
  const file = await j.file();
  if (j.dead) return;
  if (j.small) {
    const out = await offThread(file);
    if (out) {
      if (j.dead) return out.bitmap.close();
      const canvas = document.createElement('canvas');
      canvas.width = out.bitmap.width;
      canvas.height = out.bitmap.height;
      canvas.getContext('bitmaprenderer').transferFromImageBitmap(out.bitmap);
      j.slot.replaceChildren(canvas);
      if (j.key && out.blob) keepPageThumb(j.key, out.blob, out.w, out.h, fileStamp(file));
      return report(j, out.w, out.h);
    }
    if (j.dead) return;
  }
  const img = new Image();
  img.alt = file.name;
  img.draggable = false;
  // 正文图还没有小图：读进内存一次，显示与生成小图共用（见文件头）。
  let data = null;
  if (!j.small && j.key && !hasPageThumb(j.key) && offMain() && !vector(file) && file.size <= SHARE_MAX) {
    data = new Blob([await file.arrayBuffer()], { type: file.type });
    if (j.dead) return;
  }
  j.url = URL.createObjectURL(data ?? file);
  img.src = j.url;
  await img.decode();
  if (j.dead) return;
  const w = img.naturalWidth,
    h = img.naturalHeight;
  if (j.small) {
    const canvas = shrink(img, w, h);
    j.slot.replaceChildren(canvas);
    URL.revokeObjectURL(j.url);
    j.url = null;
    if (j.key) keep(j.key, canvas, w, h, file);
    return report(j, w, h);
  } else {
    j.slot.replaceChildren(img);
    // 顺手生成小图存进缓存（不再读硬盘）：有内存里的数据就交给 Worker；没有 Worker 时退回空闲时在主线程缩小；
    // 矢量图直接在主线程画（很轻）；超过 SHARE_MAX 的不预先生成。
    if (j.key && !hasPageThumb(j.key)) {
      const key = j.key;
      if (data) thumbLater(key, data, fileStamp(file));
      else if (!offMain() || vector(file))
        idle(1500).then(() => {
          if (!hasPageThumb(key))
            try {
              keep(key, shrink(img, w, h), w, h, file);
            } catch {}
        });
    }
  }
  j.ready?.(w, h);
}

// 文件名单行显示、中间省略：开头按宽度省略，结尾（集数、序号、扩展名）始终完整（splitTail，样式见 style.css .mid-name）。
export function midName(name) {
  const el = document.createElement('span'),
    head = document.createElement('span'),
    [a, b] = splitTail(name);
  el.className = 'mid-name';
  head.textContent = a;
  el.append(head, b);
  return el;
}
// 一个文件的文件名（文件栏、画中画标题行共用，两处同一表现）：只显示最末一段、不带扩展名，过长省略中间（midName），完整路径在 title。
// locate 给出时是按钮（.name-btn，style.css：手形指针，悬停 / 键盘聚焦高亮，点击或 Enter 调用 locate，文字不可选中）；
// 否则是可选中的文字。
export function fileName(page, locate) {
  const full = shownName(page),
    n = midName(stem(full.slice(full.lastIndexOf('/') + 1)));
  n.title = full;
  n.dataset.nodrag = '';
  if (!locate) return n;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'name-btn';
  b.title = full;
  b.dataset.nodrag = '';
  b.append(n);
  b.addEventListener('click', () => locate());
  return b;
}
// 文件名最多 lines 行（默认两行）、放不下时省略中间：结尾（splitTail 的那段）始终完整，开头按宽度尽量多保留（样式见 style.css .mid-lines）。
// 两行的省略要按容器宽度测量：元素放进文档并显示出来之后调用 fitLines(el) 截断，宽度变了再调用一次（没显示时不动）。
// lead：放在首行开头的元素（如类型图标），之后的行从左缘起。
export function midLines(name, { lines = 2, lead = null } = {}) {
  const el = document.createElement('span'),
    text = document.createElement('span');
  el.className = 'mid-lines';
  el.mvName = name;
  el.mvLines = lines;
  text.textContent = name;
  if (lead) el.append(lead);
  el.append(text);
  return el;
}
export function fitLines(el) {
  const text = el.lastChild,
    name = el.mvName;
  text.textContent = name;
  const s = el.ownerDocument.defaultView.getComputedStyle(el),
    lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2,
    max = el.mvLines * lh + 1;
  if (!el.offsetWidth || el.offsetHeight <= max) return;
  const [a, b] = splitTail(name),
    head = [...a],
    put = (k) => (text.textContent = head.slice(0, k).join('').trimEnd() + '…' + b);
  // 二分找能放下的最长开头（每次测量一次重排，十次以内）。
  let lo = 0,
    hi = head.length - 1;
  while (lo < hi) {
    const k = (lo + hi + 1) >> 1;
    put(k);
    if (el.offsetHeight <= max) lo = k;
    else hi = k - 1;
  }
  put(lo);
}

// 正文的窗口化（超长的书）：排版坐标 panes[0].starts 是整本书的坐标（书坐标）；DOM 里的长条高度不超过 limits.strip，
// 窗口起点 base（整数像素）：DOM 坐标 = 书坐标 − base。总高不超过上限时 base 恒为 0，与不窗口化完全相同。
// - 读写正文的滚动位置一律用书坐标的接口：top（读写；写入时夹在 0..max）、height（相当于 scrollHeight）、max、
//   scrollTo(y, smooth)；DOM 里的节点位置（offsetTop 等）换成书坐标时加上 base。按相对位移直接写 scrollTop 的（拖动与惯性）不受影响。
// - 换窗：base 与 scrollTop 同步平移、同一任务内重画槽位，画面不动、书坐标不变，不算用户滚动。书首 / 书尾那一侧不算窗口边缘。
//   滚动停下 SHIFT_IDLE 毫秒（且不在拖动）时离窗口边缘不到 1/4 窗口就换；滚动中离边缘不到 1/8 窗口立即换；
//   写入 top 时目标落在窗口外或 1/8 的边缘带里，直接换到以目标为中心的窗口（跳转、书首 / 书尾、恢复阅读位置）。
// - 缩略图栏（panes[1]）不窗口化。
// 保险区：正文长条在首页之前、末页之后各有一段 ZONE_H 高的区域（.edge-zone），属于长条、随正文滚动，不是页：
// - panes[0].starts 整体下移 ZONE_H（starts[0] = ZONE_H），总高 total() = 末页的下沿 + ZONE_H；top / height / max、窗口化、运动器、
//   自动滚动都按总高算，于是「书首」（top = 0）露出顶部保险区，「书尾」（max）露出底部保险区，打开新书从最顶开始。
//   页序号、阅读位置、书签的坐标（按页 {i, f}）不变；进度 position().ratio 按页算（末页的下沿到视窗底即 100%）。
// - 内容由 hooks.zone(元素, 书, 'top' | 'end') 填充（reader/session.mjs：书名 / 「已看完」与前后两本书的小封面）：
//   进入视窗时、换书后、zonesStale() 标记过期后再次显示时重填。单文件模式没有保险区（total 即末页下沿）。
// 折叠（reader/fold.mjs，规则在 core/fold.mjs）：hooks.fold(书) 给出当前规则下的折叠结果 {hide, runs, sig}（没有折叠为 null，单文件模式不调用）。
// - 正文里被折叠的页高度为 0，连续的一段共用一行折叠行（.fold-row，行高记在段首页上，collapse）；页序号、书签、阅读位置的坐标不变，
//   at 落在折叠行上时即该段的第一页。跳到被折叠的页（place）落在它所在的折叠行上。
// - 重画按段跳过被折叠的页（不逐页遍历），折叠行放在 rows（段首页序号 → 节点，不在 slots 里：别处按页找节点时不会拿到它），
//   正文里的内容由 hooks.row(行, 书, a, b, visible) 填充。缩略图栏同样：连续的一段合成一个折叠块（.fold-slot，高 FOLD_TILE_H），
//   内容由 hooks.tile(格子, 书, a, b) 填充；点它与点被折叠的页相同，正文落在对应的折叠行上。
// - refold()：规则变了之后重排（锚点是阅读位置所在的页，它被折叠时取所在的折叠行），视野内的页与折叠行做位移加淡入的过渡。
export class Reader {
  constructor(main, preview, hooks) {
    this.main = main;
    this.preview = preview;
    this.hooks = hooks;
    this.fit = true;
    this.panes = [main, preview].map((el) => ({
      el,
      strip: el.firstElementChild,
      slots: new Map(),
      rows: new Map(),
      starts: [0],
    }));
    this.folded = null; // 当前排版用的折叠结果（见类前的「折叠」）
    this.base = 0; // 窗口起点（书坐标，整数像素）
    this.goal = null; // 运动器正在滑向的视窗顶部（reader/motion.mjs；缩略图栏直接对准它）
    this.go = null; // 运动器的跳转（reader/motion.mjs 接上，fromPreview 用）
    this.span = 0; // 正文长条在 DOM 里的高度
    // 两个保险区（见类前的「保险区」）：不在视窗里时 mvShown 为假，下次进入视窗时重填。
    this.zones = ['top', 'end'].map((which) => {
      const z = document.createElement('div');
      z.className = 'edge-zone ' + which;
      z.mvWhich = which;
      z.hidden = true;
      return z;
    });
    main.addEventListener(
      'scroll',
      () => {
        const top = this.top;
        this.edges();
        if (top === this.previousTop) return this.schedule(); // 只是换窗：书坐标没变
        if (top !== this.correctedTop) {
          this.up = top < (this.previousTop || 0);
          this.browsing = false;
        }
        // 用户滚动结束缩放锚定；靠近书尾时浏览器把校正后的位置夹到最大值，不算用户滚动。
        if (this.held && Math.abs(top - this.correctedTop) >= 1 && !(this.correctedTop > top && top >= this.max - 1))
          this.held = null;
        this.previousTop = top;
        this.follow();
        this.schedule();
        hooks.progress();
      },
      { passive: true },
    );
    for (const type of ['wheel', 'pointerdown'])
      preview.addEventListener(
        type,
        () => {
          this.browsing = true;
        },
        { passive: true },
      );
    preview.addEventListener('scroll', () => this.schedule(), { passive: true });
    const resize = new ResizeObserver(() => this.resized());
    resize.observe(main);
    resize.observe(preview);
    this.cap = Infinity;
    // 单文件模式（single.mjs）：每页的槽高 = 视窗高度，图片按窗口完整显示，视频、音频面板在槽内居中。
    // keep：最近一次按页内位置跳转（书签、缩略图、进入单文件模式时的阅读位置）的 {name, f}，仍在该页时 anchor() 原样返回，退出后回到同一处。
    this.single = false;
    this.keep = null;
    main.style.setProperty('--vh', main.clientHeight + 'px');
  }
  // ---- 书坐标的滚动位置（见类前的「窗口化」）
  get top() {
    return this.base + this.main.scrollTop;
  }
  set top(y) {
    const main = this.main;
    if (this.whole()) {
      main.scrollTop = y; // 不窗口化：与直接写 scrollTop 相同（浏览器夹在可滚动范围内）
      return;
    }
    y = Math.min(Math.max(0, +y || 0), this.max);
    const dom = y - this.base,
      band = limits.strip / 8;
    if (dom < (this.base > 0 ? band : 0) || dom + main.clientHeight > this.span - (this.base < this.last() ? band : 0))
      this.rebase(y);
    else main.scrollTop = dom;
  }
  // 总高（相当于 scrollHeight）：窗口在书尾（或不窗口化）时取浏览器的实际值。
  get height() {
    const T = this.total();
    return this.base + this.span < T - 0.5 ? Math.round(T) : this.base + this.main.scrollHeight;
  }
  get max() {
    return Math.max(0, this.height - this.main.clientHeight);
  }
  // 滚到 y：smooth 时目标在当前窗口里就平滑滚动，否则直接定位。
  scrollTo(y, smooth = false) {
    const dom = y - this.base;
    if (smooth && dom >= 0 && dom + this.main.clientHeight <= this.span + 0.5)
      this.main.scrollTo({ top: dom, behavior: 'smooth' });
    else this.top = y;
  }
  whole() {
    return !this.base && this.span >= this.total() - 0.5;
  }
  last() {
    return Math.max(0, Math.ceil(this.total() - limits.strip));
  }
  // 保险区的高度（单文件模式、没有页时为 0）与正文的总高（书坐标，含两个保险区）。
  get pad() {
    return this.single || !this.book?.pages.length ? 0 : ZONE_H;
  }
  total() {
    return this.panes[0].starts.at(-1) + this.pad;
  }
  // 保险区的内容过期了（书名、前后两本书变化）：显示着的立即重填，其余下次进入视窗时重填。
  zonesStale() {
    for (const z of this.zones) z.mvStale = true;
    this.schedule();
  }
  // 换到以 y 为视窗顶部时视窗居中的窗口：base 与 scrollTop 同步平移，同一任务内重画槽位。
  rebase(y = this.top) {
    const p = this.panes[0],
      T = this.total(),
      L = limits.strip,
      H = this.main.clientHeight;
    clearTimeout(this.shiftTimer);
    this.shiftTimer = 0;
    this.base = Math.min(this.last(), Math.max(0, Math.round(y + H / 2 - L / 2)));
    this.span = Math.min(L, T - this.base);
    p.strip.style.height = this.span + 'px';
    this.main.scrollTop = y - this.base;
    this.paint();
  }
  // 滚动中检查离窗口边缘的距离：不到 1/8 窗口立即换窗，不到 1/4 窗口等滚动停下后再换。
  room() {
    const dom = this.main.scrollTop;
    return Math.min(
      this.base > 0 ? dom : Infinity,
      this.base < this.last() ? this.span - dom - this.main.clientHeight : Infinity,
    );
  }
  edges() {
    if (this.whole()) return;
    const room = this.room();
    if (room < limits.strip / 8) return this.rebase();
    clearTimeout(this.shiftTimer);
    this.shiftTimer = room < limits.strip / 4 ? setTimeout(() => this.idleShift(), SHIFT_IDLE) : 0;
  }
  idleShift() {
    this.shiftTimer = 0;
    if (this.whole() || this.room() >= limits.strip / 4) return;
    if (dragging()) this.shiftTimer = setTimeout(() => this.idleShift(), SHIFT_IDLE);
    else this.rebase();
  }
  // 视频的高度封顶值（阅读视窗高度）：窗口尺寸停止变化约 200ms 后才重新计算，拖动过程中占位高度不变；
  // 期间视窗变矮时，画面在原占位里按 --vh 临时等比缩小（media/shell.css）。重算时沿用缩放锚点（held）。
  recap() {
    const h = this.main.clientHeight;
    if (!h || h === this.cap) return;
    const had = this.cap !== Infinity;
    this.cap = h;
    if (had && this.book?.pages.some((p) => pageKind(p) === 'video')) {
      this.layout();
      this.paint();
    }
  }
  // 媒体读到帧尺寸后：与图片解码后相同，按锚点重排并保存。
  sized(page, w, h) {
    if (page.w === w && page.h === h) return;
    const anchor = this.held ? this.held.anchor : this.anchor();
    page.w = w;
    page.h = h;
    this.layout(anchor);
    this.hooks.measured();
  }
  // 阅读区尺寸变化（窗口缩放、侧栏停靠或调宽、进出全屏）：视窗中心处的内容不动。
  // 一次连续缩放的锚点在开始时按变化前的视窗高度取一次，沿用到停下（约 500ms 无变化）或用户滚动，不从已经漂移的滚动位置重新推导；
  // 重排后在同一帧内重画页面位置，不留一帧"滚动位置已更新、页面还在旧位置"的画面（缩放时来回跳动的原因）。
  resized() {
    const main = this.main,
      top = this.top,
      h = this.viewH ?? main.clientHeight;
    if (!this.held)
      this.held = {
        anchor: this.anchor(h),
        end: top >= 1 && this.height - top - Math.max(h, main.clientHeight) <= 1,
      };
    clearTimeout(this.heldTimer);
    this.heldTimer = setTimeout(() => {
      this.held = null;
    }, 500);
    main.style.setProperty('--vh', main.clientHeight + 'px');
    clearTimeout(this.capTimer);
    this.capTimer = setTimeout(() => this.recap(), 200);
    this.layout();
    this.paint();
  }
  clear(p) {
    for (const el of p.slots.values()) release(el);
    p.slots.clear();
    for (const row of p.rows.values()) dropRow(row);
    p.rows.clear();
    p.strip.replaceChildren();
    if (p === this.panes[0]) for (const z of this.zones) z.mvShown = false;
  }
  // 换上新的折叠结果 next：新被折叠的页卸下节点（媒体页随之卸载、当前曲目停放），折叠行与缩略图栏的折叠块全部重建。
  refit(next) {
    for (const p of this.panes) {
      for (const [i, node] of p.slots)
        if (next?.hide[i]) {
          release(node);
          node.remove();
          p.slots.delete(i);
        }
      for (const row of p.rows.values()) dropRow(row);
      p.rows.clear();
    }
  }
  // 折叠规则变了（reader/fold.mjs）：按锚点 anchor（省略为当前的阅读位置）重排，fix() 在重排之后、重画之前再调整位置（如图片上沿对齐视窗顶），
  // 视野内的页与折叠行做位移加淡入的过渡（约 200ms，减少动态效果时没有）。结果没变时返回 false。
  refold(anchor, fix) {
    if (!this.book) return false;
    const next = (!this.single && this.hooks.fold?.(this.book)) || null;
    if ((next?.sig ?? null) === (this.folded?.sig ?? null)) {
      this.folded = next;
      return false;
    }
    const p = this.panes[0],
      main = this.main,
      H = main.clientHeight,
      moving = H > 0 && !matchMedia('(prefers-reduced-motion: reduce)').matches,
      before = new Map(),
      nodes = () => [...p.slots.values(), ...p.rows.values(), ...this.zones.filter((z) => z.isConnected && !z.hidden)];
    if (moving) for (const n of nodes()) before.set(n, n.offsetTop - main.scrollTop);
    this.layout(anchor ?? undefined);
    if (fix) {
      fix();
      this.correctedTop = this.top; // 重排的一部分，不算用户滚动
    }
    this.paint();
    if (moving)
      for (const n of nodes()) {
        const y = n.offsetTop - main.scrollTop;
        if (y > H || y + n.offsetHeight < 0) continue;
        if (!before.has(n)) {
          n.animate(
            [
              { opacity: 0, transform: 'translateY(8px)' },
              { opacity: 1, transform: 'none' },
            ],
            {
              duration: FOLD_MS,
              easing: 'ease-out',
            },
          );
          continue;
        }
        const d = before.get(n) - y;
        if (Math.abs(d) > 0.5)
          n.animate([{ transform: 'translateY(' + d + 'px)' }, { transform: 'none' }], {
            duration: FOLD_MS,
            easing: 'cubic-bezier(.2,.7,.3,1)',
          });
      }
    return true;
  }
  // 正文是否还有图在排队或读取：后台生成视频画面让位于阅读（thumbs.mjs installFrames）。
  busy() {
    for (const j of jobs.values()) if (!j.small && !j.dead && (!j.started || j.held)) return true;
    return false;
  }
  show(book, anchor) {
    for (const p of this.panes) this.clear(p);
    this.book = book;
    this.browsing = false;
    this.held = null;
    this.keep = null;
    stopFling();
    clearTimeout(this.shiftTimer);
    this.base = 0;
    this.main.scrollTop = 0;
    this.preview.scrollTop = 0;
    this.cap = this.main.clientHeight || Infinity;
    this.layout(anchor || null);
  }
  anchor(h = this.main.clientHeight) {
    if (this.single) return this.singleAnchor(h);
    if (!this.book?.pages.length || this.panes[0].starts.length !== this.book.pages.length + 1 || this.top < 1)
      return null;
    const { i, f } = at(this.panes[0].starts, this.top + h / 2);
    return { name: this.book.pages[i].name, f };
  }
  // 单文件模式下的阅读位置：视窗中心所在的页（书首也不返回 null）；f 取 keep（仍在那一页时），否则取该页在长条里"上沿对齐视窗顶部、
  // 不高于视窗的页居中"的位置。保存的位置、书签因此在退出单文件模式后、或在长条模式下打开时同样有效。
  singleAnchor(h) {
    const pages = this.book?.pages,
      starts = this.panes[0].starts;
    if (!pages?.length || starts.length !== pages.length + 1) return null;
    const page = pages[at(starts, this.top + h / 2).i];
    if (this.keep?.name === page.name) return this.keep;
    return { name: page.name, f: this.stripF(page) };
  }
  stripF(page) {
    const H = this.main.clientHeight,
      h = this.stripH(page);
    return h > H ? H / 2 / h : 0.5;
  }
  // 该页在长条里的显示高度（与 layout 的长条排版同一规则）。
  stripH(page) {
    return offsets([page], Math.max(1, this.main.clientWidth), this.fit, this.cap)[1];
  }
  // 进入 / 退出单文件模式：停在同一页。进入时取视窗中心所在的页（含页内位置，退出时没翻页就回到原处）；退出时回到该页在长条里的位置。
  setSingle(on) {
    on = !!on;
    if (this.single === on) return;
    const pages = this.book?.pages,
      starts = this.panes[0].starts;
    let anchor = null;
    if (pages?.length && starts.length === pages.length + 1) {
      if (on) {
        const { i, f } = at(starts, this.top + this.main.clientHeight / 2);
        anchor = { name: pages[i].name, f };
      } else anchor = this.anchor();
    }
    stopFling();
    this.held = null;
    clearTimeout(this.heldTimer);
    this.single = on;
    this.keep = null;
    this.main.classList.toggle('single-file', on);
    this.layout(anchor, false);
    this.paint(); // 同一帧内按新版面重画：页的位置与滚动位置一致（当前媒体按页的位置判定）
  }
  // stick：已滚到书尾时重排后仍停在书尾（单文件模式下不需要：每页的位置是确定的；进出单文件模式时也不用，要停在同一页）。
  layout(anchor = this.held ? this.held.anchor : this.anchor(), stick = !this.single) {
    const nav = this.panes[1],
      H = this.preview.clientHeight,
      main = this.main;
    // 已滚到书尾时，补齐图片尺寸后仍停在书尾，“再按一次切书”才可靠。
    const end = stick && (this.held ? this.held.end : this.top >= 1 && this.height - this.top - main.clientHeight <= 1);
    if (!H) this.browsing = false;
    // 读者正在独立浏览缩略图时，补齐图片尺寸不能把导航拉回正文。
    const navPos = this.browsing && nav.starts.length > 1 ? at(nav.starts, this.preview.scrollTop + H / 2) : null;
    main.classList.toggle('natural-size', this.single && !this.fit);
    const fold = (!this.single && this.book && this.hooks.fold?.(this.book)) || null;
    if ((fold?.sig ?? null) !== (this.folded?.sig ?? null)) this.refit(fold);
    this.folded = fold;
    for (const [k, p] of this.panes.entries()) {
      if (!k && this.single) {
        const vh = Math.max(1, main.clientHeight);
        p.starts = Array.from({ length: (this.book?.pages.length || 0) + 1 }, (_, i) => i * vh);
        this.fitWindow(p);
        continue;
      }
      p.starts = offsets(
        this.book?.pages || [],
        Math.max(1, p.el.clientWidth),
        k === 1 || this.fit,
        k ? Infinity : this.cap,
        k === 1,
      );
      if (fold) p.starts = collapse(p.starts, fold.runs, k ? FOLD_TILE_H : undefined);
      if (k) p.strip.style.height = p.starts.at(-1) + 'px';
      else {
        const pad = this.pad;
        if (pad) p.starts = p.starts.map((y) => y + pad); // 首页之前的保险区
        this.fitWindow(p);
      }
    }
    const i = anchor ? this.book?.pages.findIndex((p) => p.name === anchor.name) : -1;
    if (i >= 0) this.place({ i, f: anchor.f });
    else this.top = 0;
    if (end && i >= 0) this.top = this.height;
    this.correctedTop = this.top;
    this.viewH = main.clientHeight;
    if (navPos) this.preview.scrollTop = point(nav.starts, navPos) - H / 2;
    this.follow();
    this.schedule();
    this.hooks.laid?.();
  }
  // 重排后正文长条在 DOM 里的高度：不超过上限时就是全书（base 为 0），否则沿用当前窗口（夹在新的范围内），由随后的定位决定是否换窗。
  fitWindow(p) {
    const T = this.total();
    this.base = T <= limits.strip ? 0 : Math.min(this.base, this.last());
    this.span = Math.min(T, T - this.base, limits.strip);
    p.strip.style.height = this.span + 'px';
  }
  // 下一帧按当前锚点重排一次（多张缩略图补齐尺寸时合并）。
  relayout() {
    if (this.relaying) return;
    this.relaying = requestAnimationFrame(() => {
      this.relaying = 0;
      if (!this.book) return;
      this.layout(this.held ? this.held.anchor : this.anchor());
      this.paint(); // 同一帧内按新版面重画：不留一帧「滚动位置已更新、页面还在旧位置」
      this.hooks.measured();
    });
  }
  // 页码与整体进度，供页码浮标、工具栏和书架显示。进度按页算：首页的上沿在视窗顶及以上为 0，末页的下沿到视窗底即 1（不含保险区）。
  position() {
    const n = this.book?.pages.length || 0,
      starts = this.panes[0].starts;
    if (!n || starts.length !== n + 1) return null;
    const top = this.top,
      H = this.main.clientHeight,
      { i } = at(starts, top + H / 2),
      span = starts[n] - starts[0] - H;
    return { i, n, ratio: span > 0 ? Math.min(1, Math.max(0, (top - starts[0]) / span)) : 1 };
  }
  // 跳到页内位置 pos 时实际的落点：被折叠的页落在它所在的折叠行中央（运动器 reader/motion.mjs 的 to 也经它），其余原样。
  onRow(pos) {
    const run = !this.single && this.folded ? runAt(this.folded.runs, pos.i) : null;
    return run && run[0] !== pos.i ? { i: run[0], f: 0.5 } : pos;
  }
  // 跳到页内位置（书签、媒体、缩略图栏）：先停住拖动后的惯性。
  jump(pos) {
    stopFling();
    this.place(pos);
  }
  // 只定位、不打断惯性：补齐尺寸后的重排保持锚点也走这里，惯性在新位置上继续。
  // 单文件模式下页内位置 f 只决定落在哪一页（停在该页的上沿），带 f 的位置记为 keep，退出单文件模式时回到它。
  place(pos) {
    pos = this.onRow(pos);
    if (this.single) {
      const page = this.book?.pages[pos.i];
      if (page && pos.f != null) this.keep = { name: page.name, f: pos.f };
      this.top = this.panes[0].starts[pos.i] ?? 0;
      return;
    }
    this.top = point(this.panes[0].starts, pos) - this.main.clientHeight / 2;
  }
  // 点击缩略图栏：图片按点击处在缩略图里的位置定位；视频、音频把该文件放到阅读区中央并落焦（不选中、不播放）。
  // 有运动器（go，reader/motion.mjs 接上：go(位置, 落焦的页序号或 null)）时经它滑过去，否则直接定位。
  fromPreview(y) {
    if (!this.book) return;
    this.browsing = false;
    const pos = at(this.panes[1].starts, this.preview.scrollTop + y),
      page = this.book.pages[pos.i],
      media = !!page && pageKind(page) !== 'image',
      to = media || this.folded?.hide[pos.i] ? { i: pos.i, f: 0.5 } : pos; // 折叠块：落在对应的折叠行中央
    if (this.go) return this.go(to, media ? pos.i : null);
    this.jump(to);
    this.follow();
  }
  // 缩略图栏跟随阅读位置：视窗中心对应的位置滚到缩略图栏中央（读者正在独立浏览缩略图栏时不动）。不画视窗对应的区域。
  follow() {
    if (!this.book?.pages.length || !this.preview.clientWidth || this.browsing) return;
    const [body, nav] = this.panes,
      mid = (this.goal ?? this.top) + this.main.clientHeight / 2; // 正文在滑动时直接对准目标（goal），运动期间不逐帧跟随
    this.preview.scrollTop = point(nav.starts, at(body.starts, mid)) - this.preview.clientHeight / 2;
  }
  schedule() {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.paint();
      });
  }
  // 一段被折叠的页 [a, b)：正文里是一行折叠行（.fold-row，内容由 hooks.row 填充），缩略图栏里是一个折叠块（.fold-slot，hooks.tile），
  // 位置与段首页相同（reader/fold.mjs）。
  row(p, [a, b], base, visible) {
    let row = p.rows.get(a);
    const nav = p === this.panes[1];
    if (row && row.mvEnd !== b) {
      dropRow(row);
      row = null;
    }
    if (!row) {
      row = document.createElement('div');
      row.className = nav ? 'fold-slot' : 'fold-row';
      row.mvEnd = b;
      p.strip.append(row);
      p.rows.set(a, row);
    }
    row.style.top = p.starts[a] - base + 'px';
    row.style.height = p.starts[a + 1] - p.starts[a] + 'px';
    if (nav) this.hooks.tile?.(row, this.book, a, b, visible);
    else this.hooks.row?.(row, this.book, a, b, visible);
  }
  // 两个保险区的位置与内容（见类前的「保险区」）：只在当前窗口里放得下时显示；进入视窗、换书或过期时经 hooks.zone 重填。
  edgeZones(top, H) {
    const p = this.panes[0],
      pad = this.pad,
      book = this.book;
    for (const z of this.zones) {
      const y = z.mvWhich === 'top' ? 0 : p.starts.at(-1),
        dom = y - this.base,
        on = pad > 0 && dom >= -0.5 && dom + pad <= this.span + 0.5;
      if (!on) {
        z.hidden = true;
        z.mvShown = false;
        continue;
      }
      if (z.parentNode !== p.strip) p.strip.append(z);
      z.hidden = false;
      z.style.top = dom + 'px';
      z.style.height = pad + 'px';
      const visible = y + pad > top && y < top + H;
      if (visible && (!z.mvShown || z.mvBook !== book || z.mvStale)) {
        z.mvBook = book;
        z.mvStale = false;
        this.hooks.zone?.(z, book, z.mvWhich);
      }
      z.mvShown = visible;
    }
  }
  paint() {
    for (const [k, p] of this.panes.entries()) {
      const { el, starts, slots } = p,
        H = el.clientHeight,
        base = k ? 0 : this.base,
        top = base + el.scrollTop;
      if (!this.book?.pages.length || !H) {
        if (slots.size || p.rows.size) this.clear(p);
        if (!k) for (const z of this.zones) z.hidden = true;
        continue;
      }
      if (!k) this.edgeZones(top, H);
      // 被折叠的页按段跳过：可见范围、前后各一项都以「页或折叠行（折叠块）」为单位（unit：段内的页即段首）。
      const fold = this.folded,
        hide = fold?.hide,
        n = this.book.pages.length,
        unit = (i) => (hide?.[i] ? runAt(fold.runs, i)[0] : i);
      // 单文件模式下停在整页上时，下一页的上沿正好在视窗下缘：不算可见（不为它挂媒体源）。
      const first = unit(at(starts, top).i),
        last = unit(at(starts, top + H - (!k && this.single ? 1 : 0)).i);
      const lo = first > 0 ? unit(first - 1) : 0,
        hi = Math.min(n - 1, hide?.[last] ? runAt(fold.runs, last)[1] : last + 1);
      for (const [i, node] of slots)
        if (i < lo || i > hi || hide?.[i]) {
          release(node);
          node.remove();
          slots.delete(i);
        }
      for (const [a, row] of p.rows)
        if (a < lo || a > hi || !hide?.[a] || runAt(fold.runs, a)[0] !== a) {
          dropRow(row);
          p.rows.delete(a);
        }
      for (let i = lo; i <= hi; i++) {
        if (hide?.[i]) {
          const r = runAt(fold.runs, i);
          this.row(p, r, base, i >= first && i <= last);
          i = r[1] - 1;
          continue;
        }
        const page = this.book.pages[i];
        let node = slots.get(i);
        if (!node) {
          node = document.createElement('div');
          node.className = 'page';
          node.dataset.name = page.name;
          node.dataset.n = i + 1;
          // 缩略图栏里的图片悬停时显示文件名；视频、音频显示文件详情框（media/filecard.mjs，overview.mjs 接上），不设提示。
          if (k && pageKind(page) === 'image') node.title = shownName(page);
          p.strip.append(node);
          slots.set(i, node);
        }
        node.style.top = starts[i] - base + 'px';
        node.style.height = starts[i + 1] - starts[i] + 'px';
        const kind = pageKind(page);
        // 视频、音频页交给 media.mjs（hooks.media）：正文里是播放器，缩略图栏里是固定样式的占位；视频的占位上再叠真实画面（hooks.frame，持久化，只为可见项生成）。
        // visible：与视窗相交；只有它们持有媒体源，相邻页不预加载。
        if (kind !== 'image') {
          node.style.maxWidth =
            !k && kind === 'video' && !this.single ? videoWidth(page, el.clientWidth, this.fit, this.cap) + 'px' : '';
          this.hooks.media?.(node, this.book, page, kind, k, i >= first && i <= last);
          if (k && kind === 'video') this.hooks.frame?.(node, this.book, page, i >= first && i <= last); // 缩略图栏里的视频叠上真实画面（thumbs.mjs installFrames）
          continue;
        }
        if (!k && !this.fit && page.w && !this.single) node.style.maxWidth = page.w + 'px';
        else node.style.maxWidth = '';
        const ahead = this.up ? i < first : i > last;
        const priority = (k ? 8 : 0) + (ahead ? 2 : i < first || i > last ? 4 : 0);
        const book = this.book;
        imageJob(
          node,
          () => this.hooks.file(book, page),
          priority,
          k,
          (w, h) => {
            if (page.w === w && page.h === h) return;
            // 缩略图栏补齐的尺寸（view.mjs 已推迟到停下后才报告）：同一帧里的多张合并为一次重排。
            if (k) {
              page.w = w;
              page.h = h;
              return this.relayout();
            }
            const anchor = this.held ? this.held.anchor : this.anchor();
            page.w = w;
            page.h = h;
            this.layout(anchor);
            this.hooks.measured();
          },
          (e) => {
            node.classList.add('failed');
            node.title = shownName(page);
            node.replaceChildren(this.hooks.invalid(), midName(shownName(page)));
            this.hooks.error(e, page);
          },
          pageKey(book, page),
        );
      }
    }
  }
}
