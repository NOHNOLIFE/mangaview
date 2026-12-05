import type { Book, BookId } from '../types/model.ts';
import type { EventBus } from '../types/events.ts';
import type { Lang, PrefAccess, PrefRegistry } from '../types/prefs.ts';
import type { ResourceResolver } from '../types/provider.ts';
import type { PlatformHost } from '../types/platform.ts';

export interface DiskTurn {
  readonly owner: boolean;
  turn(): Promise<void>;
  check(): Promise<boolean>;
  done(): void;
}
export type ReloadReason = 'reset' | 'merge' | 'replace' | 'clear' | 'repoint';

export interface CoreCtx {
  books: Map<BookId, Book>;
  persist(book: Book): Promise<void>;
  resolver: ResourceResolver;
  host: PlatformHost;
  expired(book: Book): boolean;
  readonly lang: Lang;
  t(key: string): string;
  fmt(key: string, vars: Record<string, string | number>): string;
  title(book: Book): string;
  get: PrefAccess['get'];
  put: PrefAccess['put'];
  prefs: PrefRegistry;
  on: EventBus['on'];
  emit: EventBus['emit'];
  disk: DiskTurn;
  /** 全局操作前通知其他窗口停止写入。 */
  hold(): Promise<void>;
  reloadOthers(reason: ReloadReason): void;
}
