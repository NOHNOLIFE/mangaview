import { storage } from '../core/store.ts';
import { withTimeout, idle } from '../core/async.ts';
import { getThumb, forget } from './thumbs.ts';
import { FRAME_MS, grabFrame, posterFrame } from './grab.ts';
import { origin } from '../core/virtual.ts';
import type { Book, MediaBookmark, Page, ThumbRecord } from '../types/model.ts';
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
}
type ProduceResult = string | null | typeof BUSY;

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
const frameSrc = (book: Book, page: Page): string => {
  const m = firstMark(book, page);
  return m ? 'bm:' + m.id + '@' + m.t : Number.isFinite(page.a) ? 'auto@' + page.a : 'auto';
};
// 虚拟书里整文件媒体复用原页键，避免重复截帧；带范围的独立成键。
export const frameKey = (book: Book, page: Page): string => {
  const o = page.ref && !Number.isFinite(page.a) && origin(page);
  return o ? o.book.id + ':vt:' + o.page.name : book.id + ':vt:' + page.name;
};
// 已废弃的播放位置封面缓存键，启动空闲后清理。
const isPosKey = (key: string): boolean => key.slice(key.indexOf(':') + 1).startsWith('vp:');

// 视频封面/缩略图调度（ctx.frames）：定型后不再随播放位置或新增书签变化，截帧按 point/show/back 三档串行排队。
export const BUSY = Symbol('busy');
const GAP = 1500; // 可见的：正在播放时两张之间的间隔（毫秒）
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
  // 异步空档后若安静立即返回，供后台补全在排队前避让前台播放与读图。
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
  // 无 signal 的同文件同档请求在途时合并，避免多处同时要同一张时重复查库截帧
  const flights = new Map<string, Promise<ProduceResult>>();
  function produce(book: Book, page: Page, opts: ProduceOptions = {}): Promise<ProduceResult> {
    if (opts.signal) return produceOnce(book, page, opts); // 作废只影响当前调用方，不合并
    const id = frameKey(book, page) + '|' + (opts.tier ?? 'show');
    let p = flights.get(id);
    if (!p) flights.set(id, (p = produceOnce(book, page, opts).finally(() => flights.delete(id))));
    return p;
  }
  // 无 stamp 视为已定型，之后只允许手动「设置为视频的图」替换。
  const fixed = (rec: ThumbRecord | undefined): boolean => !!rec?.blob && rec.stamp == null;
  async function store(key: string, rec: ThumbRecord): Promise<void> {
    await storage().thumbs.put(key, rec);
    forget(key);
    changed(key);
  }
  async function produceOnce(
    book: Book,
    page: Page,
    { tier = 'show', signal = null }: ProduceOptions = {},
  ): Promise<ProduceResult> {
    const src = frameSrc(book, page),
      m = firstMark(book, page),
      key = frameKey(book, page),
      old = await storage().thumbs.get(key);
    if (fixed(old)) return key;
    const had = old?.blob ? key : null; // 旧版本的记录：重新定不了就沿用它
    if (old?.blob && old.src === src) {
      // 旧记录的来源与现行规则相同：去掉 stamp 定下来（不读文件）
      if (ctx.books.has(book.id)) await store(key, { blob: old.blob, w: old.w, h: old.h, src });
      return key;
    }
    // 最早的书签已有缩略图：直接用它（不读文件）
    const bm = m ? await storage().thumbs.get(markKey(book, m)) : undefined;
    if (bm?.blob) {
      if (!ctx.books.has(book.id)) return had;
      if (!fixed(await storage().thumbs.get(key))) await store(key, { blob: bm.blob, w: bm.w, h: bm.h, src });
      return key;
    }
    if (missed.has(key + '|' + src)) return had;
    if (page.vfail && checked.has(key)) return had; // 本次会话已确认过播不了
    // 只取资源（stamp 等元数据，不读内容、不建对象 URL）；截取时 grabFrame 才 url()，关闭时 release()。
    let f: MediaResource;
    try {
      f = await withTimeout(
        Promise.resolve().then(() => ctx.resolver.openMedia(book, page)),
        FRAME_MS,
      );
    } catch {
      missed.add(key + '|' + src);
      return had;
    }
    const stamp = f.stamp;
    checked.add(key);
    if (page.vfail === stamp || page.bad === stamp) {
      if (page.vfail !== stamp) {
        page.vfail = stamp;
        save(book);
      }
      return had;
    }
    if (signal?.aborted) throw abortError();
    return slot<string | null>(
      tier,
      async () => {
        if (!ctx.books.has(book.id)) return null;
        if (fixed(await storage().thumbs.get(key))) return key; // 排队期间别的请求已经定下
        try {
          const shot = m
            ? await grabFrame(f, m.t)
            : Number.isFinite(page.a)
              ? await grabFrame(f, page.a!)
              : await posterFrame(f);
          // 截取期间设置了视频的图、书被删除：不写
          if (fixed(await storage().thumbs.get(key))) return key;
          if (!ctx.books.has(book.id)) return null;
          await store(key, { blob: shot.blob, w: shot.w, h: shot.h, src });
          if (page.vfail) {
            delete page.vfail;
            save(book);
          }
          return key;
        } catch (e) {
          if ((e as { name?: unknown } | null)?.name === 'TimeoutError') {
            missed.add(key + '|' + src);
            return had;
          }
          page.vfail = stamp;
          save(book);
          return had;
        }
      },
      signal,
    );
  }
  // 尚无视频图时借用最早书签的缩略图占位。
  async function cached(book: Book, page: Page): Promise<ThumbView | null> {
    const m = firstMark(book, page);
    return (await getThumb(frameKey(book, page))) || (m && (await getThumb(markKey(book, m)))) || null;
  }
  async function get(
    book: Book,
    page: Page,
    { tier = 'show' }: { tier?: FrameTier } = {},
  ): Promise<FrameBlob | null | typeof BUSY> {
    const key = await produce(book, page, { tier });
    if (key === BUSY) return BUSY;
    if (!key) return null;
    const rec = await storage().thumbs.get(key);
    return rec?.blob ? { blob: rec.blob, w: rec.w, h: rec.h, src: rec.src ?? frameSrc(book, page) } : null;
  }
  async function want(book: Book, page: Page, signal: AbortSignal | null = null): Promise<ThumbView | null> {
    const key = await produce(book, page, { tier: 'point', signal });
    return key && key !== BUSY ? getThumb(key) : null;
  }
  const touches = (book: Book, page: Page, keys: readonly string[]): boolean => keys.includes(frameKey(book, page));
  // 启动空闲后借 disk.turn() 清理已废弃的 vp: 播放位置缓存键（只列键不读内容，多窗口互斥）。
  setTimeout(async () => {
    try {
      await idle(5000, 1000);
      await ctx.disk.turn();
      for (const k of await storage().thumbs.getAllKeys())
        if (isPosKey(k)) {
          await storage().thumbs.delete(k);
          forget(k);
        }
    } catch (e) {
      console.warn(e);
    }
  }, 3000);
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
        const key = await produce(s.book, s.page, { tier: 'show' }).catch(() => null);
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
  function show(slot: FrameSlotEl, book: Book, page: Page, visible: boolean): void {
    const src = frameKey(book, page);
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
    // 同一个文件换了图（设置为视频的图）时先留着原来的画面，新的到了再换，不闪成占位。
    if (!old || old.book !== book || old.page !== page) clear(slot);
    (async () => {
      const m = firstMark(book, page),
        key = src,
        rec = await storage().thumbs.get(key);
      let th: ThumbView | null = null;
      if (rec?.blob) th = await getThumb(key);
      // 还没有视频的图：先显示最早的书签的缩略图（随后复制成视频的图）
      if (!th && m) th = await getThumb(markKey(book, m));
      if (slot._vf !== s) return;
      if (th) put(slot, th);
      else if (page.vfail && checked.has(key)) clear(slot);
      if (fixed(rec) || (!th && page.vfail && checked.has(key))) {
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
  ctx.on('thumbs', (keys) => again((s) => touches(s.book, s.page, keys)));
  ctx.frames = { show, want, get, cached, quiet, touches, BUSY };
  ctx.view.hooks.frame = show;
}
