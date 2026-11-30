import { thumbs } from '../core/store.mjs';
import { withTimeout, idle } from '../core/async.mjs';
// ---- 图片的解码与缩小放在 Worker 里（thumbworker.mjs），不占主线程：主线程解码、缩小一张漫画页要 20ms 以上，回读画布再要 10ms 左右，
// 落在滚动、拖动当中就会掉帧。shrinkOff(file, {maxW, maxH, crop, quality, blobOnly}) → {bitmap, blob, w, h, tw, th}（见 thumbworker.mjs）；
// Worker 不可用、解不了（矢量图）或 OFF_MS 内不回话时为 null，调用方退回主线程的 <img> 解码。offMain()：Worker 是否还可用。
const OFF_MS = 30000;
let worker = null,
  asked = 0;
const asks = new Map();
export const vector = (file) => file.type === 'image/svg+xml' || /\.svg$/i.test(file.name ?? '');
export const offMain = () => worker !== false;
export function shrinkOff(file, opts) {
  if (worker === false || vector(file)) return null;
  if (!worker)
    try {
      worker = new Worker(new URL('./thumbworker.mjs', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const ok = asks.get(data.id);
        asks.delete(data.id);
        if (ok) ok(data.error ? null : data);
        else data.bitmap?.close();
      };
      worker.onerror = () => {
        worker = false;
        for (const ok of asks.values()) ok(null);
        asks.clear();
      };
    } catch {
      worker = false;
      return null;
    }
  return new Promise((ok) => {
    const id = ++asked,
      timer = setTimeout(() => {
        asks.delete(id);
        ok(null);
      }, OFF_MS);
    asks.set(id, (out) => {
      clearTimeout(timer);
      ok(out);
    });
    worker.postMessage({ id, file, ...opts });
  });
}
// 缩略图只存压缩后的 WebP（默认宽 320px），不复制原图：书架瀑布流、过期书和书签都不必再读原图。
// 先在 Worker 里做；Worker 解不了的（SVG：createImageBitmap 在 Chrome 中不支持 SVG Blob）退回主线程用 <img> 解码。
export async function makeThumb(blob, { width = 320, crop = null } = {}) {
  const out = await shrinkOff(blob, { maxW: width, crop, quality: 0.82, blobOnly: true });
  if (out?.blob) return { blob: out.blob, w: out.tw, h: out.th, iw: out.w, ih: out.h };
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const sx = crop?.x ?? 0,
      sy = crop?.y ?? 0,
      sw = crop?.w ?? img.naturalWidth,
      sh = crop?.h ?? img.naturalHeight;
    const scale = Math.min(1, width / sw),
      w = Math.max(1, Math.round(sw * scale)),
      h = Math.max(1, Math.round(sh * scale));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
    return {
      blob: await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 }),
      w,
      h,
      iw: img.naturalWidth,
      ih: img.naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
// 封面 / 书签缩略图的会话缓存（getThumb）：与页面小图同一做法，按字节 LRU 封顶 THUMB_BYTES，命中时移到最近使用的一端；
// 淘汰的对象 URL 延后释放（刚设给 <img> 还没加载完的不会失效）。被淘汰的地址之后会失效：要长期持有、之后再赋给新元素的地方
// 不要自己缓存地址，每次经 getThumb 取（如 shelf/bookcover.mjs）。
let THUMB_BYTES = 48 * 1024 * 1024,
  thumbBytes = 0;
const cache = new Map(); // 键 → {out: {url,w,h}, size}
// 返回 {url,w,h}；没有缓存时为 null。对象 URL 在 forget 时释放。
export async function getThumb(key) {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit.out;
  }
  const rec = await thumbs('get', key);
  if (!rec) return null;
  const again = cache.get(key); // 同一个键并发读取时只留一份
  if (again) return again.out;
  const size = rec.blob?.size ?? 0,
    out = { url: URL.createObjectURL(rec.blob), w: rec.w, h: rec.h };
  cache.set(key, { out, size });
  thumbBytes += size;
  for (const k of cache.keys()) {
    if (thumbBytes <= THUMB_BYTES || k === key) break;
    dropThumb(k, true);
  }
  return out;
}
function dropThumb(key, later) {
  const e = cache.get(key);
  if (!e) return;
  cache.delete(key);
  thumbBytes -= e.size;
  if (later) setTimeout(URL.revokeObjectURL, 10000, e.out.url);
  else URL.revokeObjectURL(e.out.url);
}
// 缓存现状（压力测试、测试用）；limitThumbs 改上限（只给测试用，正常运行不调用）。
export const thumbCacheSize = () => ({ count: cache.size, bytes: thumbBytes, limit: THUMB_BYTES });
export function limitThumbs(bytes) {
  THUMB_BYTES = bytes;
  for (const k of [...cache.keys()]) if (thumbBytes > THUMB_BYTES) dropThumb(k, true);
}
export async function saveThumb(key, { blob, w, h }) {
  await thumbs('put', { blob, w, h }, key);
  forget(key);
}
export function forget(prefix) {
  for (const k of [...cache.keys()]) if (k === prefix || k.startsWith(prefix)) dropThumb(k, false);
}
export async function dropThumbs(bookId) {
  forget(bookId + ':');
  forgetPages(bookId + ':');
  await thumbs('delete', IDBKeyRange.bound(bookId + ':', bookId + ':\u{ffff}'));
}

// 页面小图（缩略图栏与全屏缩略图共用）：会话级内存缓存，不写 IndexedDB，关闭应用即清空。
// 每项是缩小到宽 ≤256px 的 WebP Blob（漫画页约 10–40KB），按字节 LRU 封顶 PAGE_BYTES；不缓存原尺寸位图。
// 键按页对象标识生成（同一会话里页对象在排序、刷新后保留），不依赖文件名，多文件夹的书也不会串图。
// stamp 是生成时文件的 lastModified + size；窗口重新获得焦点后（可能在别处改过文件），每项下次显示时校验一次。
const PAGE_BYTES = 64 * 1024 * 1024,
  pageIds = new WeakMap(),
  pages = new Map();
let pageBytes = 0,
  nextPage = 0,
  epoch = 0;
addEventListener('focus', () => {
  epoch++;
});
export function pageKey(book, page) {
  let id = pageIds.get(page);
  if (id == null) pageIds.set(page, (id = ++nextPage));
  return book.id + ':' + id;
}
export const fileStamp = (file) => file.lastModified + ':' + file.size;
// 命中时移到最近使用的一端；对象 URL 首次显示时才创建。
export function pageThumb(key) {
  const e = pages.get(key);
  if (!e) return null;
  pages.delete(key);
  pages.set(key, e);
  e.url ??= URL.createObjectURL(e.blob);
  return e;
}
export const hasPageThumb = (key) => pages.has(key);
export const pageStale = (e) => e.epoch !== epoch;
export function pageChecked(e) {
  e.epoch = epoch;
}
export function keepPageThumb(key, blob, w, h, stamp) {
  dropPage(key);
  pages.set(key, { blob, w, h, stamp, epoch, url: null });
  pageBytes += blob.size;
  for (const k of pages.keys()) {
    if (pageBytes <= PAGE_BYTES) break;
    dropPage(k);
  }
}
// 对象 URL 延后释放：刚设给 <img> 还没加载完的不会失效。
export function dropPage(key) {
  const e = pages.get(key);
  if (!e) return;
  pages.delete(key);
  pageBytes -= e.blob.size;
  if (e.url) setTimeout(URL.revokeObjectURL, 10000, e.url);
}
export function forgetPages(prefix) {
  for (const k of [...pages.keys()]) if (k.startsWith(prefix)) dropPage(k);
}
export const pageCacheSize = () => ({ count: pages.size, bytes: pageBytes });

// ---- 截取视频画面：视频缩略图（缩略图栏、全屏缩略图、书架封面）、书签缩略图、自定义封面共用这一份实现。
// 浏览器无法枚举关键帧，按时间点取帧，不保证恰好是关键帧。读取元数据、定位都有上限（FRAME_MS），超时按失败处理。
// 截到的画面一律是 {blob,w,h,iw,ih,dark}（定位截取的另有 at：实际时间点），可直接 saveThumb。
export const FRAME_MS = 20000;
const DARK = 16; // 画面的平均亮度（0–255）低于它算「接近纯黑」
function until(el, type, ms = FRAME_MS) {
  return new Promise((ok, no) => {
    let timer = 0;
    const off = () => {
      clearTimeout(timer);
      el.removeEventListener(type, done);
      el.removeEventListener('error', fail);
    };
    const done = () => {
        off();
        ok();
      },
      fail = () => {
        off();
        no(new DOMException('', 'EncodingError'));
      };
    timer = setTimeout(() => {
      off();
      no(new DOMException('', 'TimeoutError'));
    }, ms);
    el.addEventListener(type, done);
    el.addEventListener('error', fail);
  });
}
// 只读元数据和定位处附近的数据（对象 URL，浏览器按需读取，不整体读进内存）；没有画面的（纯音频）按播不了处理。
async function openVideo(file) {
  const el = document.createElement('video'),
    url = URL.createObjectURL(file);
  el.muted = true;
  el.preload = 'auto';
  el.playsInline = true;
  el.disableRemotePlayback = true;
  const close = () => {
    el.removeAttribute('src');
    el.load();
    URL.revokeObjectURL(url);
  };
  try {
    const meta = until(el, 'loadedmetadata');
    el.src = url;
    await meta;
    if (!el.videoWidth || !el.videoHeight) throw new DOMException('', 'EncodingError');
  } catch (e) {
    close();
    throw e;
  }
  return { el, duration: Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null, close };
}
// 把视频元素当前显示的画面缩小到宽 ≤ width 的 WebP：{blob,w,h,iw,ih,dark}。播放器里正停在该处的视频可直接截，不必再读文件。
export async function frameOf(el, { width = 320 } = {}) {
  const iw = el.videoWidth,
    ih = el.videoHeight;
  if (!iw || !ih || el.readyState < 2) throw new DOMException('No frame', 'InvalidStateError');
  const scale = Math.min(1, width / iw),
    w = Math.max(1, Math.round(iw * scale)),
    h = Math.max(1, Math.round(ih * scale));
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d').drawImage(el, 0, 0, w, h);
  const probe = new OffscreenCanvas(16, 16),
    g = probe.getContext('2d', { willReadFrequently: true });
  g.drawImage(canvas, 0, 0, 16, 16);
  const px = g.getImageData(0, 0, 16, 16).data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
  return {
    blob: await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 }),
    w,
    h,
    iw,
    ih,
    dark: sum / (px.length / 4) < DARK,
  };
}
async function grab(v, seconds, width) {
  const { el, duration: d } = v,
    s = Math.max(0, Math.min(Number.isFinite(seconds) ? seconds : 0, d ? Math.max(0, d - 0.05) : Infinity));
  const seek = until(el, 'seeked');
  el.currentTime = s;
  await seek;
  if (el.readyState < 2) await until(el, 'canplay');
  return { ...(await frameOf(el, { width })), at: s };
}
// 取 seconds 秒处的一帧：{blob,w,h,iw,ih,at,dark}。打不开、截不到都抛出（超时为 TimeoutError）。
export async function grabFrame(file, seconds, { width = 320 } = {}) {
  const v = await openVideo(file);
  try {
    return await grab(v, seconds, width);
  } finally {
    v.close();
  }
}
// 同一个文件的多个时间点一次打开截完：返回与 list 等长的数组，某个时间点截不到为 null；文件打不开、超时时抛出。
export async function grabFrames(file, list, { width = 320 } = {}) {
  const v = await openVideo(file);
  try {
    const out = [];
    for (const s of list) {
      if (!Number.isFinite(s)) {
        out.push(null);
        continue;
      }
      try {
        out.push(await grab(v, s, width));
      } catch (e) {
        if (e?.name === 'TimeoutError') throw e;
        out.push(null);
      }
    }
    return out;
  } finally {
    v.close();
  }
}
// 没有书签时的默认画面：片长约 10% 处，接近纯黑再试 30%、50%，至多三次；都接近纯黑时用第一张。时长未知时取开头。
export const POSTER = [0.1, 0.3, 0.5];
export async function posterFrame(file, { width = 320 } = {}) {
  const v = await openVideo(file);
  try {
    let first = null;
    for (const f of v.duration ? POSTER : [0]) {
      const shot = await grab(v, (v.duration ?? 0) * f, width);
      if (!shot.dark) return shot;
      first ??= shot;
    }
    return first;
  } finally {
    v.close();
  }
}
// 用哪个画面：该视频时间最早的媒体书签（{name,t}，t 为秒），没有时为 null。来源标记（src）变了就重新生成。
export function firstMark(book, page) {
  let m = null;
  for (const x of book.bookmarks || [])
    if (x && x.name === page.name && Number.isFinite(x.t) && (!m || x.t < m.t || (x.t === m.t && x.at < m.at))) m = x;
  return m;
}
export const frameSrc = (book, page) => {
  const m = firstMark(book, page);
  return m ? 'bm:' + m.id + '@' + m.t : 'auto';
};
export const frameKey = (book, page) => book.id + ':vt:' + page.name;
// 播放位置的画面（视频文件的小图跟随播放位置，见 installFrames 的 keep）：{blob,w,h,stamp,t（秒）,at（写入时间，毫秒）}。
export const posKey = (book, page) => book.id + ':vp:' + page.name;

// 视频页的缩略图（缩略图栏、全屏缩略图、画中画列表的详情框）与封面共用截帧的实现（ctx.frames）：
// - 文件的小图按优先级取：播放位置的画面（posKey，keep 写入）> 时间最早的书签的缩略图（书签模块生成，键为 ctx.marks.thumbKey；
//   书签还没有缩略图时按书签时间自己截一张）> posterFrame（片长约 10% 处）。书的封面不用播放位置的画面（get 只按书签 / 10% 处，
//   fp.src 不因播放位置失效）。
// - 截出的小图持久化在 thumbs（键 frameKey），记下生成时文件的大小 + 修改时间（stamp）和来源（src）；文件没变、来源没变就直接用。
//   本次会话第一次显示（以及窗口重新获得焦点后）只读文件信息（不读内容）校验一次；播放位置的画面同样按 stamp 校验，文件变了即删掉。
// - 播不了、没有画面的记下当时的大小 + 修改时间（page.vfail；播放器已记为播不了的 page.bad 同样对待），文件没变就不再尝试；
//   读不到（找不到、超时）不记录，只在本次会话内不再重试。
// - 截帧（打开视频文件、定位、截取）同一时间只做一个（slot），分三档排队，每次取最高档里最早的：
//   'point' 指向的（画中画列表里悬停 / 键盘选中的项的详情框，want）：立即、插队，正在播放也截；作废（signal）时没开始的丢掉；
//   'show' 可见的（缩略图栏、全屏缩略图的格子 show，书架里可见的卡片封面）：正在播放时也截，但与上一张之间至少隔 GAP 毫秒；正文在读图时让路；
//   'back' 后台补全（看不见的书的封面，shelf/covercache.mjs）：只在安静时（空闲、没有媒体在播放、正文没在读图）；轮到时不安静就不等，
//   返回 BUSY（调用方用 quiet() 等到安静再来，不占着自己的队列）。读文件、定位都有超时（FRAME_MS）。
// - 当前曲目是视频时，在暂停、切到别的曲目、卸载源之前，播放器调用 keep(播放器)：从媒体元素当前的画面直接截一张（frameOf，不读文件）
//   存为该文件播放位置的画面；同一文件两次写入至少隔 POS_EVERY 且位置变化超过 POS_MOVE 秒，接近纯黑的画面不存（保留原图）；播放过程中不定时写。
// - 小图变了（截出新的、写入播放位置的画面）在本窗口也派发 ctx.emit('thumbs', [键])，与别的窗口写入时一样，已显示的格子、详情框随之更新。
// - ctx.frames：show(格子, 书, 页, 可见)、want(书, 页, signal) → {url,w,h}|null（指向的，详情框用）、get(书, 页, {tier}) → {blob,w,h,src}|null|BUSY
//   （封面用，必要时生成）、cached(书, 页)（只取已有的，不读文件）、keep(播放器)、quiet()（等到安静）、touches(书, 页, 键数组)（这些键的变化
//   是否影响该文件的小图）、src(书, 页)、BUSY。
export const BUSY = Symbol('busy');
const GAP = 1500, // 可见的：正在播放时两张之间的间隔（毫秒）
  POS_EVERY = 30000, // 播放位置的画面：同一文件两次写入的最短间隔（毫秒）
  POS_MOVE = 5; // 播放位置的画面：两次写入之间位置至少变化（秒）
const RANK = { point: 0, show: 1, back: 2 };
export function installFrames(ctx) {
  const checked = new Set(),
    missed = new Set(),
    slots = new Set(),
    queue = new Set();
  let pumping = false;
  addEventListener('focus', () => {
    checked.clear();
  });
  const markKey = (book, m) => ctx.marks.thumbKey?.(book, m) ?? book.id + ':bm:' + m.id;
  const playing = () => (ctx.player.list() ?? []).some((p) => p.state === 'ready' && !p.el.paused);
  const reading = () => !!ctx.view.busy();
  // ---- 截帧的排程（见上）：jobs 里每项 {rank, fn, ok, no, signal}；drain 串行执行。
  const jobs = [];
  let draining = false,
    lastEnd = -Infinity,
    poke = null;
  const abortError = () => new DOMException('', 'AbortError');
  function slot(tier, fn, signal = null) {
    return new Promise((ok, no) => {
      if (signal?.aborted) return no(abortError());
      const job = { rank: RANK[tier] ?? RANK.show, fn, ok, no };
      signal?.addEventListener(
        'abort',
        () => {
          const i = jobs.indexOf(job);
          if (i < 0) return; // 已经开始的照常做完（结果持久化，下次直接用）
          jobs.splice(i, 1);
          no(abortError());
        },
        { once: true },
      );
      jobs.push(job);
      poke?.();
      drain();
    });
  }
  // 等 ms 毫秒，有新的请求进来就提前醒（指向的插队）。
  const nap = (ms) =>
    new Promise((r) => {
      const done = () => {
        clearTimeout(timer);
        if (poke === done) poke = null;
        r();
      };
      const timer = setTimeout(done, ms);
      poke = done;
    });
  // 能否开始：0 现在开始，正数为再等多少毫秒后重看，BUSY 为后台的不等。
  async function gate(job) {
    if (job.rank === RANK.point) return 0;
    await idle(1000, 100);
    if (jobs.some((j) => j.rank < job.rank)) return 1; // 等空闲期间来了更高档的
    if (job.rank === RANK.back) return playing() || reading() ? BUSY : 0;
    if (reading()) return 300;
    const rest = lastEnd + GAP - performance.now();
    return playing() && rest > 0 ? rest : 0;
  }
  async function drain() {
    if (draining) return;
    draining = true;
    try {
      while (jobs.length) {
        const job = jobs.reduce((a, b) => (b.rank < a.rank ? b : a));
        const wait = await gate(job);
        if (!jobs.includes(job)) continue; // 等待期间作废了
        if (wait === BUSY) {
          jobs.splice(jobs.indexOf(job), 1);
          job.ok(BUSY);
          continue;
        }
        if (wait > 0) {
          await nap(wait);
          continue;
        }
        jobs.splice(jobs.indexOf(job), 1);
        try {
          job.ok(await job.fn());
        } catch (e) {
          job.no(e);
        } finally {
          lastEnd = performance.now();
        }
      }
    } finally {
      draining = false;
    }
  }
  // 等到安静（空闲、没有媒体在播放、正文没在读图），后台补全在排队前调用。
  async function quiet() {
    for (;;) {
      await idle(2000, 100);
      if (!playing() && !reading()) return;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  function save(book) {
    if (!ctx.books.has(book.id)) return;
    if (book === ctx.current) ctx.view.hooks.measured();
    else ctx.safe(ctx.persist)(book);
  }
  const changed = (key) => ctx.emit('thumbs', [key]);
  // 取得（必要时生成）画面：返回所用缩略图的键，没有画面为 null，后台的轮到时不安静为 BUSY；signal 作废时抛出 AbortError。
  // pos：先看播放位置的画面（列表用；封面不用）。
  // 同一文件、同一档、同一种（没有 signal）的请求同时在途时合并：悬停、可见、封面几处先后要同一张时只查一次库、只截一次。
  const flights = new Map();
  function produce(book, page, opts = {}) {
    if (opts.signal) return produceOnce(book, page, opts); // 作废只对发起的那个有效，不合并
    const id = frameKey(book, page) + '|' + (opts.tier ?? 'show') + '|' + (opts.pos ? 1 : 0);
    let p = flights.get(id);
    if (!p) flights.set(id, (p = produceOnce(book, page, opts).finally(() => flights.delete(id))));
    return p;
  }
  async function produceOnce(book, page, { tier = 'show', signal = null, pos = false } = {}) {
    const src = frameSrc(book, page),
      m = firstMark(book, page),
      key = frameKey(book, page),
      pk = posKey(book, page);
    let file = null;
    const read = async () =>
      (file ??= await withTimeout(
        Promise.resolve().then(() => ctx.source(book, page)),
        FRAME_MS,
      ));
    if (pos) {
      const rec = await thumbs('get', pk);
      if (rec?.blob) {
        if (checked.has(pk)) return pk;
        try {
          await read();
        } catch {
          return pk; // 读不到（如过期）：用已有的
        }
        if (rec.stamp === fileStamp(file)) {
          checked.add(pk);
          return pk;
        }
        await thumbs('delete', pk); // 文件变了：播放位置的画面作废
        forget(pk);
      }
    }
    if (m && (await thumbs('get', markKey(book, m)))) return markKey(book, m);
    if (missed.has(key + '|' + src)) return null;
    if (page.vfail && checked.has(key)) return null; // 本次会话已确认过播不了
    try {
      await read();
    } catch {
      missed.add(key + '|' + src);
      return null;
    }
    const stamp = fileStamp(file),
      rec = await thumbs('get', key);
    checked.add(key);
    if (rec?.blob && rec.src === src && rec.stamp === stamp) return key;
    if (page.vfail === stamp || page.bad === stamp) {
      if (page.vfail !== stamp) {
        page.vfail = stamp;
        save(book);
      }
      return null;
    }
    if (signal?.aborted) throw abortError();
    return slot(
      tier,
      async () => {
        if (!ctx.books.has(book.id)) return null;
        const done = await thumbs('get', key); // 排队期间别的请求已经截好
        if (done?.blob && done.src === src && done.stamp === stamp) return key;
        try {
          const shot = m ? await grabFrame(file, m.t) : await posterFrame(file);
          await thumbs('put', { blob: shot.blob, w: shot.w, h: shot.h, stamp, src }, key);
          forget(key);
          if (page.vfail) {
            delete page.vfail;
            save(book);
          }
          changed(key);
          return key;
        } catch (e) {
          if (e?.name === 'TimeoutError') {
            missed.add(key + '|' + src);
            return null;
          }
          page.vfail = stamp;
          save(book);
          return null;
        }
      },
      signal,
    );
  }
  // 已有的画面（不读文件、不生成；画中画开着时页内占位、详情框先用）：{url,w,h}，没有为 null。
  async function cached(book, page) {
    const m = firstMark(book, page);
    return (
      (await getThumb(posKey(book, page))) ||
      (m && (await getThumb(markKey(book, m)))) ||
      (await getThumb(frameKey(book, page)))
    );
  }
  // 封面用：{blob,w,h,src}，没有画面为 null，后台的轮到时不安静为 BUSY。不用播放位置的画面。
  async function get(book, page, { tier = 'show' } = {}) {
    const key = await produce(book, page, { tier });
    if (key === BUSY) return BUSY;
    if (!key) return null;
    const rec = await thumbs('get', key);
    return rec?.blob ? { blob: rec.blob, w: rec.w, h: rec.h, src: frameSrc(book, page) } : null;
  }
  // 指向的（详情框）：{url,w,h}，没有画面为 null；signal 作废时没开始的请求丢掉（AbortError）。
  async function want(book, page, signal = null) {
    const key = await produce(book, page, { tier: 'point', signal, pos: true });
    return key && key !== BUSY ? getThumb(key) : null;
  }
  // 这些键的变化是否影响该文件的小图。
  const touches = (book, page, keys) =>
    keys.some((k) => k === frameKey(book, page) || k === posKey(book, page) || k.startsWith(book.id + ':bm:'));
  // ---- 播放位置的画面（见上）：posAt 记着各文件最近一次写入 {at, t}（本窗口），不必每次读记录。
  const posAt = new Map();
  const soon = (last, at, t) => !!last && (at - last.at < POS_EVERY || Math.abs(t - last.t) <= POS_MOVE);
  function keep(p) {
    const el = p?.el;
    if (p?.kind !== 'video' || p.state !== 'ready' || !p.stamp || !el || el.ended || el.readyState < 2) return;
    const { book, page, stamp } = p,
      t = el.currentTime,
      at = Date.now(),
      pk = posKey(book, page);
    if (!ctx.books.has(book.id) || !Number.isFinite(t) || soon(posAt.get(pk), at, t)) return;
    // frameOf 在调用时同步画下当前画面（之后卸载源也不影响），压缩在后面异步完成。
    frameOf(el)
      .then(async (shot) => {
        if (shot.dark) return; // 接近纯黑：保留原图
        const rec = await thumbs('get', pk);
        if (rec?.blob && rec.stamp === stamp && soon(rec, at, t)) {
          posAt.set(pk, { at: rec.at, t: rec.t });
          return;
        }
        if (!ctx.books.has(book.id)) return;
        await thumbs('put', { blob: shot.blob, w: shot.w, h: shot.h, stamp, t, at }, pk);
        posAt.set(pk, { at, t });
        forget(pk);
        checked.add(pk);
        changed(pk);
      })
      .catch(() => {});
  }
  function put(slot, th) {
    const tile = slot.querySelector('.mv-tile');
    if (!tile) return;
    let img = tile.querySelector(':scope>img.mv-frame');
    if (!img) {
      img = new Image();
      img.className = 'mv-frame';
      img.alt = '';
      img.draggable = false;
      img.decoding = 'async';
      tile.prepend(img);
    }
    if (img.src !== th.url) img.src = th.url;
    tile.classList.add('framed');
  }
  function clear(slot) {
    slot.querySelector('.mv-tile>img.mv-frame')?.remove();
    slot.querySelector('.mv-tile')?.classList.remove('framed');
  }
  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      for (;;) {
        for (const s of queue) if (!s.slot.isConnected || s.slot._vf !== s) queue.delete(s);
        const s = [...queue].find((s) => s.visible);
        if (!s) break;
        queue.delete(s);
        const key = await produce(s.book, s.page, { tier: 'show', pos: true }).catch(() => null);
        if (s.slot._vf !== s) continue;
        const th = key && (await getThumb(key).catch(() => null));
        if (s.slot._vf !== s) continue;
        if (th) {
          put(s.slot, th);
          s.state = 'shown';
        } else {
          clear(s.slot);
          s.state = 'none';
        }
      }
    } finally {
      pumping = false;
    }
  }
  // slot：含 .mv-tile 占位的元素；visible：与视窗相交。每次重画都可以调用，来源没变时不做任何事。
  function show(slot, book, page, visible) {
    const src = frameSrc(book, page);
    let s = slot._vf;
    if (
      s &&
      s.book === book &&
      s.page === page &&
      s.src === src &&
      (s.state !== 'shown' || slot.querySelector('.mv-tile.framed'))
    ) {
      s.visible = visible;
      if (visible && s.state === 'wait') {
        queue.add(s);
        pump();
      }
      return;
    }
    const old = slot._vf;
    s = slot._vf = { slot, book, page, src, visible, state: 'load' };
    slots.add(slot);
    // 同一个文件换了小图（播放位置、书签）时先留着原来的画面，新的到了再换，不闪成占位。
    if (!old || old.book !== book || old.page !== page) clear(slot);
    (async () => {
      const m = firstMark(book, page),
        key = frameKey(book, page),
        pk = posKey(book, page);
      let th = null,
        fresh = false;
      if ((await thumbs('get', pk))?.blob) {
        th = await getThumb(pk);
        fresh = !!th && checked.has(pk);
      }
      if (!th && m) {
        th = await getThumb(markKey(book, m));
        fresh = !!th;
      }
      if (!th) {
        const rec = await thumbs('get', key);
        if (rec?.blob && rec.src === src) {
          th = await getThumb(key);
          fresh = checked.has(key);
        }
      }
      if (slot._vf !== s) return;
      if (th) put(slot, th);
      else if (page.vfail && checked.has(key)) clear(slot);
      if (fresh || (!th && page.vfail && checked.has(key))) {
        s.state = th ? 'shown' : 'none';
        return;
      }
      s.state = 'wait';
      if (s.visible) {
        queue.add(s);
        pump();
      }
    })().catch((e) => console.warn(e));
  }
  // 书签变化、小图变了（本窗口或别的窗口）：重新确定受影响的格子。
  function again(test) {
    for (const slot of [...slots]) {
      if (!slot.isConnected) {
        slots.delete(slot);
        continue;
      }
      const s = slot._vf;
      if (s && test(s)) {
        slot._vf = { ...s, src: null }; // 来源作废：show 重新取，原来的画面留到新的到来
        show(slot, s.book, s.page, s.visible);
      }
    }
  }
  ctx.on('marks', (book) => again((s) => s.book === book));
  ctx.on('thumbs', (keys) => again((s) => touches(s.book, s.page, keys)));
  ctx.frames = { show, want, get, cached, keep, quiet, touches, src: frameSrc, BUSY };
  ctx.view.hooks.frame = show;
}
