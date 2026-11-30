// 书目（books：id → 书）与保存：persist 只写本窗口改过的字段（多窗口合并见 merge.mjs），persistFields 一批书只保存指定的几个字段，
// pull 接收别的窗口写入的改动，load 启动时把存储中的书目读进内存。
import { library, updateMany } from './store.mjs';
import { snap, merge, changes, adopt, refresh } from './merge.mjs';
import { emit } from './events.mjs';
import { normalize } from './normalize.mjs';
import { notice } from '../ui/dom.mjs';
import { forget, forgetPages } from '../reader/thumbs.mjs';
import { current, reloadView, successorOf, leave } from '../reader/session.mjs';
import { toolsState } from '../reader/shell.mjs';
import { sortRequests } from '../reader/sort.mjs';
let ctx;
export const books = new Map();
// 已从 books 中移除（删除、清空、备份替换）的书不再写入：后台任务（封面、文件夹时间、排序）晚到的保存不会把刚删的记录写回。
// 多个窗口：以存储中的最新记录为基础，只写本窗口改过的字段（merge.mjs），存储中已变、本窗口没改的字段随之换进内存；
// 已被别的窗口删除的记录不写回，本窗口随之移除这本书。bases：书 → 本窗口所知的存储版本的逐字段指纹，没有表示尚未写入过。
export const bases = new WeakMap();
// 把存储中读出的记录放进内存（启动时、别的窗口新增的书）。
function admit(rec) {
  const base = snap(rec);
  books.set(rec.id, normalize(rec));
  bases.set(rec, base);
}
// 启动时载入存储中的书目；读不出来时提示，坏记录跳过。
export async function load() {
  try {
    for (const rec of await library('getAll'))
      try {
        admit(rec);
      } catch (e) {
        console.warn(e);
      }
  } catch {
    notice('storage');
  }
}
// 保存的唯一实现（persist / persistFields 都经它）：每 CHUNK 本书共用一个读写事务（依次进行），读出存储中的记录，按 merge 的规则合并后写回。
// keys：只合并这几个字段（不为其余字段算指纹；其余字段未保存的改动留给之后的 persist），没有改动的不写；不给 keys 时合并全部字段并写入。
// 本窗口还没写入过的书整本写入。已被别的窗口删除的不写回并移除，写入通知照常逐条发出。
const CHUNK = 500;
function save(list, keys) {
  const mine = [...new Set(list)].filter((b) => books.get(b.id) === b);
  if (!mine.length) return Promise.resolve();
  const byId = new Map(mine.map((b) => [b.id, b])),
    gone = [],
    took = [];
  const each = (id, stored) => {
    const book = byId.get(id),
      base = bases.get(book);
    if (books.get(id) !== book) return;
    if (!stored && base) {
      gone.push(book);
      return;
    }
    if (!stored || !base) {
      bases.set(book, snap(book));
      return book;
    }
    const r = merge(base, book, stored, keys);
    for (const k of r.take) adopt(book, k, stored[k]);
    for (const k of r.joined) book[k] = r.out[k];
    if (keys) refresh(base, book, keys);
    else bases.set(book, snap(book));
    if (r.take.length) took.push([book, r.take]);
    return keys && keys.every((k) => r.out[k] === stored[k]) ? undefined : r.out;
  };
  return (async () => {
    const ids = [...byId.keys()];
    for (let i = 0; i < ids.length; i += CHUNK) await updateMany(ids.slice(i, i + CHUNK), each);
  })().then(
    () => {
      const all = new Set(gone);
      for (const b of gone) vanish(b, all);
      if (gone.length) {
        ctx.redrawShelf();
        emit('books');
      }
      for (const [b, k] of took) followed(b, k);
    },
    () => notice('storage'),
  );
}
export const persist = (book) => save([book]);
export const persistFields = (list, keys) => save(list, keys);
// 别的窗口写入了这些书（windows.mjs 转来）：按书重读，只换进本窗口没有未保存改动的字段；记录已删除的移除，新增的加入。
export async function pull(ids) {
  const recs = await Promise.all(ids.map((id) => library('get', id).catch(() => null)));
  let any = false;
  // 一起被删除的书（别的窗口批量删除）：当前书在其中时只切换一次。
  const gone = new Set(ids.map((id, i) => recs[i] === undefined && books.get(id)).filter((b) => b && bases.has(b)));
  ids.forEach((id, i) => {
    const rec = recs[i],
      book = books.get(id);
    if (rec === null) return;
    if (!rec) {
      if (book && bases.has(book)) {
        vanish(book, gone);
        any = true;
      }
      return;
    }
    if (!book) {
      admit(rec);
      any = true;
      return;
    }
    const base = bases.get(book);
    if (!base) return; // 本窗口新建、尚未写入
    const keys = changes(base, book, rec);
    if (!keys.length) return;
    for (const k of keys) adopt(book, k, rec[k]);
    refresh(base, book, keys);
    followed(book, keys);
    any = true;
  });
  if (any) {
    ctx.redrawShelf();
    emit('books');
  }
}
// 别的窗口改过的字段已换进内存：页面列表变了才重排正文；各模块按 'synced' 事件（书, 字段名）更新受影响的界面。
function followed(book, keys) {
  if (book === current) {
    if (keys.some((k) => ['pages', 'sources', 'parked'].includes(k))) reloadView();
    toolsState();
  }
  emit('synced', book, keys);
}
// 别的窗口删除了这本书：从内存移除（之后不会写回）；正在读它时提示，并与本窗口删除一样切到阅读列表里原顺序的下一本（没有则上一本，
// 列表空了回到书架页；session.mjs 的 successorOf / leave）。gone：同一批被删除的书，切书时跳过。
function vanish(book, gone) {
  if (books.get(book.id) !== book) return;
  const was = book === current,
    next = was ? successorOf(book, gone) : null;
  sortRequests.delete(book);
  books.delete(book.id);
  forget(book.id + ':');
  forgetPages(book.id + ':');
  if (was) {
    leave(next);
    setTimeout(() => notice('removedElsewhere'));
  } // 延后：保存这本书的操作自己的提示（如“已添加书签”）不会盖掉它
}
export function install(c) {
  ctx = c;
}
