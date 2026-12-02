// core/ 在 ctx 上的成员契约（切片）：书目、存档、文案、偏好、事件、多窗口。
// 只放类型，零运行时代码；只能 import type 自 ../types/*.ts。成员按「谁在 install / app.ts 里把它放上 ctx」划分，ctx.ts 把各目录切片拼成完整 Ctx。
// 标「待 P3 填充」的成员目前只定了名字与归属（签名用 Todo 占位），由负责该目录的 P3 组按实际实现补全，并把用到的数据形状回写到 ../types/。
import type { Book, BookId, Page } from '../types/model.ts';
import type { EventBus } from '../types/events.ts';
import type { Lang, PrefAccess, PrefRegistry } from '../types/prefs.ts';
import type { LegacyThumbsFn } from '../types/storage.ts';
import type { ResourceResolver } from '../types/provider.ts';
import type { PlatformHost } from '../types/platform.ts';

/** 多窗口的后台读盘轮次（core/windows.ts）：读盘类后台任务每一项开始前 await turn()。 */
export interface DiskTurn {
  readonly owner: boolean;
  /** 持有锁且窗口可见时才返回。 */
  turn(): Promise<void>;
  /** 启动时的全量检查是否由本窗口来做。 */
  check(): Promise<boolean>;
  /** 全量检查做完了（通知其他窗口）。 */
  done(): void;
}
export type ReloadReason = 'reset' | 'merge' | 'replace' | 'clear';

export interface CoreCtx {
  /** 内存里的全部书（id → 书，原地修改的 Map，core/books.ts 导出；P1 草案误写为数组，已按代码改正）。 */
  books: Map<BookId, Book>;
  /** 保存一本书（现状 save([book])；P2 C1：经 BookRepository.update 的逐字段合并）。 */
  persist(book: Book): Promise<void>;
  /** 取页对应的 File（现状 core/sources.ts；P2 C2 并入 ResourceResolver.file，之后随 openMedia / openImage 取代）。 */
  source(book: Book, page: Page): Promise<File>;
  /** 读取的统一入口（P2 C2 补全）：openMedia / openImage / openText / stat（P3 各组从 ctx.source 迁过来），file 即 source。装配见 core/provider.ts installSources。 */
  resolver: ResourceResolver;
  /** 宿主能力（文件选择与保存、窗口、系统、更新）：app.ts 装配时注入的 PlatformHost（Web 实现见 platform/web/webHost.ts）。 */
  host: PlatformHost;
  /** 书是否过期（句柄失效 / 找不到源），core/status.ts。 */
  expired(book: Book): boolean;
  // ---- 文案
  readonly lang: Lang;
  t(key: string): string;
  fmt(key: string, vars: Record<string, string | number>): string;
  title(book: Book): string;
  // ---- 偏好（登记表 prefs 见 ../types/prefs.ts）
  get: PrefAccess['get'];
  put: PrefAccess['put'];
  prefs: PrefRegistry;
  // ---- 缩略图缓存（现状 core/store.ts 的 thumbs(method, …)；P2 C1 换成 ThumbCache）
  thumbs: LegacyThumbsFn;
  // ---- 事件
  on: EventBus['on'];
  emit: EventBus['emit'];
  // ---- core/windows.ts 安装
  disk: DiskTurn;
  /** 全局操作（还原默认设置、导入备份、清空）之前：让其他窗口停止写入。 */
  hold(): Promise<void>;
  /** 全局操作之后：让其他窗口重新载入。 */
  reloadOthers(reason: ReloadReason): void;
}
