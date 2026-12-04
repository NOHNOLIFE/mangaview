// 数据模型契约：书目记录（Book / Page）、书签、预设与备份文件的形状。只放类型，零运行时代码。
// 依据：src/core/{model,normalize,books,store,backup,virtual,sources,scan,loose,sidecars}.ts 与各模块实际读写的字段（2.2.24）。
// 字段标注：@sync 可同步的用户数据；@derived 由文件夹 / 播放器测得的派生数据（可重算，可同步但不触发 updatedAt）；
// @device 本机状态（句柄、会话标记），不同步；字段随书目一起存入 IndexedDB 'books'（结构化克隆），备份导出时句柄被剔除（core/backup.ts strip / noHandles）。
// 2.3.0 新增的类型位（schemaVersion、updatedAt、SourceLocator）：目前只有类型，没有写入。
// 不确定处写「待确认」。

// ---- 基础别名 -------------------------------------------------------------------------------------------
/** 书的唯一 id（crypto.randomUUID()）。 */
export type BookId = string;
/** 页名：页在一本书内的唯一、稳定标识（书签、阅读位置、播放位置都按它记），不一定是文件名；显示用 shownName，读文件用 fileOf。 */
export type PageName = string;
/** 毫秒时间戳（Date.now()）。 */
export type EpochMs = number;
/** 媒体时间，秒，毫秒精度。 */
export type Seconds = number;

/** 数据结构版本（2.3.0 起）：从 1 开始；读入时缺省按 1 处理（2.3.0 之前只有开发用的测试数据，不做转换）。以后升级在这里追加联合成员，并在 core/normalize.ts 写转换链。 */
export type SchemaVersion = 1;

export type Place = 'shelf' | 'library';
/** 页序的排序方式（book.sort 为本书自己的设置，null 表示跟随默认排序）。 */
export type SortMode = 'nameAsc' | 'nameDesc' | 'timeAsc' | 'timeDesc' | 'shuffle';
/** 页表实际的排序结果（book.ordered）：虚拟书恒为 'manual'；其余记录里缺省时按 'nameAsc'（core/model.ts orderOf）。 */
export type Ordered = SortMode | 'manual';
/** 页的类型：只按扩展名推导（core/model.ts kindOf / pageKind），不入库。 */
export type PageKind = 'image' | 'video' | 'audio';
export type MediaKind = 'video' | 'audio';

// ---- 数据源 ---------------------------------------------------------------------------------------------
/** 已有的数据源种类。'file-input'：文件选择器回退，只在本次会话持有 File（core/live.ts），不入库；'pack'：Web 下的压缩包（契约见 types/pack.ts）。 */
export type ProviderKind = 'fsa' | 'file-input' | 'pack' | 'tauri-fs' | 'tauri-archive' | 'http' | 'webdav';

/**
 * 可序列化的源标识（类型位）。Web 的 'fsa' 仍用句柄（Source.dir / LoosePage.handle，结构化克隆存入 IDB），locator 缺省即 { provider: 'fsa' }；
 * 其他数据源没有可持久化的句柄，靠 locator 重新定位。放置位置：Source.locator（每个源文件夹 / 压缩包 / 远端目录一个）、LoosePage.locator（散图页）。
 * 待确认：uri 的编码规则由各 provider 实现定（本阶段不写）；fingerprint 沿用 CoverFingerprint 的算法（文件名 + 大小 + 头部 64KB 摘要）时可与 Source.fp 合并，待 P2 评估。
 */
export interface SourceLocator {
  provider: ProviderKind;
  /** 序列化安全的定位串：相对路径 / 规范化路径 / 压缩包路径 / 远端 sourceId。 */
  uri: string;
  /** 跨机重新关联与校验用的轻量指纹。 */
  fingerprint?: string;
}

/**
 * 已持久化的目录 / 文件句柄的不透明视图：Web 下就是 FileSystemDirectoryHandle / FileSystemFileHandle（真实句柄可直接赋给它们），
 * core 一侧不得再调用 values()、getFile() 等具体方法——这些只出现在 platform/web 的 FsaProvider 里（P2 C2）。
 */
export interface DirRef {
  readonly kind: 'directory';
  readonly name: string;
}
export interface FileRef {
  readonly kind: 'file';
  readonly name: string;
}

/** 文件指纹：文件名、精确大小、头部 64KB 的 SHA-256（core/match.ts digest）：hash 为 `${hex24}:${size}`。用于恢复过期书、合并作品缺卷时认出同一个文件夹。 */
export interface CoverFingerprint {
  name: string;
  size: number;
  hash: string;
}

/** book.sources[] 的一项：一个直接包含内容的文件夹。单文件夹书只有 key 为 '' 的一项；合并作品有多项，key 为相对所选文件夹的路径。 */
export interface Source {
  /** @sync 卷的 key。 */
  key: string;
  /** @sync 文件夹名（识别与恢复用，不随书名编辑改变）。 */
  title: string | null;
  /** @sync 相对所选根目录的路径（浏览器拿不到绝对路径）。 */
  path?: string;
  /** @device 目录句柄；备份导入后、文件选择器回退时缺省（重新关联后补上）。 */
  dir?: DirRef;
  /** @derived 本卷的封面指纹（合并作品缺卷时恢复用）。 */
  fp?: CoverFingerprint;
  /** 非 FSA 数据源的定位串。压缩包：{ provider: 'pack', uri: 包内目录前缀（'' 为包根）, fingerprint: 包指纹 }。 */
  locator?: SourceLocator;
  /** @device 压缩包源：包文件的句柄，按卷序排列（单卷一项）；备份导出时剔除，恢复时按包指纹重新接回。 */
  file?: FileRef[];
  /** @device 压缩包源：包所在文件夹的句柄（随书存档写包旁的 .hib 用；启用新文件包时即导出的目标文件夹）；备份导出时剔除。 */
  parent?: DirRef;
  /** @sync 压缩包源：用户勾选「记住密码」后保存的密码（明文，随备份导出）；不记住的密码只在内存里。 */
  pass?: string;
  /** @derived 压缩包源：包里有加密条目（导入时由索引得出，不问密码；需要密码的书显示锁，打开时才问）。 */
  enc?: true;
  /** @device 仅本次会话：刷新时找不到这个文件夹；normalize 与备份导出时清掉。 */
  missing?: true;
}

// ---- 页 -------------------------------------------------------------------------------------------------
/** 与媒体配对的 PotPlayer 书签文件（.pbf）记录：page.pbf。 */
export interface PagePbf {
  /** 文件夹书里的 .pbf 文件名（同源文件夹内）。 */
  file?: string;
  /** @device 散图的 .pbf 句柄。 */
  handle?: FileRef;
  /** 上次读取时的文件大小 / 修改时间：都没变就不重读。 */
  size?: number;
  mtime?: EpochMs;
  /** 已处理过的条目时间（毫秒）：应用内删掉的书签不会被加回。 */
  done?: number[];
}
/** 外挂字幕配对项：page.subs[]（按文件名自然序）。 */
export interface PageSub {
  file: string;
  /** @device 散图的字幕句柄。 */
  handle?: FileRef;
}

/** 三种页共有的记录。图片 / 视频 / 音频不拆成不同的类型：页的类型按扩展名推导，不入库；媒体专有的字段（d、a、b、bad）对图片页不出现。 */
export interface PageBase {
  /** @sync 页名（见 PageName）：单文件夹书为文件名；合并作品为 `${src}/${文件名}`；散图可带相对目录前缀与区分序号；虚拟页为生成的 'v…'。 */
  name: PageName;
  /** @derived 图片 / 视频的原始宽高（px），载入后测得。 */
  w?: number;
  h?: number;
  /** @derived 媒体时长（秒）。 */
  d?: Seconds;
  /** @derived 文件大小（字节）：媒体页、散图用于去重与恢复。 */
  size?: number;
  /** @derived 文件修改时间（毫秒）；按时间排序或回退导入时才读。 */
  lastModified?: EpochMs;
  /** @derived 播放失败的记号 `${lastModified}:${size}`（文件没变就不再尝试）。 */
  bad?: string;
  /** @derived 取不到视频画面的记号，格式同 bad。 */
  vfail?: string;
  /** @derived 视频主音轨的编码名：`${stamp}=${编码名}`（stamp 同 bad；'none' 无音轨、'unknown' 认不出；规则见 core/audiofix.ts），文件没变就不再探测。 */
  ac?: string;
  /** @sync 媒体时间范围（秒）：页自己的时间轴就是 [a, b]；省略为文件开头 / 结尾。a > 0，b > a。 */
  a?: Seconds;
  b?: Seconds;
  /** 配对的 .pbf。 */
  pbf?: PagePbf;
  /** 配对的外挂字幕。 */
  subs?: PageSub[];
  /** 待确认：旧版 clip 字段 2.2.20 起不再写，读到忽略。 */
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
  /** 原文件名：页名带了相对目录前缀或区分序号（name !== file）时记下。 */
  file?: string;
  /** 来自文件夹时的相对目录。 */
  path?: string;
  /** 2.3.0 类型位。 */
  locator?: SourceLocator;
  src?: undefined;
  ref?: undefined;
}
/** 虚拟页对原页的引用：只指向非虚拟的书，不嵌套。 */
export interface PageRef {
  book: BookId;
  page: PageName;
}
/** 虚拟书里的页：没有源，取文件 / 字幕 / .pbf / 缩略图键都经 origin(page) 转到原页。 */
export interface VirtualPage extends PageBase {
  /** 原页的文件名（页的类型、显示名由它得出）。 */
  file: string;
  /** 原页的相对目录（有则抄一份）。 */
  path?: string;
  ref: PageRef;
  src?: undefined;
  handle?: undefined;
}
/**
 * 判别：页带 ref 即虚拟页（page.ref 窄化到 VirtualPage）；文件夹页与散图页在页上没有可判别的字段，由所属书决定（FolderBook.pages / LooseBook.pages）。
 * 带虚拟页的书一律先用 isVirtual(book)，不要用 book.sources.length（见 guide/engineering/data.md）。
 */
export type Page = FolderPage | LoosePage | VirtualPage;

// ---- 书签、播放位置、字幕选择 -----------------------------------------------------------------------------
interface BookmarkBase {
  /** 书签 id：crypto.randomUUID()，.pbf 导入的为 `pbf-${hash}-${ms}`（由页名与时间决定，多窗口导入不重复）。 */
  id: string;
  /** 所在页的页名。 */
  page: PageName;
  /** @sync */
  created: EpochMs;
  /** 2.3.0 类型位：用户修改书签（重命名等）时记下。 */
  updatedAt?: EpochMs;
}
/** 图片书签：f 为页内纵向位置（0..1）。没有 t（判别：t 缺省）。 */
export interface ImageBookmark extends BookmarkBase {
  f: number;
  /** 手动重命名后才有。 */
  name?: string;
  named?: true;
  t?: undefined;
}
/** 媒体书签：t 为媒体时间（秒）。判别：Number.isFinite(t)（marks/list.ts isMedia）。 */
export interface MediaBookmark extends BookmarkBase {
  t: Seconds;
  /** 自动名（书签N / 本地化）、.pbf 里的名称或用户改的名称。 */
  name: string;
  /** 用户手动改过名称（.pbf 不再自动改名）。 */
  named?: true;
  /** .pbf 里的原名（跟踪 .pbf 改名用）。 */
  pbfName?: string;
  /** 由 .pbf 导入。 */
  from?: 'pbf';
  f?: undefined;
}
export type Bookmark = ImageBookmark | MediaBookmark;
/** book.mediaPos[]：按页记的播放位置。 */
export interface MediaPosEntry {
  page: PageName;
  t: Seconds;
}
/** book.subPick[]：按页记的字幕选择（文件名）。 */
export interface SubPickEntry {
  page: PageName;
  f: string;
}

// ---- 封面 -----------------------------------------------------------------------------------------------
/** book.fp：默认封面的识别指纹与状态。 */
export interface BookFingerprint {
  /** 首个文件（不论类型）的指纹，恢复过期书用。 */
  cover?: CoverFingerprint;
  /** 默认封面的 WebP 已存在于 thumbs（`${id}:cover`）。 */
  thumb?: true;
  /** 画出默认封面的页名。 */
  pic?: PageName;
  /** pic 是视频时的画面来源（同 ThumbRecord.src）。 */
  src?: string;
  /** 只有音频：用文字封面，不存缩略图。 */
  text?: true;
}
/** book.customCover：用户指定的封面（缩略图在 thumbs 的 `${id}:custom`）。 */
export interface CustomCover {
  /** 来自哪个书签（id）；直接取当前画面为 null。 */
  bm: string | null;
  /** 高 / 宽。 */
  r: number;
  /** 设置时间（毫秒）：缓存签名用。 */
  at: EpochMs;
}

// ---- 书 -------------------------------------------------------------------------------------------------
export interface BookBase {
  /** 2.3.0 类型位：数据结构版本，写入时记下；缺省按 1。 */
  schemaVersion?: SchemaVersion;
  id: BookId;
  /** @sync 添加时间。 */
  added: EpochMs;
  /** 2.3.0 类型位：用户修改这条记录时的时间（只在用户意图的字段变化时更新，后台任务测得的派生字段不更新）。 */
  updatedAt?: EpochMs;
  /** @sync 书架 / 书库。 */
  place: Place;
  /** @sync 书的位次：越大越靠前；缺省按 added（shelf/order.ts）。 */
  rank?: number;
  /** @sync 文件夹名（识别用）；散图图集为 null。 */
  title: string | null;
  /** @sync 用户改的书名（显示用 core/locale.ts title()）；清空时删除。 */
  name?: string;
  /** @sync 相对所选根目录的路径。 */
  path?: string;
  /** @sync 评分 1..10，步长 0.5；缺省为未评分。 */
  rating?: number;
  /** @sync */
  tags: string[];
  /** @sync */
  bookmarks: Bookmark[];
  /** @sync 按页的播放位置。 */
  mediaPos: MediaPosEntry[];
  /** @sync 按页的字幕选择。 */
  subPick: SubPickEntry[];
  /** @sync 本书自己的排序设置；null 跟随默认。 */
  sort: SortMode | null;
  /** 页表实际的排序结果（设置变了、页表还没重排时与 sort 不同）。 */
  ordered?: Ordered;
  /** 跟随全局随机排序时对应的 defaultSort.revision。 */
  shuffleRevision?: number | string;
  /** @derived 文件夹时间（页的最大 lastModified）；页变了就删除重算。 */
  folderTime?: number;
  /** @derived */
  fp?: BookFingerprint;
  /** @derived 默认封面的高 / 宽（瀑布流用）。 */
  coverRatio?: number;
  /** @sync 用户指定的封面。 */
  customCover?: CustomCover;
  /** @sync 随书存档开着（shelf/bookhib.ts）：书目改动时镜像写到书根的 hibako.hib 或包旁的 <包名>.hib。只对单文件夹书、单压缩包书（及以导出的文件夹 / 包为根的合并作品）有效。 */
  hibSync?: true;
  /** 源列表：文件夹书 ≥ 1 项，散图图集与虚拟书为空。 */
  sources: Source[];
  /** 当前可见的页。 */
  pages: Page[];
  /** 暂时找不到的页：普通书里是找不到的源的页，虚拟书里是引用失效的页；记录保留、不显示，载入时 normalize 放回原位。 */
  parked?: Page[];
}
/** 文件夹书：单文件夹（sources 只有 key '' 一项）或合并作品（多项，key 非空）。 */
export interface FolderBook extends BookBase {
  virtual?: undefined;
  title: string;
  sources: [Source, ...Source[]];
  /** @device 合并作品当初所选的根文件夹句柄；备份导出时剔除。 */
  roots?: DirRef[];
  pages: Array<FolderPage>;
  parked?: Array<FolderPage>;
}
/** 散图图集：全应用只有一本；没有源，文件句柄记在每页上。 */
export interface LooseBook extends BookBase {
  virtual?: undefined;
  title: null;
  sources: [];
  pages: Array<LoosePage>;
  parked?: undefined;
}
/** 虚拟书：引用别的书里的页，没有源、不复制文件；ordered 恒为 'manual'，sort 恒为 null；完整页序是 order（页名数组）。 */
export interface VirtualBook extends BookBase {
  virtual: true;
  title: string;
  sort: null;
  ordered: 'manual';
  sources: [];
  pages: Array<VirtualPage>;
  parked?: Array<VirtualPage>;
  /** 完整页序（pages + parked 的页名）；core/virtual.ts settleRefs 维护。 */
  order?: PageName[];
}
/**
 * 判别：virtual: true → VirtualBook；散图与文件夹书靠 sources 是否为空区分（isLoose = !virtual && !sources.length），TS 无法按数组长度窄化对象，
 * 用 BookGuard 签名的守卫函数（core/sources.ts isLoose、core/virtual.ts isVirtual 实现）。三种书的 pages / parked 元素类型不同，联合后 indexOf / includes 的参数会收窄成 never：
 * 不分书种地按 Page[] 取页用 core/model.ts 的 pageList(book)（allPages 含暂存的页）。待确认：是否在 2.3.0 加一个冗余的 kind 字段简化窄化（本阶段不加，避免两份真相）。
 */
export type Book = FolderBook | LooseBook | VirtualBook;
export type BookGuard<T extends Book> = (book: Book | null | undefined) => book is T;

// ---- 用户数据（localStorage 里的数组 / 对象，随备份导出）--------------------------------------------------------
/** 书架筛选条件（shelf/criteria.ts）；mv2:shelfFilter 与 SearchPreset.f 共用。 */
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
/** 搜索预设（mv2:shelfPresets，BY_ID 合并）。 */
export interface SearchPreset {
  id: string;
  name: string;
  f: ShelfFilter;
  /** 2.3.0 类型位。 */
  updatedAt?: EpochMs;
}
/** 书架预设（mv2:shelfSets，BY_ID 合并）：书架上的书按显示顺序的 id。 */
export interface ShelfSet {
  id: string;
  name: string;
  ids: BookId[];
  /** 2.3.0 类型位。 */
  updatedAt?: EpochMs;
}
/** 收藏的播放列表（mv2:playlists，BY_ID 合并）：每段是一本书里连续的页。 */
export interface PlaylistRun {
  book: BookId;
  pages: PageName[];
}
export interface FavoritePlaylist {
  id: string;
  name: string;
  runs: PlaylistRun[];
  /** 2.3.0 类型位。 */
  updatedAt?: EpochMs;
}
/** 阅读位置（mv2:pos:<bookId>）：页名 + 页内位置（0..1）。 */
export interface ReadingAnchor {
  name: PageName;
  f: number;
}
/** 全局默认页序（mv2:defaultSort）；revision 在每次全局变更时换新（随机排序据此重排）。 */
export interface DefaultSort {
  mode: SortMode;
  revision: number | string;
}

// ---- 缩略图 ---------------------------------------------------------------------------------------------
/**
 * IndexedDB 'thumbs' 里的记录（键约定：`${bookId}:cover`（默认封面）| :custom（自定义封面）| :bm:${bookmarkId}（书签）| :vt:${pageName}（视频的图））。
 * 这四类都是记忆图（core/thumbkeys.ts）：用户数据，不随源文件变化作废，随自动备份（按摘要引用）、手动备份与随书存档保存。
 * 全部是压缩后的 WebP（宽 ≤ 320px，书签 ≤ 240px）。stamp 为 `${lastModified}:${size}`（截取时的源文件）。
 */
export interface ThumbRecord {
  blob: Blob;
  w: number;
  h: number;
  /** 旧版本写的 :vt: 记录才有（截取时源文件的 stamp）：带它的记录按现行规则定一次图，之后不再写、不因它作废。 */
  stamp?: string;
  /** :vt: 记录：画面来源（'bm:<id>@<t>' | 'auto@<a>' | 'auto' | 'set@<ms>'（「设置为视频的图」））。 */
  src?: string;
  /** 只有已停用的 :vp:（播放位置画面）记录有：画面所在的时间与记下的时间。不进备份；:vp: 记录启动后清掉，之后删去这两个字段。 */
  t?: Seconds;
  at?: EpochMs;
}

// ---- 备份文件（core/backup.ts）---------------------------------------------------------------------------
export interface BackupThumbEntry {
  key: string;
  w: number;
  h: number;
  /** MIME，缺省按 'image/webp'。 */
  type: string;
  /** base64 的 Blob 内容。stamp / src / t / at 不进备份（缩略图按记录的 key 补缺）。 */
  data: string;
}
/**
 * 自动备份里按摘要引用的记忆图（图本身在存储位置的 backups/images/<sum>.<扩展名>，core/backup.ts imageName）。
 * 导入时按摘要读回成缩略图记录；读不到的跳过。手动导出与「另存为文件」不用它，图直接写在 thumbs 里。
 */
export interface BackupImageEntry {
  key: string;
  /** 图内容的 SHA-256 前 16 字节（32 位小写十六进制，core/backup.ts imageSum）。 */
  sum: string;
  w: number;
  h: number;
  /** MIME（缺省按 'image/webp'），决定文件的扩展名。 */
  type: string;
}
/**
 * 备份文件的 JSON。format 是容器版本（现为 2；更高的拒绝导入 bakNewer）；2.3.0 另加 schemaVersion（数据结构版本，类型位）：
 * 高于本程序支持的拒绝，缺省按 1。books 已剔除句柄（strip + noHandles）；storage 是 localStorage 里除 mv2:deckLast 以外的 mv2: 键（值为原始字符串）。
 */
export interface BackupFile {
  app: 'MangaView';
  format: 2;
  schemaVersion?: SchemaVersion;
  /** ISO-8601。 */
  exported: string;
  /** 导出时的应用版本（自动备份写，据此在升级时另存一份；导入不读）。 */
  version?: string;
  /** 书的数量（写在 storage 之前，列自动备份时只读文件开头；导入不读）。 */
  count?: number;
  storage: Record<string, string>;
  books: Book[];
  /** 解析时可缺省。手动导出带全部记忆图；自动备份为空，图按摘要放在 images 里。 */
  thumbs?: BackupThumbEntry[];
  /** 自动备份：记忆图按摘要引用（解析时可缺省）。 */
  images?: BackupImageEntry[];
}
