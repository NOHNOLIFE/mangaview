import { storage } from '../core/store.ts';
import { withTimeout, idle } from '../core/async.ts';
import { getThumb, forget } from './thumbs.ts';
import { FRAME_MS, frameOf, grabFrame, posterFrame } from './grab.ts';
import { origin } from '../core/virtual.ts';
import type { Book, MediaBookmark, Page } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaResource } from '../types/provider.ts';
import type { FrameBlob, FramePlayerLike, FrameTier, ThumbView } from './types.ts';

type FrameSlotEl = Element & { _vf?: FrameSlotState };
interface FrameSlotState {
  slot: FrameSlotEl;
  book: Book;
  page: Page;
  src: string | null;
  visible: boolean;
  state: 'load' | 'wait' | 'shown' | 'none';
}
interface FrameJob<T = unknown> {
  rank: number;
  fn: () => Promise<T>;
  ok: (value: T | typeof BUSY) => void;
  no: (reason: unknown) => void;
}
interface ProduceOptions {
  tier?: FrameTier;
  signal?: AbortSignal | null;
  pos?: boolean;
}
interface PosStamp {
  at?: number;
  t?: number;
}
type ProduceResult = string | null | typeof BUSY;

// 视频画面的小图与调度（ctx.frames）：截取本身在 grab.ts，缓存与存取在 thumbs.ts。
// 用哪个画面：该视频时间最早的媒体书签（{page,t}，t 为秒），没有时为 null。来源标记（src）变了就重新生成。
function firstMark(book: Book, page: Page): MediaBookmark | null {
  let m: MediaBookmark | null = null;
  for (const x of book.bookmarks || [])
    if (
      x &&
      x.page === page.name &&
      Number.isFinite(x.t) &&
      (!m || x.t! < m.t || (x.t === m.t && x.created < m.created))
    )
      m = x as MediaBookmark;
  return m;
}
// 虚拟书里带时间范围的媒体（core/virtual.ts）的画面取范围起点（a）处，来源标记里带上它；
const frameSrc = (book: Book, page: Page): string => {
  const m = firstMark(book, page);
  return m ? 'bm:' + m.id + '@' + m.t : Number.isFinite(page.a) ? 'auto@' + page.a : 'auto';
};
// 虚拟书里整个文件的媒体用原页的键（同一个文件只截一次），带范围的用虚拟书自己的键。
const frameKey = (book: Book, page: Page): string => {
  const o = page.ref && !Number.isFinite(page.a) && origin(page);
  return o ? o.book.id + ':vt:' + o.page.name : book.id + ':vt:' + page.name;
};
// 播放位置的画面（视频文件的小图跟随播放位置，见 installFrames 的 keep）：{blob,w,h,stamp,t（秒）,at（写入时间，毫秒）}。
const posKey = (book: Book, page: Page): string => book.id + ':vp:' + page.name;

// 视频页的缩略图（缩略图栏、全屏缩略图、播放器面板的列表的详情框）与封面共用截帧的实现（ctx.frames）：
// - 文件的小图按优先级取：播放位置的画面（posKey，keep 写入）> 时间最早的书签的缩略图（书签模块生成，键为 ctx.marks.thumbKey；
//   书签还没有缩略图时按书签时间自己截一张）> posterFrame（片长约 10% 处；虚拟书里带时间范围的页取范围起点 a 处）。书的封面不用播放位置的画面（get 只按书签 / 10% 处，
//   fp.src 不因播放位置失效）。
// - 截出的小图持久化在 thumbs（键 frameKey），记下生成时文件的大小 + 修改时间（stamp）和来源（src）；文件没变、来源没变就直接用。
//   本次会话第一次显示（以及窗口重新获得焦点后）只读文件信息（不读内容）校验一次；播放位置的画面同样按 stamp 校验，文件变了即删掉。
// - 播不了、没有画面的记下当时的大小 + 修改时间（page.vfail；播放器已记为播不了的 page.bad 同样对待），文件没变就不再尝试；
//   读不到（找不到、超时）不记录，只在本次会话内不再重试。
// - 截帧（打开视频文件、定位、截取）同一时间只做一个（slot），分三档排队，每次取最高档里最早的：
//   'point' 指向的（播放器面板的列表里悬停 / 键盘选中的项的详情框，want）：立即、插队，正在播放也截；作废（signal）时没开始的丢掉；
//   'show' 可见的（缩略图栏、全屏缩略图的格子 show，书架里可见的卡片封面）：正在播放时也截，但与上一张之间至少隔 GAP 毫秒；正文在读图时让路；
//   'back' 后台补全（看不见的书的封面，shelf/covercache.ts）：只在安静时（空闲、没有媒体在播放、正文没在读图）；轮到时不安静就不等，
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
const RANK: Record<FrameTier, number> = { point: 0, show: 1, back: 2 };
export function installFrames(ctx: Ctx): void {
  const checked = new Set<string>(),
    missed = new Set<string>(),
    slots = new Set<FrameSlotEl>(),
    queue = new Set<FrameSlotState>();
  let pumping = false;
  addEventListener('focus', () => {
    checked.clear();
  });
  const markKey = (book: Book, m: MediaBookmark): string =>
    (ctx.marks.thumbKey?.(book, m) as string | undefined) ?? book.id + ':bm:' + m.id;
  const playing = (): boolean =>
    ((ctx.player.list() ?? []) as FramePlayerLike[]).some((p) => p.state === 'ready' && !p.el?.paused);
  const reading = (): boolean => !!ctx.view.busy();
  // ---- 截帧的排程（见上）：jobs 里每项 {rank, fn, ok, no, signal}；drain 串行执行。
  const jobs: FrameJob[] = [];
  let draining = false,
    lastEnd = -Infinity,
    poke: (() => void) | null = null;
  const abortError = (): DOMException => new DOMException('', 'AbortError');
  function slot<T>(tier: FrameTier, fn: () => Promise<T>, signal: AbortSignal | null = null): Promise<T | typeof BUSY> {
    return new Promise((ok, no) => {
      if (signal?.aborted) return no(abortError());
      const job: FrameJob = {
        rank: RANK[tier] ?? RANK.show,
        fn,
        ok: ok as (value: unknown) => void,
        no,
      };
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
  const nap = (ms: number): Promise<void> =>
    new Promise<void>((r) => {
      const done = (): void => {
        clearTimeout(timer);
        if (poke === done) poke = null;
        r();
      };
      const timer = setTimeout(done, ms);
      poke = done;
    });
  // 能否开始：0 现在开始，正数为再等多少毫秒后重看，BUSY 为后台的不等。
  async function gate(job: FrameJob): Promise<number | typeof BUSY> {
    if (job.rank === RANK.point) return 0;
    await idle(1000, 100);
    if (jobs.some((j) => j.rank < job.rank)) return 1; // 等空闲期间来了更高档的
    if (job.rank === RANK.back) return playing() || reading() ? BUSY : 0;
    if (reading()) return 300;
    const rest = lastEnd + GAP - performance.now();
    return playing() && rest > 0 ? rest : 0;
  }
  async function drain(): Promise<void> {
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
  async function quiet(): Promise<void> {
    for (;;) {
      await idle(2000, 100);
      if (!playing() && !reading()) return;
      await new Promise<void>((r) => setTimeout(r, 800));
    }
  }
  function save(book: Book): void {
    if (!ctx.books.has(book.id)) return;
    if (book === ctx.current) ctx.view.hooks.measured?.();
    else ctx.safe(ctx.persist)(book);
  }
  const changed = (key: string): void => ctx.emit('thumbs', [key]);
  // 取得（必要时生成）画面：返回所用缩略图的键，没有画面为 null，后台的轮到时不安静为 BUSY；signal 作废时抛出 AbortError。
  // pos：先看播放位置的画面（列表用；封面不用）。
  // 同一文件、同一档、同一种（没有 signal）的请求同时在途时合并：悬停、可见、封面几处先后要同一张时只查一次库、只截一次。
  const flights = new Map<string, Promise<ProduceResult>>();
  function produce(book: Book, page: Page, opts: ProduceOptions = {}): Promise<ProduceResult> {
    if (opts.signal) return produceOnce(book, page, opts); // 作废只对发起的那个有效，不合并
    const id = frameKey(book, page) + '|' + (opts.tier ?? 'show') + '|' + (opts.pos ? 1 : 0);
    let p = flights.get(id);
    if (!p) flights.set(id, (p = produceOnce(book, page, opts).finally(() => flights.delete(id))));
    return p;
  }
  async function produceOnce(
    book: Book,
    page: Page,
    { tier = 'show', signal = null, pos = false }: ProduceOptions = {},
  ): Promise<ProduceResult> {
    const src = frameSrc(book, page),
      m = firstMark(book, page),
      key = frameKey(book, page),
      pk = posKey(book, page);
    // 只取资源（stamp 等元数据，不读内容、不建对象 URL）；截取时 grabFrame 才 url()，关闭时 release()。
    const opened: MediaResource[] = []; // 数组而非 let：闭包里的赋值 TS 不会收窄；最多一个
    const read = async (): Promise<MediaResource> => {
      if (!opened.length)
        opened.push(
          await withTimeout(
            Promise.resolve().then(() => ctx.resolver.openMedia(book, page)),
            FRAME_MS,
          ),
        );
      return opened[0];
    };
    if (pos) {
      const rec = await storage().thumbs.get(pk);
      if (rec?.blob) {
        if (checked.has(pk)) return pk;
        let f: MediaResource;
        try {
          f = await read();
        } catch {
          return pk; // 读不到（如过期）：用已有的
        }
        if (rec.stamp === f.stamp) {
          checked.add(pk);
          return pk;
        }
        await storage().thumbs.delete(pk); // 文件变了：播放位置的画面作废
        forget(pk);
      }
    }
    if (m && (await storage().thumbs.get(markKey(book, m)))) return markKey(book, m);
    if (missed.has(key + '|' + src)) return null;
    if (page.vfail && checked.has(key)) return null; // 本次会话已确认过播不了
    let f: MediaResource;
    try {
      f = await read();
    } catch {
      missed.add(key + '|' + src);
      return null;
    }
    const stamp = f.stamp,
      rec = await storage().thumbs.get(key);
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
    return slot<string | null>(
      tier,
      async () => {
        if (!ctx.books.has(book.id)) return null;
        const done = await storage().thumbs.get(key); // 排队期间别的请求已经截好
        if (done?.blob && done.src === src && done.stamp === stamp) return key;
        try {
          const shot = m
            ? await grabFrame(f, m.t)
            : Number.isFinite(page.a)
              ? await grabFrame(f, page.a!)
              : await posterFrame(f);
          await storage().thumbs.put(key, { blob: shot.blob, w: shot.w, h: shot.h, stamp, src });
          forget(key);
          if (page.vfail) {
            delete page.vfail;
            save(book);
          }
          changed(key);
          return key;
        } catch (e) {
          if ((e as { name?: unknown } | null)?.name === 'TimeoutError') {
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
  // 已有的画面（不读文件、不生成；播放器面板开着时页内占位、详情框先用）：{url,w,h}，没有为 null。
  async function cached(book: Book, page: Page): Promise<ThumbView | null> {
    const m = firstMark(book, page);
    return (
      (await getThumb(posKey(book, page))) ||
      (m && (await getThumb(markKey(book, m)))) ||
      (await getThumb(frameKey(book, page)))
    );
  }
  // 封面用：{blob,w,h,src}，没有画面为 null，后台的轮到时不安静为 BUSY。不用播放位置的画面。
  async function get(
    book: Book,
    page: Page,
    { tier = 'show' }: { tier?: FrameTier } = {},
  ): Promise<FrameBlob | null | typeof BUSY> {
    const key = await produce(book, page, { tier });
    if (key === BUSY) return BUSY;
    if (!key) return null;
    const rec = await storage().thumbs.get(key);
    return rec?.blob ? { blob: rec.blob, w: rec.w, h: rec.h, src: frameSrc(book, page) } : null;
  }
  // 指向的（详情框）：{url,w,h}，没有画面为 null；signal 作废时没开始的请求丢掉（AbortError）。
  async function want(book: Book, page: Page, signal: AbortSignal | null = null): Promise<ThumbView | null> {
    const key = await produce(book, page, { tier: 'point', signal, pos: true });
    return key && key !== BUSY ? getThumb(key) : null;
  }
  // 这些键的变化是否影响该文件的小图。
  const touches = (book: Book, page: Page, keys: readonly string[]): boolean =>
    keys.some((k) => k === frameKey(book, page) || k === posKey(book, page) || k.startsWith(book.id + ':bm:'));
  // ---- 播放位置的画面（见上）：posAt 记着各文件最近一次写入 {at, t}（本窗口），不必每次读记录。
  const posAt = new Map<string, PosStamp>();
  const soon = (last: PosStamp | undefined, at: number, t: number): boolean =>
    !!last && ((last.at != null && at - last.at < POS_EVERY) || (last.t != null && Math.abs(t - last.t) <= POS_MOVE));
  function keep(p: FramePlayerLike | null | undefined): void {
    const el = p?.el;
    if (p?.kind !== 'video' || p.state !== 'ready' || !p.stamp || !el || el.ended || el.readyState < 2) return;
    const { book, page, stamp } = p,
      t = el.currentTime,
      at = Date.now(),
      pk = posKey(book, page);
    if (!ctx.books.has(book.id) || !Number.isFinite(t) || soon(posAt.get(pk), at, t)) return;
    // frameOf 在调用时同步画下当前画面（之后卸载源也不影响），压缩在后面异步完成。
    frameOf(el as HTMLVideoElement)
      .then(async (shot) => {
        if (shot.dark) return; // 接近纯黑：保留原图
        const rec = await storage().thumbs.get(pk);
        if (rec?.blob && rec.stamp === stamp && soon(rec, at, t)) {
          posAt.set(pk, { at: rec.at, t: rec.t });
          return;
        }
        if (!ctx.books.has(book.id)) return;
        await storage().thumbs.put(pk, { blob: shot.blob, w: shot.w, h: shot.h, stamp, t, at });
        posAt.set(pk, { at, t });
        forget(pk);
        checked.add(pk);
        changed(pk);
      })
      .catch(() => {});
  }
  function put(slot: FrameSlotEl, th: ThumbView): void {
    const tile = slot.querySelector('.mv-tile');
    if (!tile) return;
    let img = tile.querySelector<HTMLImageElement>(':scope>img.mv-frame');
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
  function clear(slot: FrameSlotEl): void {
    slot.querySelector('.mv-tile>img.mv-frame')?.remove();
    slot.querySelector('.mv-tile')?.classList.remove('framed');
  }
  async function pump(): Promise<void> {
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
        const th = key && key !== BUSY ? await getThumb(key).catch(() => null) : null;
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
  function show(slot: FrameSlotEl, book: Book, page: Page, visible: boolean): void {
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
      let th: ThumbView | null = null,
        fresh = false;
      if ((await storage().thumbs.get(pk))?.blob) {
        th = await getThumb(pk);
        fresh = !!th && checked.has(pk);
      }
      if (!th && m) {
        th = await getThumb(markKey(book, m));
        fresh = !!th;
      }
      if (!th) {
        const rec = await storage().thumbs.get(key);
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
  function again(test: (s: FrameSlotState) => boolean): void {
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
