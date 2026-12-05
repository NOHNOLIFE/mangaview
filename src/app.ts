// 启动装配：建立 ctx，按依赖顺序安装各模块，载入书目并打开上次读的书。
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

// 存储与宿主实现须先于任何偏好 / 书目读写完成初始化与注入。
const platform = createWebPlatform();
initStorage(platform.storage);
initLocale(platform.storage.kv, platform.host.system.languages); // 读取持久化语言设置（此前仅按浏览器语言）
const fsaDriver = createFsaDriver();
const packs = createPackProvider({
  getFile: (ref) => fsaDriver.getFile(ref),
  permission: (ref, ask) => (ask ? fsaDriver.requestPermission(ref) : fsaDriver.queryPermission(ref)),
  cache: () => ctx.dataDir.cache(), // 用到时 ctx 已装配
  stream: createStreamHost(),
  password: async (src, fp) => ctx.packPass.candidates(src, fp),
  changed: (src, fp) => packChanged(src, fp),
  broken: (src) => packBroken(src),
});
usePacks(packs, isPackName);
const resolver = installSources({ fsa: createFsaProvider(), pack: packs });
localize();
installIcons();
const ring = holdRing();
createView();
// 由后续 install() 或启动流程补齐的 ctx 成员；其余成员须在下方 assembled 中给出。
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
const assembled: Omit<Ctx, Installed> = {
  books,
  get current() {
    return current;
  },
  select,
  readingList,
  persist,
  flush,
  view,
  main,
  shelf,
  resolver,
  host: platform.host,
  actions,
  expired,
  get lang() {
    return lang;
  },
  t,
  fmt,
  title,
  sayKey, // 仅给 core/ 用（core 不能 import ui/），其余模块直接 import ui/dom.ts
  make,
  icon,
  iconButton,
  safe,
  confirm,
  ring,
  fade,
  showing,
  settled,
  get,
  put,
  prefs,
  getThumb,
  saveThumb,
  makeThumb,
  keys: [],
  settings: [],
  on<K extends EventName>(type: K, fn: EventHandler<K>) {
    ((listeners[type] ??= []) as Array<EventHandler<K>>).push(fn);
  },
  emit,
  orderBooks: (list) => list.sort((a, b) => natural(title(a), title(b))),
  matchFilter: () => true,
  drawShelf() {},
  redrawShelf() {
    ctx.drawShelf();
  },
};
// 全文件唯一的 ctx 断言：Installed 里的成员在下面各模块 install 时补上，之后才会有人读它们；类型上视作完整的 Ctx。
const ctx = assembled as Ctx;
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
await load();
windows(ctx, platform.host.windows);
shelfUI(ctx);
settingsPanel(ctx);
dataDir(ctx, (max) => createPackCache(platform.host.data, max)); // 「存储与备份」面板各组的行按登记顺序：位置在前
backup(ctx);
autoBackup(ctx);
bookHib(ctx);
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
if (testHook.__mvTest) testHook.mvCtx = ctx; // 供测试页在装配完成后取 ctx

await probeAll([...books.values()]);
markProbed();
ctx.virtual.settle(); // 引用失效的页（原书过期、找不到）移出页表，须在句柄探测之后、打开书之前
const last = get('last', null);
select((last ? books.get(last) : undefined) || books.values().next().value || null);
accessState(true);
(listeners.books ??= []).push(() => accessState(false));
ctx.started = true;
void ctx.packPass.clean();
if (get('autoCheck')) safe(() => refreshAll(false))();
try {
  if (platform.storage.session.get(prefix + 'reset')) {
    platform.storage.session.remove(prefix + 'reset');
    sayKey('resetDone');
  }
} catch {}
if (new URLSearchParams(location.search).get('from') === 'v1') {
  history.replaceState(null, '', location.pathname);
  sayKey('upgraded', 10000);
}
appUpdate(ctx);
