// 书目事件的阅读区一侧：core/ 不引用 reader/，书目的变化（core/books.ts）、存储与偏好的出错、别的窗口的写入都以事件派发，在这里接到阅读区。
// 须在其余模块之前安装：'synced' 里先重排正文，'remoteWrite' 里先换掉缩略图缓存，之后才轮到别的监听者。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';
import { sayKey } from '../ui/dom.ts';
import { forget, forgetPages } from './thumbs.ts';
import { current, reloadView, successorOf, leave } from './session.ts';
import { toolsState } from './shell.ts';
import { sortRequests } from './sort.ts';

const notifyKey = sayKey as (key: string, ms?: number) => void;

export function install(ctx: Ctx): void {
  // 别的窗口改过的字段已换进内存（books.ts 的 pull）：页面列表变了才重排正文。
  ctx.on('synced', (book, keys) => {
    if (book !== current) return;
    if (keys.some((k) => ['pages', 'sources', 'parked'].includes(k))) reloadView();
    toolsState();
  });
  // 书从目录中移除（别的窗口删除）：移除之前先算好当前书的接班书，移除之后清缓存、切书并提示。
  const next = new WeakMap<Book, Book | null>();
  ctx.on('removing', (book, gone) => {
    if (book === current) next.set(book, successorOf(book, gone));
    sortRequests.delete(book);
  });
  ctx.on('removed', (book) => {
    forget(book.id + ':');
    forgetPages(book.id + ':');
    if (!next.has(book)) return;
    leave(next.get(book));
    next.delete(book);
    setTimeout(() => notifyKey('removedElsewhere')); // 延后：保存这本书的操作自己的提示（如“已添加书签”）不会盖掉它
  });
  ctx.on('remoteWrite', (thumbs) => {
    for (const k of thumbs) forget(k);
  });
}
