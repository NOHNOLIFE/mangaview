// 启动装配：建立 ctx（各模块共用的上下文），按顺序安装各模块，载入书目并打开上次读的书。
// 书目与保存、阅读位置、导入、刷新、键鼠输入等都在各自的模块里，这里不放功能代码。
import { natural } from './core/model.mjs';
import { thumbs } from './core/store.mjs';
import { source } from './core/sources.mjs';
import { t, fmt, title, lang } from './core/locale.mjs';
import { listeners, emit } from './core/events.mjs';
import { expired, probeAll } from './core/status.mjs';
import { prefs, prefix, get, put } from './core/prefs.mjs';
import { books, persist, load } from './core/books.mjs';
import { main, shelf, make, icon, iconButton, safe, sayKey, fade, showing, settled, holdRing } from './ui/dom.mjs';
import { confirm } from './ui/confirm.mjs';
import { installIcons } from './ui/icons.mjs';
import { getThumb, saveThumb, makeThumb } from './reader/thumbs.mjs';
import { installFrames } from './reader/frames.mjs';
import { current, view, createView, select, step, readingList, flush } from './reader/session.mjs';
import { localize, accessState, markProbed } from './reader/shell.mjs';
import { actions } from './reader/actions.mjs';
import { bindBar } from './reader/toolbar.mjs';
import { refreshAll } from './shelf/refresh.mjs';
import { install as prefsSync } from './core/prefs.mjs';
import { install as bookStore } from './core/books.mjs';
import { install as session } from './reader/session.mjs';
import { install as bookEvents } from './reader/bookevents.mjs';
import { install as zones } from './reader/zones.mjs';
import { install as readerShell } from './reader/shell.mjs';
import { install as pageSort } from './reader/sort.mjs';
import { install as sidePanel } from './reader/panel.mjs';
import { install as importer } from './shelf/import.mjs';
import { install as filePick } from './shelf/pick.mjs';
import { install as dropImport } from './shelf/drop.mjs';
import { install as folderRefresh } from './shelf/refresh.mjs';
import { install as bookRemove } from './shelf/remove.mjs';
import { install as virtualBooks } from './shelf/virtual.mjs';
import { install as actionTable } from './reader/actions.mjs';
import { install as dragScroll } from './ui/dragscroll.mjs';
import { install as readerNav } from './reader/nav.mjs';
import { install as keyInput } from './reader/keys.mjs';
import { install as windows } from './core/windows.mjs';
import { install as shelfUI } from './shelf/shelf.mjs';
import { install as settingsPanel } from './panels/settings.mjs';
import { install as backup } from './panels/backup.mjs';
import { install as fileCard } from './media/filecard.mjs';
import { install as bookPeek } from './shelf/bookpeek.mjs';
import { install as bookmarks } from './marks/bookmarks.mjs';
import { install as markRange } from './marks/range.mjs';
import { install as addTo } from './marks/addto.mjs';
import { install as focusMode } from './reader/focus.mjs';
import { install as overview } from './reader/overview.mjs';
import { install as helpPanel } from './panels/help.mjs';
import { install as coverPicker } from './shelf/cover.mjs';
import { install as toolPanel } from './reader/toolbar.mjs';
import { install as transport } from './reader/transport.mjs';
import { install as appUpdate } from './reader/update.mjs';
import { install as runEngine } from './reader/engine.mjs';
import { install as singleFile } from './reader/single.mjs';
import { install as controlBar } from './reader/controlbar.mjs';
import { install as mediaPlayer } from './media/media.mjs';
import { install as fileBar } from './reader/filebar.mjs';
import { install as playerMode } from './media/deck.mjs';
import { install as pbfImport } from './marks/pbf.mjs';
import { install as navHistory } from './reader/navhistory.mjs';

localize();
installIcons();
const ring = holdRing();
createView();
// 功能模块共用的上下文。成员按归属分组；名称和含义是模块间的约定，不随文件调整而改。
const ctx = {
  // ---- 书目与当前书（core/books.mjs、reader/session.mjs）
  books,
  get current() {
    return current;
  },
  select,
  step,
  readingList,
  persist,
  flush,
  // ---- 正文与阅读区外壳（reader/）
  view,
  main,
  shelf,
  source,
  actions,
  // ---- 书的状态（core/status.mjs）
  expired,
  // ---- 文案与界面小工具（core/locale.mjs、reader/shell.mjs、ui/dom.mjs）
  get lang() {
    return lang;
  },
  t,
  fmt,
  title,
  sayKey, // 提示条（ui/dom.mjs）：只给 core/ 用，别的模块直接 import say / sayKey
  make,
  icon,
  iconButton,
  safe,
  confirm, // ui/confirm.mjs：自绘确认框，不用浏览器原生的 confirm
  ring,
  fade,
  showing,
  settled,
  // ---- 偏好（core/prefs.mjs）
  get,
  put,
  prefs,
  // ---- 存储与缩略图（core/store.mjs、reader/thumbs.mjs、frames.mjs）
  thumbs,
  getThumb,
  saveThumb,
  makeThumb,
  // ---- 登记点。keys：{down(e)→true 表示已处理, up(e), blur()}；settings：设置面板条目，见下方 settings 描述；on / emit：模块间的事件
  keys: [],
  settings: [],
  on(type, fn) {
    (listeners[type] ??= []).push(fn);
  },
  emit,
  // ---- 由后装的模块提供：这里先放默认值，安装后被覆盖
  orderBooks: (list) => list.sort((a, b) => natural(title(a), title(b))), // 书架页（shelf/sort.mjs）：按书的位次排成显示顺序
  matchFilter: () => true, // 书架页（shelf/）：是否符合书架页的筛选条件
  drawShelf() {}, // 书架页（shelf/）：重绘书架页
  redrawShelf() {
    ctx.drawShelf(); // 书架没打开时 draw 什么也不做
  },
};
// 其余成员由各模块安装时添加：
// - windows.mjs：disk（后台读盘的轮次）、hold / reloadOthers（全局操作前后通知其他窗口）
// - 书架页（shelf/）：shelfView、filtering、clearFilters、refreshCard；cover.mjs：pickCover；shelf/virtual.mjs：virtual（虚拟书）
// - bookmarks.mjs：marks、shelfmarks；overview.mjs：overview；frames.mjs：frames；pbf.mjs：pbf
// - transport.mjs：transport（总控的状态与驱动器）；single.mjs：single（单文件模式）；controlbar.mjs：controlBar
// - media.mjs：media、player、mediaTile、pageHold；filecard.mjs：fileCard（文件详情框）；shelf/bookpeek.mjs：bookPeek（书详情框）；deck.mjs：deck（播放器模式）
// - reader/navhistory.mjs：nav（后退 / 前进）；shelf.mjs：shelfGo（切到书架页签）
// - 本文件启动流程：started（启动完成）
prefsSync(ctx);
readerShell(ctx);
pageSort();
bookStore(ctx);
session(ctx);
bookEvents(ctx); // 须在其余模块之前：书目事件先到阅读区
zones(ctx);
sidePanel(ctx);
importer(ctx);
filePick();
dropImport();
folderRefresh(ctx);
bookRemove(ctx);
virtualBooks(ctx);
actionTable(ctx);
bindBar();
dragScroll();
readerNav(ctx);
keyInput(ctx);
// 设置条目：{id,group,label(文案 key),type:'toggle'|'choice'|'button',options:[{value,label|text}],get(),set(v),run()}，各模块在 install 里登记到 ctx.settings；
// 开关用 panels/settings.mjs 的 toggle 登记（偏好与条目一处完成）。
await load();
// 功能模块：各自导出 install(ctx)，按依赖顺序安装。
windows(ctx);
shelfUI(ctx);
settingsPanel(ctx);
backup(ctx);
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
if (globalThis.__mvTest) globalThis.mvCtx = ctx; // 测试钩子：测试页先设 __mvTest（tests/media-fixtures.mjs 的 CTX_HOOK），装配完成后把 ctx 交给它

await probeAll([...books.values()]);
markProbed();
ctx.virtual.settle(); // 引用失效的页（原书过期、找不到）移出页表，须在句柄探测之后、打开书之前
select(books.get(get('last')) || books.values().next().value);
accessState(true);
(listeners.books ??= []).push(() => accessState(false));
ctx.started = true;
if (get('autoCheck')) safe(() => refreshAll(false))(); // 每次打开或刷新页面时检查一次已授权的文件夹
// 从旧版 v1（dist/）迁移过来时提示安装新版。
try {
  if (sessionStorage.getItem(prefix + 'reset')) {
    sessionStorage.removeItem(prefix + 'reset');
    sayKey('resetDone');
  }
} catch {} // 还原默认设置后的重新载入
if (new URLSearchParams(location.search).get('from') === 'v1') {
  history.replaceState(null, '', location.pathname);
  sayKey('upgraded', 10000);
}
appUpdate(ctx);
