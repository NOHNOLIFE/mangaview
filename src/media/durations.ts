// 合并进度条（media/merge.ts）要用的各项时长：已知的直接用，未知的按需读取。
// - 来源：页记录里的时长 page.d（播放器读到元数据时记下，player.ts；这里读到的也记在这里），文件没变就不再读。
//   按开发文档 guide/performance.md，要打开文件才知道的结果记入页记录，随书目保存（也就随备份导出，与帧尺寸等同样处理），不另建存储；
//   文件变了由播放器下次挂源时读到的新时长覆盖（不为检查变化另读文件）。
// - 读取只在合并进度条开着、且播放器面板开着时进行（merge.ts 决定，need / stop）：逐个串行（同一时间只打开一个文件），
//   取文件（ctx.source，限时 limits.read）后用一个不在文档里的静音媒体元素（preload=metadata）只读元数据，读完即释放源与对象 URL；
//   两个文件之间稍停（GAP），不与正文读图、播放抢硬盘。顺序从当前曲目附近开始向两边扩展（need 的 center）。
// - 读不出时长的（打不开、超时、时长不是有限数）本次会话记为未知，不反复重试；播不了的（playable：页上记着播不了的、本次会话打不开的）不读。
// - 读到的时长去抖后保存（当前书经 ctx.view.hooks.measured，别的书经 ctx.persist）。
// - 打开文件读元数据的底层是 openmedia.ts（悬停预览取帧共用）；别处顺手读到的时长经 noteDuration（ctx.media.noteDuration）记入页记录。
// 接口（merge.ts 用）：durations(ctx, {changed, playable?}) → {known(页) → 秒 | null, need([{book, page}], center), stop(), busy()}；
// changed() 在读到一个时长（或确定读不出）之后调用。
import type { Book, Page, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaFileRef } from './types.ts';
import { withTimeout } from '../core/async.ts';
import { openMedia } from '../ui/openmedia.ts';
import { pageKind } from '../core/model.ts';
import { limits } from '../reader/limits.ts';

export interface DurationsOptions {
  changed?: () => void;
  playable?: (page: Page) => boolean;
}
export interface DurationsApi {
  known(page: Page | null | undefined): Seconds | null;
  need(list: readonly MediaFileRef[], center?: number): void;
  stop(): void;
  busy(): boolean;
}

const META = 15000, // 读元数据的上限（毫秒）
  GAP = 40, // 两个文件之间的间隔（毫秒）
  SAVE_AFTER = 1500; // 读到时长后多久保存书目

// 时长已知（有限的正数）时为秒，否则为 null。
const knownLength = (page: Page | null | undefined): Seconds | null =>
  typeof page?.d === 'number' && Number.isFinite(page.d) && page.d > 0 ? page.d : null;

// 只读元数据：读完即释放（openmedia.ts）。
async function probe(file: File, kind: string): Promise<Seconds | null> {
  const h = (await (openMedia as unknown as (f: File, k: string, o: { ms: number }) => Promise<unknown>)(file, kind, {
    ms: META,
  })) as { duration: Seconds | null; close(): void };
  h.close();
  return h.duration;
}

// 读到的时长去抖后保存（当前书经 ctx.view.hooks.measured，别的书经 ctx.persist）。
const dirty = new Set<Book>();
let saveTimer = 0;
function save(ctx: Ctx, book: Book): void {
  dirty.add(book);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    for (const b of dirty)
      if (ctx.books?.get?.(b.id) === b) {
        if (b === ctx.current) ctx.view.hooks.measured?.();
        else ctx.safe(ctx.persist)(b);
      }
    dirty.clear();
  }, SAVE_AFTER);
}
// 别处打开文件时顺手读到的时长（悬停预览取帧等，ctx.media.noteDuration）：页上还没有时记下并保存；记下了返回 true。
export function noteDuration(ctx: Ctx, book: Book, page: Page, d: Seconds): boolean {
  if (knownLength(page) != null || !(Number.isFinite(d) && d > 0)) return false;
  page.d = d;
  save(ctx, book);
  return true;
}

export function durations(
  ctx: Ctx,
  { changed = () => {}, playable = (page: Page) => !page.bad }: DurationsOptions = {},
): DurationsApi {
  const failed = new WeakSet<Page>(); // 本次会话读不出时长的页
  let queue: MediaFileRef[] = [],
    running = false;
  async function read(book: Book, page: Page): Promise<Seconds | null> {
    const have = knownLength(page);
    if (have != null || failed.has(page) || !playable(page)) return have;
    let d: Seconds | null = null;
    try {
      const file = await withTimeout(
        Promise.resolve().then(() => ctx.source(book, page)),
        limits.read,
      );
      d = await probe(file, pageKind(page));
    } catch {
      d = null;
    }
    const after = knownLength(page);
    if (after != null) return after; // 读的期间播放器已读到
    if (d == null) failed.add(page);
    else {
      page.d = d;
      save(ctx, book);
    }
    return d;
  }
  const wanted = (e: MediaFileRef): boolean => knownLength(e.page) == null && !failed.has(e.page) && playable(e.page);
  async function pump(): Promise<void> {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const e = queue.shift();
        if (!e || !wanted(e)) continue;
        await read(e.book, e.page);
        changed();
        if (queue.length) await new Promise((r) => setTimeout(r, GAP));
      }
    } finally {
      running = false;
      changed();
    }
  }
  return {
    known: knownLength,
    // 要读的项（生效列表，按顺序）：未知的从 center 起向两边排（同距离时后面的先），替换之前排着的。
    need(list, center = 0) {
      const order = list
        .map((e, k) => ({ e, k }))
        .filter((x) => wanted(x.e))
        .sort((x, y) => Math.abs(x.k - center) - Math.abs(y.k - center) || y.k - x.k);
      queue = order.map((x) => x.e);
      if (queue.length) pump();
    },
    stop() {
      queue = [];
    },
    busy: () => running || queue.length > 0,
  };
}
