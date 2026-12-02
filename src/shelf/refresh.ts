// 刷新：按源（文件夹）列目录更新书（sync）；全部刷新（refreshAll：启动时的自动检查与手动刷新）；切回窗口时检查当前书。
import type { Ctx } from '../types/ctx.ts';
import type { Book, DirRef, ReadingAnchor, Source } from '../types/model.ts';
import type { DirListing, RefPermission } from '../types/provider.ts';
import type { SyncPrefKey } from '../types/prefs.ts';
import { timed } from '../core/handles.ts';
import { listDir } from '../core/scan.ts';
import { applyNames } from '../core/rebind.ts';
import { settle, down } from '../core/sources.ts';
import { fmt } from '../core/locale.ts';
import { emit } from '../core/events.ts';
import { books, persist } from '../core/books.ts';
import { expired, probeAll } from '../core/status.ts';
import { safe, say, sayKey as domSayKey } from '../ui/dom.ts';
import { current, here } from '../reader/session.ts';
import { arrange as readerArrange } from '../reader/sort.ts';
import { sameDir } from './relink.ts';
import { toggle as settingsToggle } from '../panels/settings.ts';
import { extend } from '../core/lang.ts';

const sayKey = domSayKey as (key: string, ms?: number) => void;
const arrange = readerArrange as (book: Book, manual?: boolean, anchor?: ReadingAnchor | null) => Promise<void>;
const toggle = settingsToggle as (
  ctx: Ctx,
  opts: { id: SyncPrefKey; group: string; label: string; hint?: string; def?: boolean; apply?: (v: boolean) => void },
) => void;
const curBook = () => current as Book | null;

interface PermissionDir extends DirRef {
  queryPermission?(desc: { mode: 'read' }): Promise<RefPermission>;
  requestPermission(desc: { mode: 'read' }): Promise<RefPermission>;
}
interface SyncUnit {
  dir: DirRef;
  refs: Array<{ book: Book; source: Source }>;
  result?: DirListing;
}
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
// 刷新：以源（文件夹）为单位，只列目录、不读图；同一个文件夹被多本书引用时只列一次，结果同步到所有引用它的书。
// 浏览器无法区分“文件夹已删除”和“移动硬盘未连接”，所以找不到的源只做标记：全部源都找不到的书归入「过期书籍」，
// 部分找不到的书照常可读，缺失那几卷的页暂时不显示。记录、标签和书签都保留，用户手动删除才清除。
async function sync(list: Book[], ask: boolean): Promise<SyncResult> {
  await probeAll(list);
  const byTitle = new Map<string | null, SyncUnit[]>(),
    units: SyncUnit[] = [];
  for (const b of list)
    for (const s of b.sources) {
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
    for (const r of cur.roots as PermissionDir[])
      if (
        r.queryPermission &&
        (await timed(r, () => r.queryPermission!({ mode: 'read' })).catch(() => null)) === 'prompt'
      )
        await r.requestPermission({ mode: 'read' }).catch(() => {});
  for (const u of units) u.result = await listDir(u.dir, ask && u.refs.some((r) => r.book === cur));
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
    if (added || removed) delete book.folderTime; // 文件夹时间待重新计算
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
  ctx.pbf.check(list); // 配对的 PotPlayer 书签随文件夹检查一起看大小和修改时间，有变化才读（pbf.ts）
  return out;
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
      if (!book?.sources.some((s) => s.dir) || refreshing || Date.now() - focusCheck < 1500) return;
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
