// shelf/ 在 ctx 上的成员契约（切片）：书架页：排序、筛选、卡片、封面、虚拟书。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 标「待 P3 填充」的成员目前只定了名字与归属（签名用 Todo 占位），由负责该目录的 P3 组按实际实现补全，并把用到的数据形状回写到 ../types/。
import type { Book } from '../types/model.ts';
import type { Todo } from '../types/runtime.ts';
import type { ShelfView } from '../types/prefs.ts';

/** ctx.virtual（shelf/virtual.ts）：虚拟书（页为对其他书的页的引用）。 */
export interface VirtualApi {
  /** 是否虚拟书（Book 判别式 virtual: true 的类型守卫，见 ../types/model.ts BookGuard）。 */
  is(book: Book | null | undefined): boolean;
  list: Todo;
  /** 虚拟页对应的原书与原页；原书找不到为 null。 */
  originOf: Todo;
  /** 失效的页数。 */
  lost: Todo;
  create: Todo;
  append: Todo;
  move: Todo;
  remove: Todo;
  /** 引用失效的页移出页表（须在句柄探测之后、打开书之前）。 */
  settle(): void;
}

export interface ShelfCtx {
  // ---- 默认值先放在 app.ts，shelf/ 的模块安装后覆盖
  /** 按书的位次排成显示顺序（shelf/sort.ts）。 */
  orderBooks(list: Book[]): Book[];
  /** 是否符合书架页的筛选条件（shelf/filter.ts）。 */
  matchFilter(book: Book): boolean;
  /** 重绘书架页；书架没打开时什么也不做。 */
  drawShelf(): void;
  redrawShelf(): void;
  // ---- shelf/shelf.ts
  /** 当前页签的书列表（含筛选与排序）。 */
  listView(): Book[];
  shelfGo: Todo;
  shelfView(): ShelfView | 'expired';
  clearFilters(): void;
  // ---- shelf/filter.ts、sort.ts
  /** 是否正在筛选（总控栏据此标出「只在筛选结果内切书」）。 */
  filtering(): boolean;
  /** 读取文件夹时间（排序用）。 */
  readFolderTimes: Todo;
  // ---- shelf/card.ts、bookcover.ts、cover.ts、bookpeek.ts
  refreshCard(book: Book): void;
  bookCover: Todo;
  coverBg: Todo;
  coverChanged: Todo;
  pickCover: Todo;
  /** 播放器当前位置是否可设为封面。 */
  canSetCover(player: unknown): boolean;
  bookPeek: { attach: Todo; show: Todo; hide: Todo };
  virtual: VirtualApi;
}
// 待 P3（shelf 组）填充：Todo 占位成员的签名（现状见各 install 里 ctx.X = … 的赋值处）。
