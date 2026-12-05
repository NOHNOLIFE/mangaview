// 按源刷新书目目录（文件夹与压缩包）、失联标记及窗口聚焦增量检查。
import type { Ctx } from '../types/ctx.ts';
import type { Book, DirRef, ReadingAnchor, Source } from '../types/model.ts';
import type { DirListing } from '../types/provider.ts';
import { queryAccess, requestAccess } from '../core/handles.ts';
import { listDir, packScanner } from '../core/scan.ts';
import { applyNames } from '../core/rebind.ts';
import { settle, down } from '../core/sources.ts';
import { fmt } from '../core/locale.ts';
import { emit } from '../core/events.ts';
import { books, persist } from '../core/books.ts';
import { expired, probeAll } from '../core/status.ts';
import { safe, say, sayKey } from '../ui/dom.ts';
import { current, here } from '../reader/session.ts';
import { arrange } from '../reader/sort.ts';
import { sameDir } from './relink.ts';
import { toggle } from '../panels/settings.ts';
import { extend } from '../core/lang.ts';

const curBook = () => current as Book | null;

interface SyncUnit {
  dir: DirRef | null;
  /** 同一包内同一目录合并为一个单位。 */
  pack?: Source;
  refs: Array<{ book: Book; source: Source }>;
  result?: DirListing;
}
const isPackSource = (s: Source): boolean => s.locator?.provider === 'pack' && !!s.file?.length;
const packKey = (s: Source): string => (s.locator?.fingerprint ?? '') + '\n' + (s.locator?.uri ?? '');
interface SyncResult {
  updated: number;
  gone: number;
  partial: number;
  denied: number;
  added: number;
  removed: number;
}

extend({
  refreshing: ['Checking folders…', '正在检查文件夹…', 'フォルダーを確認中…', '폴더 확인 중…'],
  refreshDone: ['Everything is up to date', '内容已是最新', 'すべて最新です', '모두 최신 상태입니다'],
  updatedN: ['{n} updated', '{n} 本已更新', '{n} 冊を更新', '{n}권 업데이트'],
  deniedN: ['{n} need access', '{n} 本需要授权', '{n} 冊は許可が必要', '{n}권 권한 필요'],
  pagesChanged: [
    'Updated: +{a} / −{r} files',
    '内容已更新：新增 {a} 个文件，移除 {r} 个',
    '更新：{a} 件追加・{r} 件削除',
    '업데이트: {a}개 추가, {r}개 제거',
  ],
  partialN: [
    "{n} books have folders that can't be found for now",
    '{n} 本书有文件夹暂时找不到',
    '{n} 冊に一時的に見つからないフォルダーがあります',
    '{n}권에 지금 찾을 수 없는 폴더가 있습니다',
  ],
  expiredN: [
    '{n} folders not found — moved to Missing',
    '{n} 本找不到文件夹，已归入「过期书籍」',
    '{n} 冊のフォルダーが見つからず「見つからない本」に移動',
    '{n}권의 폴더를 찾지 못해 「찾을 수 없는 책」으로 이동',
  ],
});
let ctx: Ctx;
// 浏览器无法区分“已删除”与“移动硬盘未连接”，失联源只标 missing 并保留书签/标签/进度，手动删除才清除。
async function sync(list: Book[], ask: boolean): Promise<SyncResult> {
  await probeAll(list);
  const byTitle = new Map<string | null, SyncUnit[]>(),
    byPack = new Map<string, SyncUnit>(),
    units: SyncUnit[] = [];
  for (const b of list)
    for (const s of b.sources) {
      if (isPackSource(s)) {
        let u = byPack.get(packKey(s));
        if (!u) {
          byPack.set(packKey(s), (u = { dir: null, pack: s, refs: [] }));
          units.push(u);
        }
        u.refs.push({ book: b, source: s });
        continue;
      }
      if (!s.dir) continue;
      const group = byTitle.get(s.title) ?? [];
      byTitle.set(s.title, group);
      let u = group.find((u) => u.dir === s.dir);
      // 同名文件夹（如各书里的「images」）的句柄对象各不相同：同一桶内并发比较，取第一个相同的。
      if (!u) u = group[(await Promise.all(group.map((x) => sameDir(x.dir, s.dir)))).indexOf(true)];
      if (!u) {
        u = { dir: s.dir, refs: [] };
        group.push(u);
        units.push(u);
      }
      u.refs.push({ book: b, source: s });
    }
  // 合并作品先向当初选的文件夹请求一次授权，其下各卷随之可读，不必逐卷弹窗。
  const cur = curBook();
  if (ask && cur && 'roots' in cur && cur.roots && list.includes(cur))
    for (const r of cur.roots) if ((await queryAccess(r)) === 'prompt') await requestAccess(r);
  const packs = packScanner();
  for (const u of units) {
    const asking = ask && u.refs.some((r) => r.book === cur);
    if (u.dir) u.result = await listDir(u.dir, asking);
    else if (u.pack) u.result = packs ? await packs.listSource(u.pack, asking) : 'gone';
  }
  const per = new Map<Book, Array<[Source, DirListing]>>();
  for (const u of units)
    for (const r of u.refs) {
      let arr = per.get(r.book);
      if (!arr) per.set(r.book, (arr = []));
      arr.push([r.source, u.result!]);
    }
  const out: SyncResult = { updated: 0, gone: 0, partial: 0, denied: 0, added: 0, removed: 0 };
  for (const [book, results] of per) {
    if (!books.has(book.id)) continue;
    const before: ReadingAnchor | null = book === curBook() ? here() : null;
    let changed = false,
      added = 0,
      removed = 0,
      denied = false,
      subs = false;
    for (const [s, r] of results) {
      if (!(book.sources as Source[]).includes(s)) continue; // 列目录期间这一卷已被移除或重建
      if (r === 'denied') denied = true;
      else if (r === 'gone') {
        if (!s.missing) {
          s.missing = true;
          changed = true;
        }
      } else {
        if (s.missing) {
          delete s.missing;
          changed = true;
        }
        const d = applyNames(book, s, r);
        added += d.added;
        removed += d.removed;
        subs ||= d.subs;
      }
    }
    if (added || removed) delete book.folderTime;
    if (settle(book) || added || removed) {
      await arrange(book, false, before);
      changed = true;
    } else if (subs) {
      await persist(book); // 只有字幕增减：页表不变，不重排
      changed = true;
    }
    if (denied) out.denied++;
    if (expired(book)) out.gone++;
    else if (book.sources.length > 1 && book.sources.some((s) => down(book, s))) out.partial++;
    if (changed && !expired(book)) out.updated++;
    out.added += added;
    out.removed += removed;
  }
  ctx.pbf.check(list);
  return out;
}
export function packChanged(src: Source, fingerprint: string): void {
  const old = src.locator?.fingerprint;
  for (const b of books.values()) {
    let hit = false;
    for (const s of b.sources)
      if (s === src || (old && s.locator?.provider === 'pack' && s.locator.fingerprint === old)) {
        if (s.locator) s.locator.fingerprint = fingerprint;
        hit = true;
      }
    if (hit) void persist(b).catch((e: unknown) => console.warn(e));
  }
  if (src.locator) src.locator.fingerprint = fingerprint; // 不在书目里的源（临时书）也改
}
// 保留原包指纹不变，以便之后用完好的包恢复。
export function packBroken(src: Source): void {
  const fp = src.locator?.fingerprint;
  let any = false;
  for (const b of books.values()) {
    let hit = false;
    for (const s of b.sources)
      if (s === src || (fp && s.locator?.provider === 'pack' && s.locator.fingerprint === fp)) {
        if (!s.missing) {
          s.missing = true;
          hit = true;
        }
      }
    if (hit) {
      any = true;
      if (settle(b)) void arrange(b, false, b === curBook() ? here() : null);
    }
  }
  if (!src.missing) src.missing = true;
  if (any && ctx) {
    ctx.redrawShelf();
    emit('books');
  }
}
let refreshing: Promise<void> | null = null;
function busy(on: boolean): void {
  for (const el of document.querySelectorAll<HTMLButtonElement>('[data-act="refresh"]')) {
    el.classList.toggle('busy', on);
    el.disabled = on;
  }
}
export function refreshAll(manual: boolean): Promise<void> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    busy(true);
    if (manual) sayKey('refreshing');
    // 当前书先查（只列它的几个文件夹），结果立即生效；其余的书等浏览器空闲后再串行列目录，不与首屏读图抢硬盘。
    const r: SyncResult = { updated: 0, gone: 0, partial: 0, denied: 0, added: 0, removed: 0 },
      sum = (x: SyncResult) => {
        for (const k of Object.keys(r) as Array<keyof SyncResult>) r[k] += x[k];
      };
    const cur = curBook(),
      first = cur && books.has(cur.id) ? cur : null;
    if (first) sum(await sync([first], manual));
    // 其余的书：多个窗口同时开着时，只由持有后台磁盘任务的窗口检查一次（windows.ts）；手动刷新照常检查全部。
    if (manual || (await ctx.disk.check())) {
      const ric = (window as { requestIdleCallback?: typeof requestIdleCallback }).requestIdleCallback;
      if (!manual) await new Promise<void>((ok) => (ric ? ric(() => ok(), { timeout: 2000 }) : setTimeout(ok, 300)));
      sum(
        await sync(
          [...books.values()].filter((b) => b !== first),
          manual,
        ),
      );
      ctx.disk.done();
    }
    ctx.redrawShelf();
    emit('books');
    const parts: string[] = [];
    if (r.updated) parts.push(fmt('updatedN', { n: r.updated }));
    if (r.gone) parts.push(fmt('expiredN', { n: r.gone }));
    if (r.partial) parts.push(fmt('partialN', { n: r.partial }));
    if (r.denied && manual) parts.push(fmt('deniedN', { n: r.denied }));
    if (parts.length) say(parts.join(' · '));
    else if (manual) sayKey('refreshDone');
  })().finally(() => {
    refreshing = null;
    busy(false);
  });
  return refreshing;
}
export function install(c: Ctx): void {
  ctx = c;
  ctx.actions.refresh = () => refreshAll(true);
  toggle(ctx, { id: 'autoCheck', group: 'general', label: 'autoCheck' });
  // 本窗口接手后台磁盘任务、而启动时的全量检查还没有任何窗口完成：补做（windows.ts 派发；more() 为 true 时再做一次）。
  ctx.on('checkAll', (more) =>
    refreshAll(false)
      .then(() => {
        if (more()) return refreshAll(false);
      })
      .catch((e) => console.warn(e)),
  );
  // 切回窗口时只检查当前书：在资源管理器里增删图片后回来即可看到变化。
  let focusCheck = 0;
  window.addEventListener(
    'focus',
    safe(async () => {
      const book = curBook();
      if (!book?.sources.some((s) => s.dir || isPackSource(s)) || refreshing || Date.now() - focusCheck < 1500) return;
      focusCheck = Date.now();
      const r = await sync([book], false);
      if (r.gone) {
        say(fmt('expiredN', { n: 1 }));
        ctx.redrawShelf();
      } else if ((r.added || r.removed) && book === curBook()) say(fmt('pagesChanged', { a: r.added, r: r.removed }));
      else if (r.updated) {
        ctx.redrawShelf();
        emit('books');
      }
    }),
  );
}
