// 偏好与本地存储键的契约：PrefSchema（sync / layout / runtime 三类）与不属于偏好的 localStorage 数据键。只放类型，零运行时代码。
// 依据：core/prefs.ts 的登记 API（prefs.sync / prefs.add / prefs.runtime）与各模块 install 里的实际登记（登记处即默认值所在，core/prefs.ts 没有总表）。
// 存储：localStorage，键为 'mv2:' + 偏好键名（值 JSON）；运行时类 13 项合在一个键 'mv2:play'（对象）里。
// 值类型是「登记的合法形态」；磁盘上可能是坏数据，读取方仍要用各自的归一化函数兜底（modeOf、rateOf、loopOf、scopeOf、typesOf、markedOf、mergeOf、sideWidth、criteria.clean 等）。
// 默认值写在值类型后面的「默认」里；「无」表示登记时没给默认值，get(键) 取到 null，由读取方的归一化补出实际默认。
import type { BookId, DefaultSort, FavoritePlaylist, SearchPreset, ShelfFilter, ShelfSet } from './model.ts';

export type Lang = 'en' | 'zh' | 'ja' | 'ko';
export type PrefCategory = 'sync' | 'layout' | 'runtime';
/** 书格 / 缩略图格的显示模式（全图 / 填充 / 瀑布流）。 */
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
/** 合并进度条：on 开关；minutes 为 core/stitch.ts MINUTES 之一；force 强制切分。 */
export interface PlayMerge {
  on: boolean;
  minutes: 10 | 20 | 30 | 60 | 90 | 120 | 180;
  force: boolean;
}

/**
 * 设置类（prefs.sync / panels/settings.ts toggle）：跨窗口即时同步（别的窗口改动后调用 apply 并派发 'pref' 事件），随备份导出，「还原默认设置」清除。
 * 类型位：这一类是 2.3.0 多端同步的偏好部分（@sync）。
 */
export interface SyncPrefs {
  /** 界面语言：null 跟随浏览器。默认：无（detect(navigator.languages)）。reader/shell.ts:166 */
  lang: Lang | null;
  /** 默认页序。默认：{ mode: 'nameAsc', revision: 0 }。reader/sort.ts:122 */
  defaultSort: DefaultSort;
  /** 边缘呼出开关（toggle，默认 true）：顶 / 底 / 左 / 右。reader/toolbar.ts:264、reader/controlbar.ts:403、marks/dock.ts:396、reader/panel.ts:55 */
  edgeTop: boolean;
  edgeBottom: boolean;
  edgeLeft: boolean;
  edgeRight: boolean;
  /** 每次打开页面检查一次已授权的文件夹（toggle，默认 true）。shelf/refresh.ts:177（另由 app.ts、core/windows.ts 读取） */
  autoCheck: boolean;
  /** 专注模式（toggle，默认 true）。reader/focus.ts:17 */
  focusMode: boolean;
  /** 解压缓存上限（GB，1 / 2 / 5 / 10 / 20 / 50）。默认 5。panels/datadir.ts */
  packCacheMax: number;
  /** 自动备份（toggle，默认 true）。panels/autobackup.ts */
  autoBackup: boolean;
}

/** 布局类（prefs.add）：各窗口独立，最后写入的作为下次启动的值，随备份导出，「还原默认设置」清除。 */
export interface LayoutPrefs {
  /** 适应宽度。默认 true。reader/session.ts:97 */
  fit: boolean;
  /** 缩略图栏常驻。默认 false。reader/panel.ts:56 */
  preview: boolean;
  /** 缩略图栏宽度（px）。默认 190。reader/panel.ts:57 */
  width: number;
  /** 书架显示模式。默认 'fill'。shelf/shelf.ts:57 */
  shelfDisplay: TileMode;
  /** 当前页签（书架 / 书库 / 全部；「过期书籍」页签不存）。默认 'shelf'。shelf/shelf.ts:58 */
  shelfView: ShelfView;
  /** 筛选面板是否展开。默认 false。shelf/shelf.ts:59 */
  shelfPanel: boolean;
  /** 当前筛选条件。默认：无（criteria.clean → EMPTY）。shelf/shelf.ts:60 */
  shelfFilter: ShelfFilter | null;
  /** 当前搜索预设 id。默认：无。shelf/filter.ts:30 */
  shelfPreset: string | null;
  /** 当前书架预设 id。默认：无。shelf/shelfsets.ts:64 */
  shelfSet: string | null;
  /** 书架书签栏常驻。默认 false。marks/dock.ts:264 */
  shelfmarks: boolean;
  /** 书架书签栏宽度（px）。默认 260。marks/dock.ts:265 */
  shelfmarksWidth: number;
  /** 全屏缩略图 / 全屏书签的显示模式。默认：无（读取时取 'fit'）。reader/overview.ts:47 */
  ovPagesView: TileMode | null;
  ovMarksView: TileMode | null;
  /** 总控栏固定。默认 false。reader/controlbar.ts:369 */
  cbPin: boolean;
  /** 播放器窗口的大小。默认：无（core/deck.ts FRAME 480×540）。media/deck.ts:54 */
  deckWindow: WindowSize | null;
  /** 播放器模式的「固定」三段。默认：无（读取时取 'bar'）。media/deckview.ts:136 */
  deckPin: DeckPin | null;
  /** 播放列表宽度（px，160..420）。默认 220（core/deck.ts SIDE）。media/decklist.ts:52 */
  deckSide: number;
  /** 导出书籍的形式：文件夹 / 只存储的压缩包（core/exportplan.ts ExportForm）。默认 'folder'。shelf/export.ts */
  exportForm: 'folder' | 'cbz';
  /** 导出后启用新文件包（shelf/repoint.ts）。默认 false。shelf/export.ts */
  exportRepoint: boolean;
}

/**
 * 运行时类（prefs.runtime）：全部存在 localStorage 的 'mv2:play' 一个键（对象）里；窗口第一次读时载入一次，之后只读写本窗口内存，
 * 别的窗口的写入不理会；put 任何一项即写回本窗口整套。「还原默认设置」清除这个键。
 */
export interface RuntimePrefs {
  /** 总控栏模式。默认：无（modeOf → 'mixed'）。reader/transport.ts:21 */
  playMode: PlayMode | null;
  /** 滚动速率 0.2–4.0。默认：无（rateOf → 1）。 */
  scrollRate: number | null;
  /** 播放速率 0.5–3.0。默认：无（rateOf → 1）。 */
  playRate: number | null;
  /** 单文件模式。默认：无（false）。 */
  singleFile: boolean | null;
  /** 循环方式。默认：无（loopOf → 'book'）。 */
  loopMode: LoopMode | null;
  /** 音量 0..1。默认 1。media/volume.ts:11 */
  volume: number;
  /** 静音。默认 false。media/volume.ts:11 */
  muted: boolean;
  /** 自动播放。默认 false。media/autoplay.ts:95 */
  autoplay: boolean;
  /** 播放范围。默认：无（scopeOf → 'list'）。media/queue.ts:83 */
  playScope: PlayScope | null;
  /** 播放类型过滤（空 = 全部）。默认：无（typesOf → []）。 */
  playTypes: Array<'audio' | 'video'> | null;
  /** 只播有书签的。默认：无（markedOf → false）。 */
  playMarked: boolean | null;
  /** 合并进度条。默认：无（mergeOf → { on: false, minutes: 30, force: false }）。media/merge.ts:35 */
  playMerge: PlayMerge | null;
  /** 字幕开关。默认 true。media/subtitles.ts:266 */
  subs: boolean;
}

/** 全部登记的偏好：键名与值类型。get(键) 的返回类型即 PrefSchema[键]（未给默认值的键可能为 null）。 */
export type PrefSchema = SyncPrefs & LayoutPrefs & RuntimePrefs;
export type PrefKey = keyof PrefSchema;
export type SyncPrefKey = keyof SyncPrefs;
export type LayoutPrefKey = keyof LayoutPrefs;
export type RuntimePrefKey = keyof RuntimePrefs;

/** 偏好的读写（ctx.get / ctx.put 的强类型形态；数据类的键见 UserDataSchema，另有重载）。 */
export interface PrefAccess {
  get<K extends PrefKey>(key: K): PrefSchema[K];
  /** 数据类的键（总是读最新值，没有登记的默认值）。 */
  get<K extends UserDataKey>(key: K, fallback: UserDataSchema[K]): UserDataSchema[K];
  get<K extends PrefKey>(key: K, fallback: PrefSchema[K]): PrefSchema[K];
  put<K extends PrefKey>(key: K, value: PrefSchema[K]): void;
  put<K extends UserDataKey>(key: K, value: UserDataSchema[K]): void;
  dropKey(key: PrefKey | UserDataKey): void;
}
/**
 * 偏好登记表（ctx.prefs）：一个具名对象（core/prefs.ts），不再是被改造的 Set<string>；has / 迭代只在 core/prefs.ts 内部和还原默认设置里用。
 */
export interface PrefRegistry {
  /** 设置类。apply 在别的窗口改动后调用（值已按登记的默认值补全）。 */
  sync<K extends SyncPrefKey>(key: K, apply: ((value: SyncPrefs[K]) => void) | null, def?: SyncPrefs[K]): PrefRegistry;
  /** 布局类。以 '*' 结尾的键登记整个前缀（目前没有使用）。 */
  add<K extends LayoutPrefKey>(key: K, def?: LayoutPrefs[K]): PrefRegistry;
  /** 运行时类。 */
  runtime<K extends RuntimePrefKey>(key: K, def?: RuntimePrefs[K]): PrefRegistry;
  /** 立刻把本窗口的整套运行时类偏好写回（窗口副本在新开窗口前调用）。 */
  save(): void;
  /** 补全：这个键是不是登记过的偏好（不含运行时类的单项键，它们合在 'play' 一个键里；现状 Set.has，测试与 ctx 使用）。 */
  has(key: string): boolean;
}

// ---- 不属于偏好的 localStorage 数据键（不随「还原默认设置」清除）----------------------------------------------------------
/** 用户数据 / 会话数据键：值 JSON；全部进备份（'deckLast' 除外），导入时的规则见 core/backup.ts。 */
export interface UserDataSchema {
  /** 最近打开的书。备份：合并时跳过，替换时还原。 */
  last: BookId | null;
  /** 搜索预设（BY_ID：合并时按 id 取并集）。 */
  shelfPresets: SearchPreset[];
  /** 书架预设（BY_ID）。 */
  shelfSets: ShelfSet[];
  /** 收藏的播放列表（BY_ID）。 */
  playlists: FavoritePlaylist[];
  /** 最近用的标签（至多 12 个）。 */
  recentTags: string[];
  /** 句柄完好时的浏览器主版本号（说明句柄失效是哪次更新之后的事）。待确认：算本机状态还是用户数据——现状会进备份。 */
  ua: string;
}
export type UserDataKey = keyof UserDataSchema;
/** 按书记的阅读位置：'pos:<bookId>'；备份合并时只补缺。 */
export type ReadingPosKey = `pos:${BookId}`;
/** 只描述本机窗口状态的键（不进备份，导入也不动）。 */
export interface DeviceDataSchema {
  /** 上次关闭应用窗口时播放器模式的外框。 */
  deckLast: { before: WindowRect | null; frame: WindowRect | null };
}
export interface WindowRect extends WindowSize {
  x: number;
  y: number;
}

/** sessionStorage 键（跨一次重新载入的提示，读后即删）：不进备份。 */
export interface SessionSchema {
  /** 还原默认设置后显示「已还原」。 */
  'mv2:reset': '1';
  /** 播放器模式下重新载入时保留进入前的外框（media/deck.ts）。 */
  'mv2:deckMode': { before: WindowRect | null };
  /** 别的窗口发起的全局操作后重新载入的原因（core/windows.ts；注意没有 mv2: 前缀）。 */
  'mv-reloaded': 'reset' | 'merge' | 'replace' | 'clear' | 'repoint';
  /** 备份导入后重新载入时显示的结果（panels/backup.ts；没有 mv2: 前缀）。 */
  'mv-backup-result': [key: string, vars: Record<string, string | number>, relink: boolean];
}
