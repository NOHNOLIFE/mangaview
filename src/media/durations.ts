// 串行后台探测合并进度条所需的未知媒体时长并写入页记录。
import type { Book, Page, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaFileRef } from './types.ts';
import type { MediaResource } from '../types/provider.ts';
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

const knownLength = (page: Page | null | undefined): Seconds | null =>
  typeof page?.d === 'number' && Number.isFinite(page.d) && page.d > 0 ? page.d : null;

async function probe(res: MediaResource, kind: string): Promise<Seconds | null> {
  const h = await openMedia(res, kind, { ms: META });
  h.close();
  return h.duration;
}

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
      const res = await withTimeout(
        Promise.resolve().then(() => ctx.resolver.openMedia(book, page)),
        limits.read,
      );
      d = await probe(res, pageKind(page));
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
