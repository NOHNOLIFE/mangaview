// @sync 可同步用户数据；@derived 可重算派生数据（不触发 updatedAt）；@device 本机状态（不同步，备份导出时剔除）。

export type BookId = string;
/** 页在一本书内的唯一稳定标识（书签、进度均按它记），不一定是文件名；显示用 shownName，读文件用 fileOf。 */
export type PageName = string;
export type EpochMs = number;
export type Seconds = number;

/** 从 1 开始，缺省按 1 处理；升级时在此追加联合成员并在 core/normalize.ts 写转换链。 */
export type SchemaVersion = 1;

export type Place = 'shelf' | 'library';
/** null 表示跟随全局默认排序。 */
export type SortMode = 'nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'shuffle';
/** 虚拟书恒为 'manual'；其余缺省按 'nameAsc'。 */
export type Ordered = SortMode | 'manual';
/** 只按扩展名推导，不入库。 */
export type PageKind = 'image' | 'video' | 'audio';
export type MediaKind = 'video' | 'audio';

/** 'file-input' 仅在本次会话持有 File（core/live.ts），不入库。 */
export type ProviderKind = 'fsa' | 'file-input' | 'pack' | 'tauri-fs' | 'tauri-archive' | 'http' | 'webdav';

/**
 * Web 的 'fsa' 仍靠句柄定位（缺省即 { provider: 'fsa' }）；其余没有持久句柄的数据源靠它重新定位。
 */
export interface SourceLocator {
  provider: ProviderKind;
  /** 序列化安全的定位串：相对路径 / 规范化路径 / 压缩包路径 / 远端 sourceId。 */
  uri: string;
  /** 跨机重新关联与校验用的轻量指纹。 */
  fingerprint?: string;
}

/** 已持久化目录 / 文件句柄的不透明视图；core 一侧不得直接调用 values() / getFile() 等句柄方法，统一走 FsDriver。 */
export interface DirRef {
  readonly kind: 'directory';
  readonly name: string;
}
export interface FileRef {
  readonly kind: 'file';
  readonly name: string;
}

/** hash 为头部 64KB SHA-256 与大小的组合 `${hex24}:${size}`，用于恢复过期书或合并作品缺卷识别。 */
export interface CoverFingerprint {
  name: string;
  size: number;
  hash: string;
}

/** 单个直接含内容的源目录：单文件夹书仅 key '' 一项，合并作品有多项。 */
export interface Source {
  /** @sync 卷的 key。 */
  key: string;
  /** @sync 文件夹名（识别与恢复用，不随书名编辑改变）。 */
  title: string | null;
  /** @sync 相对所选根目录的路径（浏览器拿不到绝对路径）。 */
  path?: string;
  /** @device 目录句柄；备份导入或文件选择器回退时缺省。 */
  dir?: DirRef;
  /** @derived */
  fp?: CoverFingerprint;
  /** 非 FSA 数据源的定位串；压缩包的 uri 为包内目录前缀（'' 为包根）。 */
  locator?: SourceLocator;
  /** @device 压缩包源：按卷序排列的包文件句柄，导出时剔除，恢复时按包指纹重接。 */
  file?: FileRef[];
  /** @device 压缩包源：包所在目录句柄（用于写包旁 .hib 或启用导出包），导出时剔除。 */
  parent?: DirRef;
  /** @sync 压缩包源：勾选「记住密码」后明文保存，随备份导出；未记住的仅在内存。 */
  pass?: string;
  /** @derived 压缩包源：含加密条目（导入时由索引得出，打开时才问密码）。 */
  enc?: true;
  /** @device 仅本次会话：刷新时找不到，normalize 与备份导出时清掉。 */
  missing?: true;
}

/** 与媒体配对的 PotPlayer 书签文件（.pbf）记录。 */
export interface PagePbf {
  file?: string;
  /** @device */
  handle?: FileRef;
  /** 上次读取时的大小与修改时间，未变时不重读。 */
  size?: number;
  mtime?: EpochMs;
  /** 已处理过的条目时间（毫秒），确保应用内删除的书签不会在下次同步时被加回。 */
  done?: number[];
}
export interface PageSub {
  file: string;
  /** @device */
  handle?: FileRef;
}

/** 媒体专有字段（d、a、b、bad）不会出现在图片页上。 */
export interface PageBase {
  /** @sync */
  name: PageName;
  /** @derived */
  w?: number;
  h?: number;
  /** @derived */
  d?: Seconds;
  /** @derived */
  size?: number;
  /** @derived 仅在按时间排序或回退导入时读取。 */
  lastModified?: EpochMs;
  /** @derived 播放失败标记 `${lastModified}:${size}`（文件未变不再重试）。 */
  bad?: string;
  /** @derived 取不到视频画面标记，格式同 bad。 */
  vfail?: string;
  /** @derived 主音轨编码 `${stamp}=${编码名}`（'none' 无音轨、'unknown' 未知），文件未变不再探测。 */
  ac?: string;
  /** @sync 媒体时间范围 [a, b]（秒）；a > 0，b > a。 */
  a?: Seconds;
  b?: Seconds;
  pbf?: PagePbf;
  subs?: PageSub[];
}

/** 文件夹书（单文件夹或合并作品）里的页。 */
export interface FolderPage extends PageBase {
  /** 合并作品：所属源的 key；单文件夹书省略。 */
  src?: string;
  ref?: undefined;
  handle?: undefined;
}
/** 散图图集里的页（全应用只有一本散图图集）。文件句柄记在页上；文件选择器回退时没有句柄（本次会话的 File 在 core/live.ts）。 */
export interface LoosePage extends PageBase {
  /** @device */
  handle?: FileRef;
  /** 页名带了相对目录前缀或区分序号（name !== file）时记下原文件名。 */
  file?: string;
  path?: string;
  locator?: SourceLocator;
  src?: undefined;
  ref?: undefined;
}
/** 虚拟页对原页的引用：只指向非虚拟的书，不嵌套。 */
export interface PageRef {
  book: BookId;
  page: PageName;
}
/** 文件、字幕、.pbf 与缩略图键都经 origin(page) 转到原页。 */
export interface VirtualPage extends PageBase {
  file: string;
  path?: string;
  ref: PageRef;
  src?: undefined;
  handle?: undefined;
}
/**
 * 虚拟页可由 page.ref 判别，文件夹页与散图页则由所属书决定。
 * 判定虚拟书一律用 isVirtual(book)，不要用 book.sources.length（散图图集的 sources 也为空）。
 */
export type Page = FolderPage | LoosePage | VirtualPage;

interface BookmarkBase {
  /** .pbf 导入的 id 为 `pbf-${hash}-${ms}`，保证多窗口导入不重复。 */
  id: string;
  page: PageName;
  /** @sync */
  created: EpochMs;
  updatedAt?: EpochMs;
}
/** t 缺省时判别为图片书签；f 为页内纵向比例（0..1）。 */
export interface ImageBookmark extends BookmarkBase {
  f: number;
  name?: string;
  named?: true;
  t?: undefined;
}
/** Number.isFinite(t) 时判别为媒体书签；t 为媒体时间（秒）。 */
export interface MediaBookmark extends BookmarkBase {
  t: Seconds;
  name: string;
  /** 用户手动改名后，.pbf 不再自动覆盖名称。 */
  named?: true;
  /** .pbf 里的原名（用于跟踪改名）。 */
  pbfName?: string;
  from?: 'pbf';
  f?: undefined;
}
export type Bookmark = ImageBookmark | MediaBookmark;
export interface MediaPosEntry {
  page: PageName;
  t: Seconds;
}
export interface SubPickEntry {
  page: PageName;
  f: string;
}

export interface BookFingerprint {
  cover?: CoverFingerprint;
  /** 默认封面 WebP 已存在于 thumbs（`${id}:cover`）。 */
  thumb?: true;
  pic?: PageName;
  src?: string;
  /** 纯音频书用文字封面，不存缩略图。 */
  text?: true;
}
export interface CustomCover {
  bm: string | null;
  r: number;
  /** 用于缓存签名。 */
  at: EpochMs;
}

export interface BookBase {
  schemaVersion?: SchemaVersion;
  id: BookId;
  /** @sync */
  added: EpochMs;
  /** 仅用户意图的字段变化时更新，后台派生字段不更新。 */
  updatedAt?: EpochMs;
  /** @sync */
  place: Place;
  /** @sync 越大越靠前；缺省按 added。 */
  rank?: number;
  /** @sync 文件夹名（识别用）；散图图集为 null。 */
  title: string | null;
  /** @sync 用户重命名的书名；清空时删除。 */
  name?: string;
  /** @sync 相对所选根目录的路径。 */
  path?: string;
  /** @sync 评分 1..10，步长 0.5。 */
  rating?: number;
  /** @sync */
  tags: string[];
  /** @sync */
  bookmarks: Bookmark[];
  /** @sync */
  mediaPos: MediaPosEntry[];
  /** @sync */
  subPick: SubPickEntry[];
  /** @sync null 跟随全局默认排序。 */
  sort: SortMode | null;
  /** 设置变化但页表尚未重排时可与 sort 不同。 */
  ordered?: Ordered;
  shuffleRevision?: number | string;
  /** @derived 页的最大 lastModified；页变化时删除重算。 */
  folderTime?: number;
  /** @derived */
  fp?: BookFingerprint;
  /** @derived 默认封面高宽比（瀑布流布局用）。 */
  coverRatio?: number;
  /** @sync */
  customCover?: CustomCover;
  /** @sync 开启随书存档镜像写到 hibako.hib / <包名>.hib；仅单源书或以导出目录为根的合并作品有效。 */
  hibSync?: true;
  sources: Source[];
  pages: Page[];
  /** 暂存找不到的源或失效虚拟页的引用，载入时 normalize 放回原位，不丢书签。 */
  parked?: Page[];
}
export interface FolderBook extends BookBase {
  virtual?: undefined;
  title: string;
  sources: [Source, ...Source[]];
  /** @device 合并作品的根文件夹句柄；备份导出时剔除。 */
  roots?: DirRef[];
  pages: Array<FolderPage>;
  parked?: Array<FolderPage>;
}
/** 全应用至多一本，无源，句柄记在页上。 */
export interface LooseBook extends BookBase {
  virtual?: undefined;
  title: null;
  sources: [];
  pages: Array<LoosePage>;
  parked?: undefined;
}
export interface VirtualBook extends BookBase {
  virtual: true;
  title: string;
  sort: null;
  ordered: 'manual';
  sources: [];
  pages: Array<VirtualPage>;
  parked?: Array<VirtualPage>;
  /** pages + parked 的完整页序（settleRefs 维护）。 */
  order?: PageName[];
}
/**
 * TS 无法按数组长度窄化对象，需通过 isLoose / isVirtual 守卫区分；
 * 三种书的 pages / parked 联合后元素类型会收窄为 never，跨书种取页统一用 pageList(book)。
 */
export type Book = FolderBook | LooseBook | VirtualBook;
export type BookGuard<T extends Book> = (book: Book | null | undefined) => book is T;

export interface ShelfFilter {
  q: string;
  min: string;
  max: string;
  rmin: string;
  rmax: string;
  tags: string[];
  marked: boolean;
  kinds: PageKind[];
}
export interface SearchPreset {
  id: string;
  name: string;
  f: ShelfFilter;
  updatedAt?: EpochMs;
}
export interface ShelfSet {
  id: string;
  name: string;
  ids: BookId[];
  updatedAt?: EpochMs;
}
export interface PlaylistRun {
  book: BookId;
  pages: PageName[];
}
export interface FavoritePlaylist {
  id: string;
  name: string;
  runs: PlaylistRun[];
  updatedAt?: EpochMs;
}
export interface ReadingAnchor {
  name: PageName;
  f: number;
}
/** revision 在每次全局变更时换新，供随机排序重排。 */
export interface DefaultSort {
  mode: SortMode;
  revision: number | string;
}

/**
 * 键约定为 `${bookId}:cover` | `:custom` | `:bm:${bookmarkId}` | `:vt:${pageName}`，属于不随源文件作废的用户记忆图。
 */
export interface ThumbRecord {
  blob: Blob;
  w: number;
  h: number;
  /** 旧版 :vt: 记录的源文件 stamp；仅作按现行规则定图参考，不作废记录。 */
  stamp?: string;
  /** :vt: 画面来源（'bm:<id>@<t>' | 'auto@<a>' | 'auto' | 'set@<ms>'）。 */
  src?: string;
  /** 仅已停用的 :vp: 记录存在，启动清理后移除。 */
  t?: Seconds;
  at?: EpochMs;
}

export interface BackupThumbEntry {
  key: string;
  w: number;
  h: number;
  type: string;
  /** base64 的 Blob 内容（stamp / src / t / at 不进备份）。 */
  data: string;
}
/** 自动备份里按摘要引用的记忆图（图在存储位置的 backups/images/<sum>.<ext>）；读不到的跳过。 */
export interface BackupImageEntry {
  key: string;
  /** SHA-256 前 16 字节（32 位小写十六进制）。 */
  sum: string;
  w: number;
  h: number;
  type: string;
}
/**
 * format 为容器版本（更高的拒绝导入）；schemaVersion 缺省按 1。
 * count 写在 storage 之前，便于列自动备份时只读文件开头而不解析整份 JSON。
 */
export interface BackupFile {
  app: 'MangaView';
  format: 2;
  schemaVersion?: SchemaVersion;
  exported: string;
  /** 自动备份用于判断版本升级时另存一份，导入不读。 */
  version?: string;
  count?: number;
  storage: Record<string, string>;
  books: Book[];
  thumbs?: BackupThumbEntry[];
  images?: BackupImageEntry[];
}
