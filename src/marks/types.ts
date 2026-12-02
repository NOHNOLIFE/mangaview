// marks/ 在 ctx 上的成员契约（切片）：书签（图片 / 媒体）、标记范围、「添加到」、书架书签栏、.pbf 导入。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 标「待 P3 填充」的成员目前只定了名字与归属（签名用 Todo 占位），由负责该目录的 P3 组按实际实现补全，并把用到的数据形状回写到 ../types/。
import type { Book, Bookmark, Page } from '../types/model.ts';
import type { Todo } from '../types/runtime.ts';

/** 书签面板 / 书架书签栏里的一项：书、书签、书签所在页序号（i < 0 表示页已不在书里）。 */
export interface MarkItem {
  i: number;
  bm: Bookmark;
}
export interface BookMarkGroup {
  book: Book;
  items: MarkItem[];
}
/** 「最近书签」：书与书签 id。 */
export interface MarkRef {
  book: Book;
  id: string;
}
/** 标记范围的起点（前置标记）。 */
export interface RangeFront {
  book: Book;
  page: Page;
  t?: number;
}

/** ctx.marks（marks/bookmarks.ts）：书签的读取、命名、绘制与编辑。 */
export interface MarksApi {
  list: Todo;
  pages: Todo;
  sig: Todo;
  badge: Todo;
  /** 书签缩略图键 `${bookId}:bm:${bmId}`。 */
  thumbKey: Todo;
  isMedia: Todo;
  face: Todo;
  named: Todo;
  drawBar: Todo;
  attachPlayer: Todo;
  where: Todo;
  name: Todo;
  edit: Todo;
  release: Todo;
  changed: Todo;
  markRange: Todo;
  target: Todo;
  here: Todo;
  seat: Todo;
  starts: Todo;
  originLook: Todo;
  showOrigin: Todo;
  hides: Todo;
  folds: Todo;
  foldItem: Todo;
}
/** ctx.shelfmarks（marks/dock.ts）：书架书签栏。 */
export interface ShelfMarksApi {
  groups(): BookMarkGroup[];
  go: Todo;
  thumbKey: Todo;
  ratio: Todo;
  emptyKey: Todo;
  nearest(): MarkRef | null;
  /** 打开时选中的书签；没有为 null。 */
  start(): MarkRef | null;
}
/** ctx.range（marks/range.ts）：标记范围。 */
export interface RangeApi {
  mark: Todo;
  front(): RangeFront | null;
  clear(): void;
  jump(): void;
}

export interface MarksCtx {
  marks: MarksApi;
  shelfmarks: ShelfMarksApi;
  range: RangeApi;
  /** 「添加到…」面板。 */
  addTo: { open: Todo };
  /** .pbf 配对检查（marks/pbf.ts）：books 里每本检查配对的 .pbf；第二个参数现状为「只检查当前书」。待 P3 确认语义。 */
  pbf: { check(books: Book[], quiet?: boolean): Promise<void> };
}
// 待 P3（marks 组）填充：MarksApi 各方法的签名（现状见 marks/bookmarks.ts 的 ctx.marks 赋值处），书签列表项的数据形状（list / pages 的返回）。
