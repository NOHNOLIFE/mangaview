// 启动装配：建立 ctx（各模块共用的上下文），按顺序安装各模块，载入书目并打开上次读的书。
// 书目与保存、阅读位置、导入、刷新、键鼠输入等都在各自的模块里，这里不放功能代码。
import { natural } from './core/model.ts';
import { initStorage } from './core/store.ts';
import {
  createWebPlatform,
  createFsaDriver,
  createFsaProvider,
  createPackCache,
  createStreamHost,
} from './platform/web/index.ts';
import { createPackProvider } from './pack/provider.ts';
import { isPackName } from './pack/volumes.ts';
import { usePacks } from './core/scan.ts';
import { installSources } from './core/provider.ts';
import { t, fmt, title, lang, initLocale } from './core/locale.ts';
import { listeners, emit } from './core/events.ts';
import type { Ctx } from './types/ctx.ts';
import type { EventHandler, EventName } from './types/events.ts';
import { expired, probeAll } from './core/status.ts';
import { prefs, prefix, get, put } from './core/prefs.ts';
import { books, persist, load } from './core/books.ts';
import { main, shelf, make, icon, iconButton, safe, sayKey, fade, showing, settled, holdRing } from './ui/dom.ts';
import { confirm } from './ui/confirm.ts';
import { installIcons } from './ui/icons.ts';
import { getThumb, saveThumb, makeThumb } from './reader/thumbs.ts';
import { installFrames } from './reader/frames.ts';
import { current, view, createView, select, readingList, flush } from './reader/session.ts';
import { localize, accessState, markProbed } from './reader/shell.ts';
import { actions } from './reader/actions.ts';
import { bindBar } from './reader/toolbar.ts';
import { refreshAll, packBroken, packChanged } from './shelf/refresh.ts';
import { install as prefsSync } from './core/prefs.ts';
import { install as bookStore } from './core/books.ts';
import { install as session } from './reader/session.ts';
import { install as bookEvents } from './reader/bookevents.ts';
import { install as zones } from './reader/zones.ts';
import { install as readerShell } from './reader/shell.ts';
import { install as pageSort } from './reader/sort.ts';
import { install as sidePanel } from './reader/panel.ts';
import { install as importer } from './shelf/import.ts';
import { install as filePick } from './shelf/pick.ts';
import { install as dropImport } from './shelf/drop.ts';
import { install as folderRefresh } from './shelf/refresh.ts';
import { install as bookRemove } from './shelf/remove.ts';
import { install as virtualBooks } from './shelf/virtual.ts';
import { install as actionTable } from './reader/actions.ts';
import { install as dragScroll } from './ui/dragscroll.ts';
import { install as readerNav } from './reader/nav.ts';
import { install as keyInput } from './reader/keys.ts';
import { install as windows } from './core/windows.ts';
import { install as shelfUI } from './shelf/shelf.ts';
import { install as settingsPanel } from './panels/settings.ts';
import { install as backup } from './panels/backup.ts';
import { install as dataDir } from './panels/datadir.ts';
import { install as autoBackup } from './panels/autobackup.ts';
import { install as bookHib } from './shelf/bookhib.ts';
import { install as storagePanel } from './panels/storage.ts';
import { install as packPass } from './shelf/packpass.ts';
import { install as fileCard } from './media/filecard.ts';
import { install as bookPeek } from './shelf/bookpeek.ts';
import { install as bookmarks } from './marks/bookmarks.ts';
import { install as markRange } from './marks/range.ts';
import { install as addTo } from './marks/addto.ts';
import { install as focusMode } from './reader/focus.ts';
import { install as overview } from './reader/overview.ts';
import { install as helpPanel } from './panels/help.ts';
import { install as coverPicker } from './shelf/cover.ts';
import { install as toolPanel } from './reader/toolbar.ts';
import { install as transport } from './reader/transport.ts';
import { install as appUpdate } from './reader/update.ts';
import { install as runEngine } from './reader/engine.ts';
import { install as singleFile } from './reader/single.ts';
import { install as controlBar } from './reader/controlbar.ts';
import { install as mediaPlayer } from './media/media.ts';
import { install as fileBar } from './reader/filebar.ts';
import { install as playerMode } from './media/deck.ts';
import { install as pbfImport } from './marks/pbf.ts';
import { install as navHistory } from './reader/navhistory.ts';

// 装配：存储与宿主能力的 Web 实现（platform/web/）在这里创建、注入 core/（连接不再在模块加载时打开）。须先于下面任何偏好 / 书目的读写。
const platform = createWebPlatform();
initStorage(platform.storage);
initLocale(platform.storage.kv, platform.host.system.languages); // 界面语言：此前只按浏览器语言，这里读设置里固定的语言
// 数据源与读取：FSA provider 的驱动注入 core（句柄不再被 core 直接调用）；压缩包（'pack'）经 FSA 驱动取包文件，缓存与流式地址见 platform/web/。
const fsaDriver = createFsaDriver();
const packs = createPackProvider({
  getFile: (ref) => fsaDriver.getFile(ref),
  permission: (ref, ask) => (ask ? fsaDriver.requestPermission(ref) : fsaDriver.queryPermission(ref)),
  cache: () => ctx.dataDir.cache(), // 用到时 ctx 已装配
  stream: createStreamHost(),
  password: async (src, fp) => ctx.packPass.candidates(src, fp), // 候选密码：本书与所有书记住的、本次输入过的（shelf/packpass.ts）
  changed: (src, fp) => packChanged(src, fp), // 包变了：更新记录里的包指纹并保存（shelf/refresh.ts）
  broken: (src) => packBroken(src), // 包损坏或丢失：标记源失效、归入过期书籍，保留原包指纹（shelf/refresh.ts）
});
usePacks(packs, isPackName); // 导入时扫描压缩包、刷新时列压缩包源（core/scan.ts）
const resolver = installSources({ fsa: createFsaProvider(), pack: packs });
localize();
installIcons();
const ring = holdRing();
createView();
// 装配这一刻还没有的 ctx 成员：由后装的模块在 install 里补上（见下方「其余成员」的清单），或由本文件的启动流程设置。
// 这个清单之外的成员必须在下面的字面量里给出（类型检查会对不上就报错）；新加的由模块安装的成员也加进这里。
type Installed =
  | 'started'
  | 'disk'
  | 'hold'
  | 'reloadOthers'
  | 'shelfView'
  | 'filtering'
  | 'clearFilters'
  | 'refreshCard'
  | 'pickCover'
  | 'virtual'
  | 'shelfGo'
  | 'listView'
  | 'readFolderTimes'
  | 'bookCover'
  | 'coverBg'
  | 'coverChanged'
  | 'canSetCover'
  | 'bookPeek'
  | 'marks'
  | 'shelfmarks'
  | 'range'
  | 'addTo'
  | 'pbf'
  | 'overview'
  | 'frames'
  | 'transport'
  | 'engine'
  | 'single'
  | 'controlBar'
  | 'fileBar'
  | 'fold'
  | 'motion'
  | 'nav'
  | 'media'
  | 'player'
  | 'mediaTile'
  | 'pageHold'
  | 'deck'
  | 'fileCard'
  | 'dataDir'
  | 'autoBackup'
  | 'packPass';
// 功能模块共用的上下文。成员按归属分组；名称和含义是模块间的约定，不随文件调整而改。
const assembled: Omit<Ctx, Installed> = {
  // ---- 书目与当前书（core/books.ts、reader/session.ts）
  books,
  get current() {
    return current;
  },
  select,
  readingList,
  persist,
  flush,
  // ---- 正文与阅读区外壳（reader/）
  view,
  main,
  shelf,
  resolver,
  host: platform.host,
  actions,
  // ---- 书的状态（core/status.ts）
  expired,
  // ---- 文案与界面小工具（core/locale.ts、reader/shell.ts、ui/dom.ts）
  get lang() {
    return lang;
  },
  t,
  fmt,
  title,
  sayKey, // 提示条（ui/dom.ts）：只给 core/ 用，别的模块直接 import say / sayKey
  make,
  icon,
  iconButton,
  safe,
  confirm, // ui/confirm.ts：自绘确认框，不用浏览器原生的 confirm
  ring,
  fade,
  showing,
  settled,
  // ---- 偏好（core/prefs.ts）
  get,
  put,
  prefs,
  // ---- 缩略图（reader/thumbs.ts、frames.ts；缓存经 storage().thumbs）
  getThumb,
  saveThumb,
  makeThumb,
  // ---- 登记点。keys：{down(e)→true 表示已处理, up(e), blur()}；settings：设置面板条目，见下方 settings 描述；on / emit：模块间的事件
  keys: [],
  settings: [],
  on<K extends EventName>(type: K, fn: EventHandler<K>) {
    ((listeners[type] ??= []) as Array<EventHandler<K>>).push(fn);
  },
  emit,
  // ---- 由后装的模块提供：这里先放默认值，安装后被覆盖
  orderBooks: (list) => list.sort((a, b) => natural(title(a), title(b))), // 书架页（shelf/sort.ts）：按书的位次排成显示顺序
  matchFilter: () => true, // 书架页（shelf/）：是否符合书架页的筛选条件
  drawShelf() {}, // 书架页（shelf/）：重绘书架页
  redrawShelf() {
    ctx.drawShelf(); // 书架没打开时 draw 什么也不做
  },
};
// 全文件唯一的 ctx 断言：Installed 里的成员在下面各模块 install 时补上，之后才会有人读它们；类型上视作完整的 Ctx。
const ctx = assembled as Ctx;
// 其余成员由各模块安装时添加：
// - windows.ts：disk（后台读盘的轮次）、hold / reloadOthers（全局操作前后通知其他窗口）
// - 书架页（shelf/）：shelfView、filtering、clearFilters、refreshCard；cover.ts：pickCover；shelf/virtual.ts：virtual（虚拟书）
// - bookmarks.ts：marks、shelfmarks；overview.ts：overview；frames.ts：frames；pbf.ts：pbf
// - transport.ts：transport（总控的状态与驱动器）；single.ts：single（单文件模式）；controlbar.ts：controlBar
// - media.ts：media、player、mediaTile、pageHold；filecard.ts：fileCard（文件详情框）；shelf/bookpeek.ts：bookPeek（书详情框）；deck.ts：deck（播放器模式）
// - reader/navhistory.ts：nav（后退 / 前进）；shelf.ts：shelfGo（切到书架页签）
// - panels/datadir.ts：dataDir（数据文件夹：解压缓存 cache）；panels/autobackup.ts：autoBackup（导入、清除前另存，换文件夹时问恢复）
// - shelf/packpass.ts：packPass（压缩包密码：锁、解锁、候选密码、启动清理）
// - 本文件启动流程：started（启动完成）
prefsSync(ctx, platform.host.windows);
readerShell(ctx);
pageSort();
bookStore(ctx);
session(ctx);
bookEvents(ctx); // 须在其余模块之前：书目事件先到阅读区
zones(ctx);
sidePanel(ctx);
importer(ctx);
filePick(platform.host.files);
dropImport(platform.host.files);
folderRefresh(ctx);
bookRemove(ctx);
virtualBooks(ctx);
actionTable(ctx);
bindBar();
dragScroll();
readerNav(ctx);
keyInput(ctx);
// 设置条目：{id,group,label(文案 key),type:'toggle'|'choice'|'button',options:[{value,label|text}],get(),set(v),run()}，各模块在 install 里登记到 ctx.settings；
// 开关用 panels/settings.ts 的 toggle 登记（偏好与条目一处完成）。
await load();
// 功能模块：各自导出 install(ctx)，按依赖顺序安装。
windows(ctx, platform.host.windows);
shelfUI(ctx);
settingsPanel(ctx);
dataDir(ctx, (max) => createPackCache(platform.host.data, max)); // 「存储与备份」面板各组的行按登记顺序：位置在前
backup(ctx);
autoBackup(ctx);
bookHib(ctx); // 随书存档：书目改动时镜像写到书旁的 .hib（持锁的窗口写）
storagePanel(ctx);
packPass(ctx, packs);
fileCard(ctx);
bookPeek(ctx);
bookmarks(ctx);
markRange(ctx);
addTo(ctx);
focusMode(ctx);
overview(ctx);
helpPanel(ctx);
coverPicker(ctx);
toolPanel(ctx);
transport(ctx);
runEngine(ctx);
singleFile(ctx);
controlBar(ctx);
mediaPlayer(ctx);
fileBar(ctx);
playerMode(ctx);
installFrames(ctx);
pbfImport(ctx);
navHistory(ctx);
const testHook = globalThis as typeof globalThis & { __mvTest?: unknown; mvCtx?: Ctx };
if (testHook.__mvTest) testHook.mvCtx = ctx; // 测试钩子：测试页先设 __mvTest（tests/media-fixtures.mjs 的 CTX_HOOK），装配完成后把 ctx 交给它

await probeAll([...books.values()]);
markProbed();
ctx.virtual.settle(); // 引用失效的页（原书过期、找不到）移出页表，须在句柄探测之后、打开书之前
const last = get('last', null);
select((last ? books.get(last) : undefined) || books.values().next().value || null);
accessState(true);
(listeners.books ??= []).push(() => accessState(false));
ctx.started = true;
void ctx.packPass.clean(); // 没记住密码的加密包：解压缓存在启动后空闲时清掉
if (get('autoCheck')) safe(() => refreshAll(false))(); // 每次打开或刷新页面时检查一次已授权的文件夹
// 从旧版 v1（dist/）迁移过来时提示安装新版。
try {
  if (platform.storage.session.get(prefix + 'reset')) {
    platform.storage.session.remove(prefix + 'reset');
    sayKey('resetDone');
  }
} catch {} // 还原默认设置后的重新载入
if (new URLSearchParams(location.search).get('from') === 'v1') {
  history.replaceState(null, '', location.pathname);
  sayKey('upgraded', 10000);
}
appUpdate(ctx);
