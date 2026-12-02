// 封面缓存（后台）：为每本书生成默认封面的压缩小图和识别用的指纹（封面摘要、合并作品各卷的摘要）；
// 串行读盘，多个窗口时只由持有后台磁盘任务的窗口进行。卡片上的显示见 card.ts。
// 逐本检查的扫描（sweep / sweepFrames）按时间片、由 sweep.ts 统一调度；媒体文件大小的后台记录在 pairing.ts。
import type { Ctx } from '../types/ctx.ts';
import type { Book, Page, Source } from '../types/model.ts';
import type { ImageBlobResource } from '../types/provider.ts';
import type { ShelfState } from './state.ts';
import { fileOf, nameOrder, pageKind } from '../core/model.ts';
import { keyOf, dirOf, down } from '../core/sources.ts';
import { expired } from '../core/status.ts';
import { digest } from '../core/match.ts';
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
  // ---- 封面缓存：只存压缩 WebP，过期书也能显示；读盘串行（sweep.ts 的 queue），不与阅读抢硬盘。
  // 封面页取「文件名」正序（按路径，与当前排序无关）的第一张：单文件夹书即文件名自然顺序的第一张（与 match.ts coverName 一致），
  // 合并作品即第一个可见卷的第一张。结果按页表缓存，后台检查数千本书时不必每次重新比较全部文件名。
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
  // 识别用的指纹（book.fp.cover）：首个文件（不论类型）的文件名、精确大小、头部 64KB 摘要。
  // 默认封面的画面与它分开（fp.pic 记画面取自哪一页）：按「文件名」顺序第一个有画面的页，图片用图片本身，
  // 视频用它的缩略图（ctx.frames：优先最早的书签画面，否则片长约 10% 处；fp.src 记来源，变了就重做）；播不了的视频（page.vfail / page.bad）跳过。
  // 全书只有音频（没有任何画面）时 fp.text：卡片用作品名生成文字封面，不存图。视频截帧代价高：可见的卡片随时生成（ctx.frames 的「可见」档，
  // 正在播放时也做、两张之间留间隔），常规的后台检查（sweep）只补指纹和图片封面；看不见的含视频的书由 sweepFrames 在安静时补上（「后台」档，见下）。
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
    return (
      byFileName(b).find((p) => {
        const k = pageKind(p);
        return k === 'image' || (k === 'video' && !p.vfail && !p.bad);
      }) ?? null
    );
  };
  const fpFresh = (b: Book): boolean => {
    const p = coverPage(b);
    return !p || (b.fp?.cover?.name === p.name && !!b.fp.cover.hash);
  };
  const picFresh = (b: Book): boolean => {
    const q = picPage(b);
    if (!q) return !coverPage(b) || !!b.fp?.text;
    return !!b.fp?.thumb && b.fp.pic === q.name && (pageKind(q) !== 'video' || b.fp.src === ctx.frames.src(b, q));
  };
  const needs = (b: Book, visible?: boolean): boolean =>
    !fpFresh(b) || needsFp(b) || (!picFresh(b) && (!!visible || pageKind(picPage(b) ?? { name: '' }) !== 'video'));
  // 指纹读首个文件（不论类型，含视频、音频）的头部 64KB：取原文件的 blob（ctx.resolver.openImage；Web 下是磁盘支撑的 File，此刻不读内容）。
  // 契约里只有 openImage 给 blob（media 只给 url）：非 blob 型（远端直接给地址）的 provider 要另提供取头部的入口。
  async function headOf(b: Book, p: Page): Promise<ImageBlobResource> {
    const r = await ctx.resolver.openImage(b, p);
    if (r.kind !== 'blob') throw new DOMException('', 'NotReadableError');
    return r;
  }
  // visible：true 卡片可见（视频按「可见」档截帧），'back' 后台补全（「后台」档：轮到时不安静就返回 'busy'，什么也不改），false 不为视频截帧。
  async function ensureCover(b: Book, visible: boolean | 'back' = false): Promise<'busy' | void> {
    if (!books.has(b.id) || expired(b) || !needs(b, !!visible)) return;
    await ctx.disk.turn(); // 多个窗口时只由一个窗口生成，其他窗口等书目同步过来后直接显示
    if (!books.has(b.id) || expired(b) || !needs(b, !!visible)) return;
    const page = coverPage(b);
    let file: ImageBlobResource | null = null;
    if (page && !fpFresh(b)) {
      file = await headOf(b, page);
      const hash = await digest(file.blob);
      if (!books.has(b.id)) return;
      b.fp = { ...b.fp, cover: { name: page.name, size: file.blob.size, hash } };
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
          ? await ctx.makeThumb(q === page && file ? file : await ctx.resolver.openImage(b, q), { width: 320 })
          : await ctx.frames.get(b, q, { tier: visible === 'back' ? 'back' : 'show' });
      if (!books.has(b.id)) return; // 生成期间这本书已被删除
      if (raw === ctx.frames.BUSY) {
        if (file) await ctx.persist(b); // 指纹已更新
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
        const f = await headOf(b, p);
        s.fp = { name: fileOf(p), size: f.blob.size, hash: await digest(f.blob) };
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
  // ---- 含视频的书的默认封面（看不见的也做，过期后照样显示）：每本一次（本次会话里同一本书、同一个画面来源只试一次），
  // 只在安静时（ctx.frames.quiet：空闲、没有媒体在播放、正文没在读图），由持有后台磁盘任务的窗口做，按时间片。
  // 等安静放在封面队列（queue）之外，不挡住可见卡片的封面；排上队后又不安静了（ensureCover 返回 'busy'）就再等再试。
  // 截帧的结果（小图、播不了的标记）按文件的大小 + 修改时间复用（ctx.frames），不重复读盘。自定义封面的书不做（默认封面看不到）。
  const framed = new Set<string>();
  const frameSig = (b: Book): string => {
    const q = picPage(b);
    return b.id + '|' + (q?.name ?? '') + '|' + (q ? ctx.frames.src(b, q) : '');
  };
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
  ctx.on('marks', () => wake('frames')); // 最早的书签变了：封面的画面来源随之变
  setTimeout(sweepFrames, 3000);
  S.queue = queue;
  S.needs = needs;
  S.ensureCover = ensureCover;
  S.picFresh = picFresh;
}
