// 偏好键为 'mv2:' + key；runtime 类 13 项合存于 'mv2:play'；磁盘上可能存有坏数据，读取方仍须归一化兜底。
import type { BookId, DefaultSort, FavoritePlaylist, SearchPreset, ShelfFilter, ShelfSet } from './model.ts';

export type Lang = 'en' | 'zh' | 'ja' | 'ko';
export type PrefCategory = 'sync' | 'layout' | 'runtime';
export type TileMode = 'fit' | 'fill' | 'masonry';
export type ShelfView = 'shelf' | 'library' | 'all';
export type PlayMode = 'comic' | 'mixed' | 'media';
export type LoopMode = 'file' | 'book' | 'books';
export type PlayScope = 'file' | 'list' | 'books';
export type DeckPin = 'bar' | 'all' | 'none';
export interface WindowSize {
  width: number;
  height: number;
}
export interface PlayMerge {
  on: boolean;
  minutes: 10 | 20 | 30 | 60 | 90 | 120 | 180;
  force: boolean;
}

/** @sync 跨窗口即时同步并触发 apply 与 'pref' 事件，随备份导出，「还原默认设置」清除。 */
export interface SyncPrefs {
  /** null 表示跟随浏览器语言。 */
  lang: Lang | null;
  defaultSort: DefaultSort;
  edgeTop: boolean;
  edgeBottom: boolean;
  edgeLeft: boolean;
  edgeRight: boolean;
  autoCheck: boolean;
  focusMode: boolean;
  /** 解压缓存上限（GB）。 */
  packCacheMax: number;
  autoBackup: boolean;
}

/** 各窗口独立，最后写入作为下次启动值，随备份导出，「还原默认设置」清除。 */
export interface LayoutPrefs {
  fit: boolean;
  preview: boolean;
  width: number;
  shelfDisplay: TileMode;
  /** 「过期书籍」页签不持久化。 */
  shelfView: ShelfView;
  shelfPanel: boolean;
  shelfFilter: ShelfFilter | null;
  shelfPreset: string | null;
  shelfSet: string | null;
  shelfmarks: boolean;
  shelfmarksWidth: number;
  ovPagesView: TileMode | null;
  ovMarksView: TileMode | null;
  cbPin: boolean;
  deckWindow: WindowSize | null;
  deckPin: DeckPin | null;
  deckSide: number;
  exportForm: 'folder' | 'cbz';
  exportRepoint: boolean;
}

/**
 * 全部存于 localStorage 'mv2:play'；窗口首次读取时载入一次，之后仅读写本窗口内存，忽略其他窗口写入；
 * 任一项 put 即写回整套。「还原默认设置」清除此键。
 */
export interface RuntimePrefs {
  playMode: PlayMode | null;
  scrollRate: number | null;
  playRate: number | null;
  singleFile: boolean | null;
  loopMode: LoopMode | null;
  volume: number;
  muted: boolean;
  autoplay: boolean;
  playScope: PlayScope | null;
  playTypes: Array<'audio' | 'video'> | null;
  playMarked: boolean | null;
  playMerge: PlayMerge | null;
  subs: boolean;
}

/** 未在登记时提供默认值的键 get() 可能返回 null。 */
export type PrefSchema = SyncPrefs & LayoutPrefs & RuntimePrefs;
export type PrefKey = keyof PrefSchema;
export type SyncPrefKey = keyof SyncPrefs;
export type LayoutPrefKey = keyof LayoutPrefs;
export type RuntimePrefKey = keyof RuntimePrefs;

export interface PrefAccess {
  get<K extends PrefKey>(key: K): PrefSchema[K];
  get<K extends UserDataKey>(key: K, fallback: UserDataSchema[K]): UserDataSchema[K];
  get<K extends PrefKey>(key: K, fallback: PrefSchema[K]): PrefSchema[K];
  put<K extends PrefKey>(key: K, value: PrefSchema[K]): void;
  put<K extends UserDataKey>(key: K, value: UserDataSchema[K]): void;
  dropKey(key: PrefKey | UserDataKey): void;
}
export interface PrefRegistry {
  sync<K extends SyncPrefKey>(key: K, apply: ((value: SyncPrefs[K]) => void) | null, def?: SyncPrefs[K]): PrefRegistry;
  add<K extends LayoutPrefKey>(key: K, def?: LayoutPrefs[K]): PrefRegistry;
  runtime<K extends RuntimePrefKey>(key: K, def?: RuntimePrefs[K]): PrefRegistry;
  /** 立刻写回本窗口运行时类偏好（新开窗口副本前调用）。 */
  save(): void;
  /** 不含合在 'play' 中的单个运行时键。 */
  has(key: string): boolean;
}

/** 不属于偏好（不随「还原默认设置」清除），除 'deckLast' 外全部进备份。 */
export interface UserDataSchema {
  /** 备份合并时跳过，替换时还原。 */
  last: BookId | null;
  shelfPresets: SearchPreset[];
  shelfSets: ShelfSet[];
  playlists: FavoritePlaylist[];
  recentTags: string[];
  /** 句柄完好时的浏览器主版本号，用于排查浏览器更新导致的句柄失效。 */
  ua: string;
}
export type UserDataKey = keyof UserDataSchema;
export type ReadingPosKey = `pos:${BookId}`;
/** 仅描述本机窗口状态，不进备份且导入不动。 */
export interface DeviceDataSchema {
  deckLast: { before: WindowRect | null; frame: WindowRect | null };
}
export interface WindowRect extends WindowSize {
  x: number;
  y: number;
}

/** 跨一次重载的提示（读后即删），不进备份。 */
export interface SessionSchema {
  'mv2:reset': '1';
  'mv2:deckMode': { before: WindowRect | null };
  /** 无 mv2: 前缀。 */
  'mv-reloaded': 'reset' | 'merge' | 'replace' | 'clear' | 'repoint';
  /** 无 mv2: 前缀。 */
  'mv-backup-result': [key: string, vars: Record<string, string | number>, relink: boolean];
}
