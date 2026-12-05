import type { Book, Bookmark, EpochMs, MediaBookmark, PageName } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { TextResource } from '../types/provider.ts';
import { extend } from '../core/lang.ts';
import { hasPbf } from '../core/sidecars.ts';
import { withTimeout, idle } from '../core/async.ts';
import { nameOf, autoName, nextNumber } from './names.ts';
import { pageList } from '../core/model.ts';

export interface PbfEntry {
  ms: number;
  name: string;
}
export interface MergePbfResult {
  added: MediaBookmark[];
  renamed: MediaBookmark[];
  done: number[];
}

extend({
  pbfAdded: [
    'Added {n} bookmarks from PotPlayer',
    '已从 PotPlayer 书签导入 {n} 个书签',
    'PotPlayer のしおりから {n} 件追加しました',
    'PotPlayer 책갈피에서 {n}개를 추가했습니다',
  ],
});
const NEAR = 1,
  READ = 20000; // 同媒体内秒差小于 NEAR 视为同一书签；READ 为单文件读取超时（ms）

// PotPlayer 默认写入带 BOM 的 UTF-16LE，无 BOM 时按奇字节零值比例猜编码
export function decodePbf(buf: ArrayBuffer | Uint8Array): string {
  const a = buf instanceof Uint8Array ? buf : new Uint8Array(buf),
    dec = (enc: string, from: number): string => new TextDecoder(enc).decode(a.subarray(from));
  if (a[0] === 0xff && a[1] === 0xfe) return dec('utf-16le', 2);
  if (a[0] === 0xfe && a[1] === 0xff) return dec('utf-16be', 2);
  if (a[0] === 0xef && a[1] === 0xbb && a[2] === 0xbf) return dec('utf-8', 3);
  const n = Math.min(a.length, 512);
  let zeros = 0;
  for (let i = 1; i < n; i += 2) if (a[i] === 0) zeros++;
  return dec(zeros > n / 4 ? 'utf-16le' : 'utf-8', 0);
}
// 解析 [Bookmark] 下的「序号=毫秒*名称*内嵌图十六进制」行（名称可含 *）
export function parsePbf(input: unknown): PbfEntry[] {
  const out: PbfEntry[] = [];
  if (typeof input !== 'string') return out;
  let text: string = input;
  let inside = false;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      inside = line.slice(1, -1).trim().toLowerCase() === 'bookmark';
      continue;
    }
    const m = inside && /^\d+\s*=(.*)$/.exec(line);
    if (!m) continue;
    const v = m[1],
      a = v.indexOf('*'),
      b = v.lastIndexOf('*');
    if (a < 0 || b === a) continue;
    const ms = v.slice(0, a).trim();
    if (!/^\d+$/.test(ms) || !Number.isSafeInteger(+ms) || !/^[0-9a-f]*$/i.test(v.slice(b + 1).trim())) continue;
    out.push({ ms: +ms, name: v.slice(a + 1, b).trim() });
  }
  return out;
}
// 书签 id 由页名和毫秒决定，保证多窗口同步合并时不会重复
export function pbfId(page: PageName, ms: number): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < page.length; i++) h = Math.imul(h ^ page.charCodeAt(i), 16777619);
  return 'pbf-' + (h >>> 0).toString(36) + '-' + ms;
}
export function mergePbf(
  marks: readonly (Bookmark | null | undefined)[],
  page: PageName,
  entries: readonly PbfEntry[],
  done: readonly number[] = [],
  now: EpochMs = Date.now(),
  { word = 'Bookmark' }: { word?: string } = {},
): MergePbfResult {
  const was = new Set(done),
    seen = new Set(done),
    added: MediaBookmark[] = [],
    renamed = new Set<MediaBookmark>(),
    claimed = new Set<MediaBookmark>(),
    mine = marks.filter((m): m is MediaBookmark => !!m && m.page === page && Number.isFinite(m.t));
  const ids = new Set(mine.map((m) => m.id)),
    list = [...entries].sort(
      (x, y) => Number(ids.has(pbfId(page, y.ms))) - Number(ids.has(pbfId(page, x.ms))) || x.ms - y.ms,
    );
  const nameFor = (pbfName: string, self?: MediaBookmark): string =>
    pbfName ||
    autoName(
      word,
      nextNumber(
        [...mine, ...added].filter((m) => m !== self),
        page,
      ),
    );
  for (const e of list) {
    const t = e.ms / 1000,
      id = pbfId(page, e.ms),
      all = [...mine, ...added],
      pbfName = e.name || '';
    seen.add(e.ms);
    const hit =
      all.find((m) => m.id === id) ??
      all.filter((m) => Math.abs(m.t - t) < NEAR).sort((x, y) => Math.abs(x.t - t) - Math.abs(y.t - t))[0];
    if (hit) {
      if (claimed.has(hit)) continue;
      claimed.add(hit);
      if (hit.from === 'pbf') {
        const old = hit.pbfName;
        if (old === pbfName && nameOf(hit)) continue;
        hit.pbfName = pbfName;
        if (!hit.named) hit.name = nameFor(pbfName, hit);
        renamed.add(hit);
      } else if (!hit.named && typeof hit.pbfName !== 'string' && pbfName) {
        hit.pbfName = pbfName;
        hit.name = nameFor(pbfName);
        renamed.add(hit);
      }
      continue;
    }
    if (was.has(e.ms)) continue;
    const m: MediaBookmark = { id, page, t, created: now, name: nameFor(pbfName), pbfName, from: 'pbf' };
    added.push(m);
    claimed.add(m);
  }
  return { added, renamed: [...renamed], done: [...seen] };
}

export function install(ctx: Ctx): void {
  const todo = new Map<Book, boolean>();
  let running = false,
    wake = (): void => {};
  const sorted = (book: Book, list: Bookmark[]): Bookmark[] =>
    ctx.marks.list({ pages: book.pages, bookmarks: list }).map((x) => x.bm);
  async function one(book: Book, fresh: boolean): Promise<void> {
    let added = 0,
      changed = false,
      dirty = false;
    for (const page of book.pages.filter((p) => hasPbf(p) && !(fresh && p.pbf?.size != null))) {
      if (book !== ctx.current) await ctx.disk.turn();
      await idle(2000);
      if (!ctx.books.has(book.id) || !pageList(book).includes(page) || !hasPbf(page) || ctx.expired(book)) continue;
      let file: TextResource | null, entries: PbfEntry[];
      try {
        file = await ctx.resolver.openText(book, page, { kind: 'pbf' });
        if (!file) continue;
        const was = page.pbf ?? {};
        if (file.size != null && was.size === file.size && was.mtime === file.lastModified) continue;
        entries = parsePbf(decodePbf(await withTimeout(file.bytes(), READ)));
      } catch (e) {
        if ((e as { name?: string } | null)?.name === 'TimeoutError') break;
        continue;
      } // 读不到（被占用、已删除）下次检查再试；卡住的文件夹整本跳过
      if (!ctx.books.has(book.id)) return;
      const r = mergePbf(book.bookmarks, page.name, entries, page.pbf?.done, Date.now(), { word: ctx.t('bmWord') });
      if (r.added.length) {
        book.bookmarks = sorted(book, [...book.bookmarks, ...r.added]);
        added += r.added.length;
      }
      if (r.added.length || r.renamed.length) changed = true;
      page.pbf = { ...page.pbf, size: file.size, mtime: file.lastModified, done: r.done };
      dirty = true;
    }
    if (dirty) await ctx.persist(book);
    if (changed) {
      ctx.marks.changed(book);
      if (added && book === ctx.current)
        import('../ui/dom.ts').then(({ say }) => say(ctx.fmt('pbfAdded', { n: added }))); // 用到才加载：Node 纯函数测试加载本文件时没有 document
    }
  }
  async function pump(): Promise<void> {
    if (running) return;
    running = true;
    try {
      while (todo.size) {
        const cur = ctx.current,
          book = cur && todo.has(cur) ? cur : todo.keys().next().value!;
        // 非当前书等待读盘轮次，期间若切到带 .pbf 的书立即抢先唤醒
        if (
          book !== cur &&
          (await Promise.race([
            ctx.disk.turn().then(() => false),
            new Promise<boolean>((r) => {
              wake = () => r(true);
            }),
          ]))
        )
          continue;
        const fresh = todo.get(book) ?? false;
        todo.delete(book);
        try {
          await one(book, fresh);
        } catch (e) {
          console.warn(e);
        }
      }
    } finally {
      running = false;
    }
  }
  function check(list: readonly (Book | null | undefined)[] | null | undefined, fresh = false): void {
    let any = false;
    for (const b of list ?? [])
      if (b?.pages?.some((p) => hasPbf(p))) {
        todo.set(b, (todo.get(b) ?? true) && fresh);
        any = true;
      }
    if (!any) return;
    if (ctx.current && todo.has(ctx.current)) wake();
    pump();
  }
  ctx.pbf = { check };
  ctx.on('select', (book) => {
    if (book) check([book], true);
  });
}
