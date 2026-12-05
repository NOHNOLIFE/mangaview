// 后台串行生成默认封面缩略图与识别指纹。
import type { Ctx } from '../types/ctx.ts';
import type { Book, Page, Source } from '../types/model.ts';
import type { ShelfState } from './state.ts';
import { fileOf, nameOrder, pageKind } from '../core/model.ts';
import { keyOf, dirOf, down } from '../core/sources.ts';
import { expired } from '../core/status.ts';
import { HEAD_BYTES, digestHead } from '../core/match.ts';
import { storage } from '../core/store.ts';
import { defaultKey } from './bookcover.ts';
import { slicer, queue, onSweep, wake } from './sweep.ts';

interface CoverThumb {
  blob: Blob;
  w: number;
  h: number;
  src?: string;
}

export function install(ctx: Ctx, S: ShelfState): void {
  const { books } = ctx;
  // 按页表与源引用缓存首张文件名，避免后台扫描数千本书时反复全量排序。
  const firstPage = (b: Book, pages: readonly Page[]): Page | null => {
    const order = nameOrder(dirOf(b));
    return pages.reduce<Page | null>((a, p) => (!a || order(p, a) < 0 ? p : a), null);
  };
  const coverNames = new WeakMap<
    Book,
    { pages: readonly Page[]; n: number; src: readonly Source[]; name: string | undefined }
  >();
  const coverPage = (b: Book): Page | undefined => {
    const pages = b.pages || [];
    let c = coverNames.get(b);
    if (!c || c.pages !== pages || c.n !== pages.length || c.src !== b.sources) {
      c = { pages, n: pages.length, src: b.sources, name: firstPage(b, pages)?.name };
      coverNames.set(b, c);
    }
    return pages.find((p) => p.name === c.name);
  };
  // 合并作品的每一卷另记一份封面摘要（只读各卷首张图的前 64KB，每卷一次），恢复时按卷匹配。
  const bySource = (b: Book): Map<string, Page[]> => {
    const m = new Map<string, Page[]>();
    for (const p of b.pages) {
      const k = keyOf(p);
      let list = m.get(k);
      if (!list) m.set(k, (list = []));
      list.push(p);
    }
    return m;
  };
  const staleFp = (b: Book): Array<[Source, Page]> => {
    if (!(b.sources?.length > 1)) return [];
    const m = bySource(b);
    return b.sources
      .map((s): [Source, Page | null] => {
        const ps = m.get(s.key);
        return [s, ps ? firstPage(b, ps) : null];
      })
      .filter((pair): pair is [Source, Page] => !!pair[1] && pair[0].fp?.name !== fileOf(pair[1]) && !down(b, pair[0]));
  };
  const needsFp = (b: Book): boolean => staleFp(b).length > 0;
  // 封面是记忆图：原文件改了、读不到、书过期或之后只剩音频/播不了的视频时，仍保留原有的图；仅当封面所在页变化时才更换。
  // 从来没有画面的纯音频书才标记 fp.text 退回文字封面。视频截帧代价高，常规 sweep 跳过，留给可见卡片或 sweepFrames 空闲时补齐。
  const sorted = new WeakMap<Book, { pages: readonly Page[]; n: number; src: readonly Source[]; list: Page[] }>();
  const byFileName = (b: Book): Page[] => {
    const pages = b.pages || [];
    let c = sorted.get(b);
    if (!c || c.pages !== pages || c.n !== pages.length || c.src !== b.sources) {
      c = { pages, n: pages.length, src: b.sources, list: [...pages].sort(nameOrder(dirOf(b))) };
      sorted.set(b, c);
    }
    return c.list;
  };
  // 常见情形：按文件名第一页（coverPage，已缓存）就是图片，即是它，不必把整本排序。
  const picPage = (b: Book): Page | null => {
    const first = coverPage(b);
    if (first && pageKind(first) === 'image') return first;
    const pic = b.fp?.thumb ? b.fp.pic : undefined; // 已是封面所在的视频：之后播不了也不换
    return (
      byFileName(b).find((p) => {
        const k = pageKind(p);
        return k === 'image' || (k === 'video' && ((!p.vfail && !p.bad) || p.name === pic));
      }) ?? null
    );
  };
  const fpFresh = (b: Book): boolean => {
    const p = coverPage(b);
    return !p || (b.fp?.cover?.name === p.name && !!b.fp.cover.hash);
  };
  const picFresh = (b: Book): boolean => {
    const q = picPage(b);
    if (!q) return !coverPage(b) || !!b.fp?.text || !!b.fp?.thumb;
    return !!b.fp?.thumb && b.fp.pic === q.name;
  };
  const needs = (b: Book, visible?: boolean): boolean =>
    !fpFresh(b) || needsFp(b) || (!picFresh(b) && (!!visible || pageKind(picPage(b) ?? { name: '' }) !== 'video'));
  async function fingerprint(b: Book, p: Page): Promise<{ size: number; hash: string }> {
    const head = await ctx.resolver.openHead(b, p, HEAD_BYTES);
    return { size: head.size, hash: await digestHead(await head.bytes(), head.size) };
  }
  // visible 为 'back' 时仅在空闲期截视频帧，忙时直接返回 'busy'。
  async function ensureCover(b: Book, visible: boolean | 'back' = false): Promise<'busy' | void> {
    if (!books.has(b.id) || expired(b) || ctx.packPass.locked(b) || !needs(b, !!visible)) return;
    await ctx.disk.turn(); // 多个窗口时只由一个窗口生成，其他窗口等书目同步过来后直接显示
    if (!books.has(b.id) || expired(b) || ctx.packPass.locked(b) || !needs(b, !!visible)) return;
    const page = coverPage(b);
    let fingerprinted = false;
    if (page && !fpFresh(b)) {
      const { size, hash } = await fingerprint(b, page);
      if (!books.has(b.id)) return;
      b.fp = { ...b.fp, cover: { name: page.name, size, hash } };
      fingerprinted = true;
    }
    for (let tries = 0; tries < 3 && !picFresh(b); tries++) {
      const q = picPage(b),
        kind = q && pageKind(q);
      if (!q) {
        await storage().thumbs.delete(defaultKey(b.id));
        b.fp = { cover: b.fp?.cover, text: true };
        delete b.coverRatio;
        break;
      }
      if (kind === 'video' && !visible) break;
      const raw: unknown =
        kind === 'image'
          ? await ctx.makeThumb(await ctx.resolver.openImage(b, q), { width: 320 })
          : await ctx.frames.get(b, q, { tier: visible === 'back' ? 'back' : 'show' });
      if (!books.has(b.id)) return; // 生成期间这本书已被删除
      if (raw === ctx.frames.BUSY) {
        if (fingerprinted) await ctx.persist(b);
        return 'busy';
      }
      const th = raw as CoverThumb | null;
      if (!th) continue; // 播不了的视频已记下（page.vfail），换下一个有画面的页
      await ctx.saveThumb(defaultKey(b.id), th);
      ctx.coverChanged(b.id);
      b.fp = { cover: b.fp?.cover, thumb: true, pic: q.name, ...(kind === 'video' && { src: th.src }) };
      b.coverRatio = th.h / th.w;
    }
    for (const [s, p] of staleFp(b)) {
      if (b.fp?.cover?.name === p.name) {
        s.fp = { ...b.fp.cover, name: fileOf(p) };
        continue;
      }
      try {
        const { size, hash } = await fingerprint(b, p);
        s.fp = { name: fileOf(p), size, hash };
      } catch {} // 读不到的卷下次再试
    }
    if (books.has(b.id)) await ctx.persist(b);
  }
  // 运行中又有新书加入时，跑完这一轮再从头检查一遍（否则这一轮开始后才加入的书要等下一次变化才生成封面）。
  let sweeping = false,
    again = false;
  async function sweep(): Promise<void> {
    if (sweeping) {
      again = true;
      return;
    }
    sweeping = true;
    const slice = slicer();
    try {
      do {
        again = false;
        for (const b of [...books.values()]) {
          await slice.tick();
          await ctx.disk.turn();
          if (needs(b, false) && !expired(b)) {
            await queue(() => ensureCover(b));
            slice.rest();
          }
        }
      } while (again);
    } finally {
      sweeping = false;
    }
  }
  onSweep('covers', sweep);
  ctx.on('select', (b) => {
    if (b) queue(() => ensureCover(b));
  });
  setTimeout(sweep, 2500);
  // 等待空闲放在封面队列外，避免阻塞可见卡片截帧；framed 确保本次会话每书同源只试一次。
  const framed = new Set<string>();
  const frameSig = (b: Book): string => b.id + '|' + (picPage(b)?.name ?? '');
  const wantsFrame = (b: Book): boolean =>
    !!ctx.frames.quiet &&
    !expired(b) &&
    !b.customCover &&
    !picFresh(b) &&
    pageKind(picPage(b) ?? { name: '' }) === 'video' &&
    !framed.has(frameSig(b));
  let filming = false,
    refilm = false;
  async function sweepFrames(): Promise<void> {
    if (filming) {
      refilm = true;
      return;
    }
    filming = true;
    refilm = false;
    const slice = slicer();
    try {
      for (const b of [...books.values()]) {
        await slice.tick();
        if (!books.has(b.id) || !wantsFrame(b)) continue;
        for (;;) {
          await ctx.frames.quiet();
          await ctx.disk.turn();
          if (!books.has(b.id) || !wantsFrame(b)) break;
          const sig = frameSig(b),
            r = await S.queue(() => ensureCover(b, 'back'));
          slice.rest();
          if (r !== 'busy') {
            framed.add(sig);
            break;
          }
        }
      }
    } finally {
      filming = false;
      if (refilm) setTimeout(sweepFrames, 800);
    }
  }
  onSweep('frames', sweepFrames);
  ctx.on('books', () => wake('covers', 'frames'));
  setTimeout(sweepFrames, 3000);
  S.queue = queue;
  S.needs = needs;
  S.ensureCover = ensureCover;
  S.picFresh = picFresh;
}
