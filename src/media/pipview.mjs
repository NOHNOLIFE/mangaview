// 画中画窗口里的播放器面板：可以装进任意文档里的任意容器（mount），真实的画中画窗口（pip.mjs）只是其中一种宿主，
// 自动化测试也把它装进普通容器。它不是另一套播放：曲目、进度、播放列表都是 ctx.media.queue 的同一份，这里只是显示和操作。
// - 自上而下：主体（.pip-body：内容区，当前曲目的画面经 ctx.media.stage.take 搬进来：视频按画面比例完整显示，音频是它的图（art.mjs），
//   字幕照常；没有字幕可显示的音频在这里不显示音柱；固定时右侧停靠播放列表 piplist.mjs）、功能栏（.pip-dock，占满窗口宽度）：
//   标题行与播放行是与文件栏同一个组件（trackbar.mjs，作用于当前曲目）：标题行（文件名居中：点击 / Enter 让主窗口定位到当前曲目，
//   完整路径在悬停提示里；右端是「添加书签」「添加区段书签」与「固定」，比按钮行的按钮小一号）、播放行（播放 / 暂停（按播放列表的状态）
//   + 进度条（书签与区段标记，可点击拖动，悬停预览；合并进度条开着时是当前曲目所在的合并段）+ 时间（悬停换成快退 / 快进））、按钮行（中组在行内居中：上一个、下一个、循环范围（三态的轮换按钮 ui/cycle.mjs）、
//   影音折叠模式（直接开关 ctx.transport.sectionsMedia，与总控栏「折叠模式」弹出层里的「影音折叠模式」是同一个偏好，提示相同）、
//   合并进度条（pipmerge.mjs mergeButton：开关与选项的弹出层）、音量；右组在右端：过滤（悬停 / 聚焦 / 点击弹出二级按钮：音频、视频、只含书签；
//   有任何过滤生效时显示为按下）、整理书籍顺序（二级按钮：书名正序 / 反序、文件夹时间正序 / 反序、书架顺序；列表里只有一本书时禁用）、
//   整理文件顺序（二级按钮：文件名正序 / 反序、修改时间正序 / 反序、书内顺序；不到两项时禁用；二级按钮是 ui/sortmenu.mjs 的图标 + 短描述）——两者都是一次性的整理（同书架的「整理顺序」，queue.mjs arrangeBooks / arrangeFiles），
//   点一次排一次，之后顺序保持、当前曲目与播放状态不变——、收藏列表（最右，菜单见 pipfav.mjs））。三行共用同一个左右内边距（pipview.css）。
//   「全部隐藏」段（功能栏与列表都不固定）时右组搬到播放列表这一栏的底部一行（piplist.mjs .pip-side-foot，随列表浮出；根元素的 .end-in-side），
//   其余两段在按钮行右端；切换时先收起右组的弹出层。右组的弹出层开着时它所在的那一栏（功能栏或列表）不收起。
// - 音量：与总控栏的音量按钮是同一个组件（reader/controlbar-dial.mjs volumeDial：悬停 / 聚焦弹出滑杆、档位与静音，滚轮逐档，点击静音），
//   弹出层放在这个文档里；在内容区上转滚轮也调音量（每格 5%，与按钮上的滚轮相同）。调音量的提示显示在这个面板的提示浮层里。
//   按钮只有图标，文字在 tooltip 与 aria-label；状态随 'media' / 'queue' / 'transport' 事件同步（偏好在别的窗口改了也一样）。
// - 「固定」（布局类偏好 'pipPin'，三段与旧值的读法见 core/pip.mjs PINS / pinMode）：标题行右端一个轮换按钮（ui/cycle.mjs，同总控栏的循环：
//   三段各一个图标，提示与 aria-label 写当前段，悬停 / 聚焦弹出三段直接选）。功能栏固定（'bar'、'all'，根元素的 .pinned）时常显在窗口底部（占满宽度）；
//   不固定（'none'）时收起、内容区占满：鼠标移到面板下部（功能栏所在的高度）稍停即浮在内容区上淡入，移开稍等淡出
//   （键盘聚焦其中、音量或右组的弹出层开着时不淡出）。播放列表只在 'all'（.list-pinned）时停靠在功能栏上方的右侧，其余两段靠近右缘浮出
//   （piplist.mjs，功能栏的高度范围内不触发：功能栏最右的「固定」、时间点得到）；'none' 段里列表浮出时盖在功能栏之上、占满面板的高度，
//   指针在已浮出的列表上（如它底部一行的右组）时功能栏不浮出，两者不同时争指针。
// - 真实的画中画窗口（mount 的 resize 选项）里切换「固定」时保持内容区的大小：在点击的手势里同步调用窗口的 resizeBy
//   （需要用户激活并消耗它，每次手势只能调整一次，所以不做逐帧动画），等窗口的 'resize' 再切换布局（设超时兜底），两者落在同一帧；
//   目标尺寸见 core/pip.mjs pinResize（任意两段之间）。浏览器拒绝、或被屏幕与尺寸上限截断时照常切换布局，由内容区让出空间。普通容器里不调整窗口。
// - 画中画窗口的 document.title 固定为「MangaView - 播放器」（pipTitle，随界面语言），不随曲目变化（文件名在标题行里）；
//   浏览器在画中画的标题栏里另外强制显示来源（如 127.0.0.1），网页改不了。
// - 右键：面板里屏蔽系统右键菜单（输入框除外，如收藏列表的名称框）。
// - 内容区的画面不在这里时（在页内播放、没有曲目）显示占位：说明正在主窗口播放 + 「在画中画显示」按钮（stage.take 收进来）；没有曲目时是一句说明。
// - 内容区与主窗口的画面是同一套交互（media/surface.mjs 的 ctx.media.surface）：单击（没有拖动）= 播放 / 暂停当前曲目，按住横向拖动 =
//   快进 / 快退（同一套判定与换算），按钮（占位的「在画中画显示」）、带 data-nodrag 的元素除外；竖向拖动什么也不做。
// - 提示浮层（hud.mjs，与主窗口同一个组件、同一套样式，在内容区中上部，按内容区大小缩放）：这个面板里发生的操作——内容区的拖动与滚轮、
//   窗口里的按键（← → / A D、Q / E）、时间处的快退 / 快进、音量按钮——提示都显示在这里，不显示到主窗口。
// - 按键（装在 keys 上：画中画窗口是它的 window，普通容器是容器本身；处理过的按键不再冒泡，不会作用到主窗口的全局快捷键）：
//   空格 播放 / 暂停；← → / A D 点按 2 秒、按住递增快退 / 快进（ctx.pageHold，与长按 A / D 同一份逻辑）；↑ ↓ 在列表里移动选中项，Enter 播放它；
//   Q / ; 、E / ' 音量（提示带音量条）；Shift+Q / ; 、Shift+E / ' 播放列表的上一个 / 下一个（按住不连续切换）。焦点在按钮上时空格、Enter 交给按钮；菜单、输入框里的按键不在这里处理。
// - 装进别的文档时自带所需的样式表（STYLES：由主窗口取文本后注入，那个文档自己不发请求，离线时也有样式，见 styles；装好之前面板不显示）、
//   图标 sprite、lang 属性，并对那个窗口接上拖动滚动（ui/dragscroll.mjs install）；
//   主文档上靠 document 委托的东西（全局点击分派、快捷键）在那里不生效，面板里只用元素自己的事件（悬停弹层 ui/hoverpop.mjs 按按钮所在的文档工作）。
// - 尺寸：容器是 size 查询容器（pip）；内容区占去其余高度（画面 object-fit 保持比例），窗口变矮时依次收起按钮行、标题行，
//   变窄时按钮行改为从左排起、按钮等分缩小，再窄收起时间，固定的播放列表放不下时改为浮出，任何尺寸都不溢出容器（pipview.css）。
//   真实窗口的大小由 pip.mjs 记住（打开时请求的尺寸）。
// mount(容器, {keys, resize}) → {root, screen（交给 stage.take 的容器）, ready（样式表载入完成的 Promise）, destroy()}；resize 为真时切换「固定」
// 会调整容器所在窗口的大小（只给真实的画中画窗口）；destroy 时画面若在这里，先收回页内。
import { extend } from '../core/lang.mjs';
import { nudge } from '../core/model.mjs';
import { SCOPES, toggleType } from '../core/playlist.mjs';
import { pinResize, pinMode, pinParts, PINS, STAGE_MIN } from '../core/pip.mjs';
import { cycle } from '../ui/cycle.mjs';
import { install as dragScroll } from '../ui/dragscroll.mjs';
import { setIcon, setLabel, keepFocus } from '../ui/dom.mjs';
import { morePop } from '../ui/hoverpop.mjs';
import { addIcons } from '../ui/icons.mjs';
import { volumeDial } from '../reader/controlbar-dial.mjs';
import { audioArt } from './art.mjs';
import { trackBar } from './trackbar.mjs';
import { sortItem, relabel } from '../ui/sortmenu.mjs';
import { playlist, install as installList } from './piplist.mjs';
import { favorites } from './pipfav.mjs';
import { mergeButton } from './pipmerge.mjs';

extend({
  pipPanel: ['Picture-in-picture', '画中画', 'ピクチャーインピクチャー', 'PIP 화면'],
  pipHere: ['Playing in the main window', '正在主窗口播放', 'メインウィンドウで再生中', '메인 창에서 재생 중'],
  pipShow: ['Show here', '在画中画显示', 'ここに表示', '여기에 표시'],
  pipEmpty: [
    'Nothing is playing. Click a video or audio in the reader to play it.',
    '没有正在播放的媒体。在阅读区点视频或音频即可播放。',
    '再生中のメディアはありません。リーダーで動画か音声をクリックすると再生します。',
    '재생 중인 미디어가 없습니다. 리더에서 동영상이나 오디오를 클릭하면 재생됩니다.',
  ],
  pipList: ['Play list', '播放列表', '再生リスト', '재생 목록'],
  pipFav: ['Saved play lists', '收藏列表', '保存したリスト', '저장된 목록'],
  pipTitle: ['MangaView - Player', 'MangaView - 播放器', 'MangaView - プレーヤー', 'MangaView - 플레이어'],
  pipPinBar: ['Pinned: controls', '底部固定', '固定：コントロール', '고정: 컨트롤'],
  pipPinAll: [
    'Pinned: controls and play list',
    '底部和播放列表固定',
    '固定：コントロールと再生リスト',
    '고정: 컨트롤과 재생 목록',
  ],
  pipPinNone: ['All hidden', '全部隐藏', 'すべて隠す', '모두 숨김'],
  pipLoopList: ['Loop: play list', '循环：列表', 'ループ：リスト', '반복: 목록'],
  pipFilter: ['Filter', '过滤', 'フィルター', '필터'],
  pipAudio: ['Type: audio', '类型：音频', '種類：音声', '유형: 오디오'],
  pipVideo: ['Type: video', '类型：视频', '種類：動画', '유형: 동영상'],
  pipMarked: ['Only files with bookmarks', '只含书签', 'しおりのあるファイルだけ', '책갈피가 있는 파일만'],
  pipSortBooks: ['Arrange the books', '整理书籍顺序', '本の順序を整理', '책 순서 정리'],
  pipSortFiles: ['Arrange the files', '整理文件顺序', 'ファイルの順序を整理', '파일 순서 정리'],
  pipTitleAsc: ['Title · ascending', '书名 · 正序', '書名 · 昇順', '책 이름 · 오름차순'],
  pipTitleDesc: ['Title · descending', '书名 · 反序', '書名 · 降順', '책 이름 · 내림차순'],
  pipShelfOrder: ['Shelf order', '书架顺序', '本棚の順序', '책장 순서'],
  pipNameAsc: ['File name · ascending', '文件名 · 正序', 'ファイル名 · 昇順', '파일 이름 · 오름차순'],
  pipNameDesc: ['File name · descending', '文件名 · 反序', 'ファイル名 · 降順', '파일 이름 · 내림차순'],
  pipPageOrder: ['Order in the book', '书内顺序', '本の中の順序', '책 안의 순서'],
});
// 两个整理按钮的图标：书脊 / 文件行 + 上下箭头。
addIcons({
  'sort-books':
    '<rect x="3" y="4" width="4" height="16" rx="1"/><rect x="9" y="4" width="4" height="16" rx="1"/><path d="m15.5 7.5 3-3.5 3 3.5M18.5 4v16M15.5 16.5l3 3.5 3-3.5"/>',
  'sort-files': '<path d="M3 6h9M3 12h9M3 18h9"/><path d="m15.5 7.5 3-3.5 3 3.5M18.5 4v16M15.5 16.5l3 3.5 3-3.5"/>',
});
// 整理顺序的二级按钮（一次性，queue.mjs arrangeBooks / arrangeFiles）：[种类, 文案]。时间：书按文件夹时间、文件按修改时间（与书架、阅读区的排序同名）。
const SORT_BOOKS = [
    ['nameAsc', 'pipTitleAsc'],
    ['nameDesc', 'pipTitleDesc'],
    ['timeAsc', 'bsFolderOld'],
    ['timeDesc', 'bsFolderNew'],
    ['shelf', 'pipShelfOrder'],
  ],
  SORT_FILES = [
    ['nameAsc', 'pipNameAsc'],
    ['nameDesc', 'pipNameDesc'],
    ['timeAsc', 'timeAsc'],
    ['timeDesc', 'timeDesc'],
    ['pages', 'pipPageOrder'],
  ];
// 面板需要的样式表（相对本文件；主文档里链接，别的文档里注入文本，见 styles）：全局样式与深色主题变量、总控栏（音量按钮与它的小面板）、播放器（进度条、时间、字幕容器）、
// 书签标记、书签角标（.mk，播放列表的书签标记位）、音频的图、字幕、文件详情框、本面板。
const STYLES = [
  '../style.css',
  '../reader/controlbar.css',
  '../ui/cycle.css',
  './shell.css',
  './media.css',
  '../marks/bookmarks.css',
  './art.css',
  './subtitles.css',
  './sublist.css',
  './filecard.css',
  './trackbar.css',
  './pipview.css',
  './piplist.css',
  './pipfav.css',
  '../ui/sortmenu.css',
];
const SCOPE_ICON = { file: 'loop-file', list: 'loop-book', books: 'loop-books' },
  SCOPE_LABEL = { file: 'cbLoopFile', list: 'pipLoopList', books: 'cbLoopBooks' },
  PIN_ICON = { bar: 'pin-bar', all: 'pin-all', none: 'pin-none' },
  PIN_LABEL = { bar: 'pipPinBar', all: 'pipPinAll', none: 'pipPinNone' };
const PIN = 'pipPin',
  DWELL = 150, // 浮出前的停留（毫秒），防误触（与主窗口的侧栏一致）
  LEAVE = 400, // 指针离开后多久淡出
  RESIZED = 300; // 调整窗口大小后最多等这么久的 'resize'，之后照常切换布局

// 样式表：主文档里用 <link>（还没有的补上）。别的文档（画中画窗口）不受 Service Worker 控制，它自己发出的请求直接走网络，
// 离线或本地服务器没开时一张也拿不到（主窗口靠离线缓存照常运行）；所以由主窗口取样式表的文本（这里的 fetch 经 Service Worker），
// 按 STYLES 的顺序以 <style data-href> 注入，那个文档自己不发请求。取不到的（失败、超时）退回 <link>。
// 样式表里的 url() 因此只能是 data: 或绝对地址。返回全部装好（或失败、超时）的 Promise。
const WAIT = 2000; // 一张样式表最多等这么久
const hrefs = STYLES.map((s) => new URL(s, import.meta.url).href);
function link(doc, href) {
  const l = doc.createElement('link');
  l.rel = 'stylesheet';
  l.href = href;
  doc.head.append(l);
  return new Promise((r) => {
    l.onload = l.onerror = r;
    setTimeout(r, WAIT);
  });
}
const texts = new Map(); // 地址 → Promise<文本 | null>；取到的留着（再开窗口不再取），失败的下次重取
function sheetText(href) {
  let p = texts.get(href);
  if (p) return p;
  p = Promise.race([
    fetch(href).then(
      (r) => (r.ok ? r.text() : null),
      () => null,
    ),
    new Promise((r) => setTimeout(r, WAIT, null)),
  ]);
  texts.set(href, p);
  p.then((text) => text == null && texts.get(href) === p && texts.delete(href));
  return p;
}
const styled = new WeakMap(); // 别的文档 → 装样式的 Promise（同一个文档只装一次）
function styles(doc) {
  if (doc === document) {
    const have = new Set([...doc.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.href));
    return Promise.all(hrefs.filter((href) => !have.has(href)).map((href) => link(doc, href)));
  }
  let done = styled.get(doc);
  if (!done) {
    done = Promise.all(hrefs.map(sheetText)).then((list) =>
      Promise.all(
        list.map((text, i) => {
          if (text == null) return link(doc, hrefs[i]);
          const s = doc.createElement('style');
          s.dataset.href = hrefs[i];
          s.textContent = text;
          doc.head.append(s);
        }),
      ),
    );
    styled.set(doc, done);
  }
  return done;
}

export function install(ctx) {
  const { t, fmt, make, icon } = ctx;
  const Q = () => ctx.media.queue,
    M = () => ctx.media;
  ctx.prefs.add(PIN);
  installList(ctx);
  const views = new Set();
  const each = (fn) => {
    for (const v of views) fn(v);
  };
  ctx.on('media', (key) => each((v) => v.media(key)));
  ctx.on('queue', (key) => each((v) => v.queue(key)));
  ctx.on('transport', (field) => field === 'sectionsMedia' && each((v) => v.states()));
  ctx.on('marks', (book) => each((v) => v.marks(book)));
  // 换书：书签按钮能不能用（只给当前书添加）随之变化。
  ctx.on('select', () => each((v) => v.states()));
  ctx.on('synced', (book, keys) => keys.includes('bookmarks') && each((v) => v.marks(book)));
  ctx.on('lang', () => each((v) => v.lang()));
  const wired = new WeakSet(); // 已接上拖动滚动的窗口

  return function mount(box, { keys = box, resize = false } = {}) {
    const doc = box.ownerDocument,
      win = doc.defaultView,
      own = doc !== document;
    const ready = styles(doc);
    if (own) {
      doc.documentElement.style.background = '#0e0f11'; // 样式装好之前窗口也是深色（style.css 的 --bg）
      if (!doc.querySelector('svg.sprite')) doc.body.prepend(document.querySelector('svg.sprite').cloneNode(true));
      doc.documentElement.lang = document.documentElement.lang;
      doc.title = t('pipTitle');
      if (!wired.has(win)) {
        wired.add(win);
        dragScroll(win);
      }
    }
    // 播放器：当前曲目的（与主窗口的当前文件无关），没有为 null。
    const tp = () => M().track() ?? null;

    // ---- DOM
    // 按钮：鼠标点击不夺焦点（之后按空格仍是播放 / 暂停，不会再点一次它）；键盘仍可 Tab 聚焦。
    function btn(id, name, label, action, cls = '') {
      const b = keepFocus(ctx.iconButton(name, t(label), action, cls));
      b.dataset.id = id;
      b.dataset.label = label;
      return b;
    }
    // 按文案 key 设提示与读屏名称，并记下 key（labels() 在语言变了时据此刷新）。
    const setKey = (b, key) => {
      b.dataset.label = key;
      setLabel(b, t(key));
    };
    const press = (b, on) => b.setAttribute('aria-pressed', String(!!on));
    const root = make('div', 'pip'),
      body = make('div', 'pip-body'),
      stage = make('div', 'pip-stage'),
      art = make('div', 'pip-art-box'),
      screen = make('div', 'pip-screen'),
      idle = make('div', 'pip-idle'),
      dock = make('div', 'pip-dock'),
      tools = make('div', 'pip-tools'),
      toolsMid = make('div', 'pip-tools-mid'),
      toolsEnd = make('div', 'pip-tools-end');
    stage.append(art, screen, idle);
    // 提示浮层：这个面板里的操作的提示都在这里（见文件开头）。
    const hud = M().hud(stage);
    // 标题行与播放行：与文件栏同一个组件（trackbar.mjs），作用于当前曲目；右端按钮区是两个书签按钮 + 「固定」。
    const bar = trackBar(ctx, {
      names: {
        head: 'pip-head',
        name: 'pip-name',
        tools: 'pip-head-end',
        line: 'pip-line',
        play: 'pip-play',
        time: 'pip-time',
      },
      button: (id, name, label, action) => btn(id, name, label, action, id === 'play' ? '' : 'pip-hb'),
      target: () => {
        const tr = Q().track();
        return tr ? { book: tr.book, page: tr.page, kind: tr.kind, player: tp() } : null;
      },
      press: () => Q().toggle(),
      playable: (f) => !!f,
      locate: () => Q().locate(),
      hud,
      after: () => later(),
    });
    const { head, line } = bar;
    let mode = pinMode(ctx.get(PIN, null));
    // 「固定」：三段的轮换按钮（PINS 的顺序），在标题行右端。
    const pinCycle = cycle({
      id: 'pin',
      states: PINS.map((m) => ({ value: m, icon: PIN_ICON[m] })),
      get: () => mode,
      set: (m) => pin(m),
      label: (m) => t(PIN_LABEL[m]),
      cls: 'icon-btn pip-hb pip-pin',
    });
    const pinBtn = pinCycle.button;
    keepFocus(pinBtn); // 轮换按钮（ui/cycle.mjs）：鼠标点击不夺焦点（同 btn）
    // 音量：总控栏的同一个组件（见文件开头），弹出层与按钮在同一个文档里；在按钮行里紧挨「合并进度条」。
    const vol = volumeDial(ctx, { cls: 'pip-vol', hud });
    keepFocus(vol.button);
    bar.setTools([pinBtn]);
    // 循环范围：三段的轮换按钮（SCOPES 的顺序）。
    const scopeCycle = cycle({
      id: 'scope',
      states: SCOPES.map((s) => ({ value: s, icon: SCOPE_ICON[s] })),
      get: () => Q().scope,
      set: (s) => Q().setScope(s),
      label: (s) => t(SCOPE_LABEL[s]),
      cls: 'icon-btn',
    });
    keepFocus(scopeCycle.button);
    // 按钮行：中组（上一个、下一个、循环范围、影音折叠模式、合并进度条、音量）居中，右组（过滤、整理、收藏列表）在右端。
    const B = {
      prev: btn('prev', 'skip-back', 'cbMediaPrev', () => Q().prev()),
      next: btn('next', 'skip-forward', 'cbMediaNext', () => Q().next()),
      scope: scopeCycle.button,
      sections: btn('sections', 'sec-media', 'cbSecMedia', () =>
        ctx.transport.setSectionsMedia(!ctx.transport.sectionsMedia),
      ),
      filter: btn('filter', 'filter', 'pipFilter', () => {}),
      books: btn('sortBooks', 'sort-books', 'pipSortBooks', () => {}),
      files: btn('sortFiles', 'sort-files', 'pipSortFiles', () => {}),
      fav: btn('fav', 'star', 'pipFav', () => {}),
    };
    // 合并进度条（pipmerge.mjs）：紧挨「影音折叠模式」，弹出层放在面板根元素里。
    const mg = mergeButton(ctx, { root });
    delete B.sections.dataset.label; // 提示是名称 + 说明，在 states 里写
    toolsMid.append(B.prev, B.next, B.scope, B.sections, mg.button, vol.button);
    toolsEnd.append(B.filter, B.books, B.files, B.fav);
    tools.append(toolsMid, toolsEnd);
    // 过滤的二级按钮：弹出层里的开关，点了不收起（keep-pop）。
    const pop = make('div', 'pip-pop'),
      F = {
        audio: btn('audio', 'music', 'pipAudio', () => Q().setTypes(toggleType(Q().types, 'audio')), 'keep-pop'),
        video: btn('video', 'film', 'pipVideo', () => Q().setTypes(toggleType(Q().types, 'video')), 'keep-pop'),
        marked: btn('marked', 'bookmark', 'pipMarked', () => Q().setMarked(!Q().marked), 'keep-pop'),
      };
    pop.append(...Object.values(F));
    // 整理顺序的二级按钮：图标 + 短描述（ui/sortmenu.mjs，与书架、阅读区的排序同一组件），点了即整理一次。
    function sortPop(list, run) {
      const p = make('div', 'pip-pop pip-sort');
      for (const [kind, label] of list) {
        const b = sortItem(kind, label);
        b.addEventListener('click', () => run(kind));
        p.append(keepFocus(b));
      }
      return p;
    }
    const booksPop = sortPop(SORT_BOOKS, (k) => Q().arrangeBooks(k)),
      filesPop = sortPop(SORT_FILES, (k) => Q().arrangeFiles(k));
    dock.append(head, line, tools);
    body.append(stage);
    root.append(body, dock);
    box.append(root);
    // 别的文档里样式是异步装上的：装好之前面板不显示，不闪出没有样式的内容。
    if (own) {
      root.style.visibility = 'hidden';
      ready.then(() => (root.style.visibility = ''));
    }
    root.append(pop, booksPop, filesPop, vol.pop); // 弹出层与按钮在同一个文档里（hoverpop 按按钮所在的文档定位）
    const filterPop = morePop(B.filter, pop),
      sortPops = [morePop(B.books, booksPop), morePop(B.files, filesPop)];

    // ---- 浮出：功能栏（不固定时）与播放列表（不固定或太窄时）。want(是否显示, 延迟)；busy() 为真时不收起（check() 在它变化后补收起）；
    // changed(是否显示) 在类切换之后调用。
    function peeker(cls, busy, changed = () => {}) {
      let target = false,
        timer = 0;
      const shown = () => root.classList.contains(cls);
      const set = (v) => {
        if (shown() === v) return;
        root.classList.toggle(cls, v);
        changed(v);
      };
      const apply = () => {
        timer = 0;
        if (!target && busy()) return;
        set(target);
      };
      return {
        shown,
        want(v, ms = v ? DWELL : LEAVE) {
          if (v === target && (timer || shown() === v)) return;
          target = v;
          clearTimeout(timer);
          timer = 0;
          if (ms) timer = setTimeout(apply, ms);
          else apply();
        },
        check() {
          if (!target && !timer && shown() && !busy()) set(false);
        },
      };
    }
    const dockPinned = () => pinParts(mode).dock;
    // 右组（过滤、两个整理按钮、收藏列表）在哪里：「全部隐藏」时在播放列表这一栏的底部一行（随列表浮出），其余两段在按钮行右端。
    const endInSide = () => mode === 'none';
    const volOpen = () => vol.pop.matches(':popover-open');
    // 右组的弹出层开着：它所在的那一栏（功能栏或列表）不收起。
    const endBusy = () => filterPop.open() || sortPops.some((p) => p.open()) || fav.open();
    const dockBusy = () =>
      dock.matches(':hover') || dock.matches(':focus-within') || (!endInSide() && endBusy()) || volOpen() || mg.open();
    const dockPeek = peeker('dock-peek', dockBusy);
    const checkAll = () => {
      dockPeek.check();
      L.check();
    };
    const fav = favorites(ctx, { root, button: B.fav, size: () => L.info().n, onClose: () => checkAll() });
    for (const p of [pop, booksPop, filesPop, vol.pop, mg.pop])
      p.addEventListener('toggle', () => queueMicrotask(() => checkAll()));
    dock.addEventListener('focusin', () => dockPinned() || dockPeek.want(true, 0));
    dock.addEventListener('focusout', () => queueMicrotask(() => dockPeek.check()));
    const L = playlist(ctx, { win, root, peeker, busy: () => endInSide() && endBusy() });
    body.append(L.side);
    // 把右组放到当前段该在的地方；切换时先收起它的弹出层（按钮换了位置，弹出层按新的位置再弹）。
    function placeEnd() {
      const host = endInSide() ? L.foot : tools;
      root.classList.toggle('end-in-side', endInSide());
      if (toolsEnd.parentNode === host) return;
      filterPop.hide();
      for (const p of sortPops) p.hide();
      fav.close();
      host.append(toolsEnd);
    }
    // 「固定」：按段切换功能栏（.pinned）与列表（.list-pinned）的布局；按钮的图标与提示写当前段。
    const paintPin = () => pinCycle.sync();
    function layout(m) {
      const p = pinParts(m);
      root.classList.toggle('pinned', p.dock);
      root.classList.toggle('list-pinned', p.list);
      placeEnd();
      // 功能栏改为浮出时指针就在它上面：保持浮出，移开再淡出。
      dockPeek.want(!p.dock, 0);
      L.pin();
    }
    let resizing = null; // 等待窗口 'resize' 的 {mode, done}
    function pin(next) {
      const from = mode;
      mode = next;
      ctx.put(PIN, next);
      paintPin();
      resizing?.done(false);
      if (!resize) return layout(next);
      // 真实的画中画窗口：内容区保持原来的大小，改为调整窗口（见文件开头）。
      const r = pinResize({
        from,
        to: next,
        width: win.innerWidth,
        side: L.width(),
        dock: dock.offsetHeight,
        stageMin: STAGE_MIN,
      });
      if (!r.dw && !r.dh) return layout(next);
      let timer = 0;
      const done = (apply = true) => {
        if (resizing?.done !== done) return;
        resizing = null;
        clearTimeout(timer);
        win.removeEventListener('resize', onResize);
        if (apply) layout(next);
      };
      const onResize = () => done();
      resizing = { mode: next, done };
      win.addEventListener('resize', onResize);
      timer = setTimeout(done, RESIZED);
      try {
        win.resizeBy(r.dw, r.dh);
      } catch {
        done();
      }
    }
    root.classList.toggle('pinned', pinParts(mode).dock);
    root.classList.toggle('list-pinned', pinParts(mode).list);
    placeEnd();
    paintPin();
    // 指针在面板上移动：下部（功能栏所在的高度）浮出功能栏；右缘浮出播放列表（piplist.mjs），功能栏的高度范围内右缘不触发。
    // 指针移动的几何（面板的矩形、功能栏的高）：缓存，面板或功能栏的尺寸变了、指针进入时才重取，移动时不读布局。
    let geo = null;
    const unmeasure = () => (geo = null);
    root.addEventListener('pointerenter', unmeasure);
    const rootSize = new win.ResizeObserver(unmeasure);
    rootSize.observe(root);
    root.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const { box: b, dockH } = (geo ??= { box: root.getBoundingClientRect(), dockH: dock.offsetHeight }),
        band = e.clientY >= b.bottom - dockH && e.clientY <= b.bottom;
      // 指针在已浮出的列表上（如列表底部一行的按钮）时功能栏不浮出：列表盖在功能栏之上，两者不同时争指针。
      if (!dockPinned()) dockPeek.want(e.clientX >= b.left && e.clientX <= b.right && band && !L.over(e));
      L.hover(e, band, b);
    });
    root.addEventListener('pointerleave', () => {
      dockPeek.want(false);
      L.hide();
    });
    // 浮出的操作面板盖在内容区上时，字幕让到它上面（--dock-h）。
    const dockSize = new win.ResizeObserver(() => {
      unmeasure();
      root.style.setProperty('--dock-h', dock.offsetHeight + 'px');
    });
    dockSize.observe(dock);

    // ---- 内容区与状态
    let artPage = null,
      idleKey = '';
    function here() {
      const st = M().stage;
      return !!Q().track() && st.container === screen && !!st.screen();
    }
    function paintStage() {
      const tr = Q().track(),
        shown = here();
      stage.dataset.kind = tr?.kind ?? '';
      stage.classList.toggle('away', !shown);
      // 音频：书的封面或按文件名配色的占位图（画面在不在这里都显示）。
      if (tr?.kind === 'audio') {
        if (artPage !== tr.page) {
          artPage = tr.page;
          art.replaceChildren(audioArt(ctx, make('span', 'pip-art'), tr.book, tr.page));
        }
      } else if (artPage) {
        artPage = null;
        art.replaceChildren();
      }
      idle.hidden = shown;
      // 占位的内容只在类型、语言变了时重建（不打断键盘焦点）。
      const key = shown ? '' : (tr?.kind ?? 'none') + ':' + ctx.lang;
      if (key && key !== idleKey) {
        if (tr) {
          const go = make('button', 'pip-show');
          go.append(icon('pip'), make('span', '', t('pipShow')));
          go.addEventListener('click', () => M().stage.take(screen));
          idle.replaceChildren(icon(tr.kind === 'audio' ? 'music' : 'film'), make('p', '', t('pipHere')), go);
        } else idle.replaceChildren(make('p', '', t('pipEmpty')));
      }
      idleKey = key;
    }
    function states() {
      const on = Q().playing(),
        q = Q();
      bar.states();
      // 播放键按播放列表的状态（含等着播放）。
      setIcon(bar.play, on ? 'pause' : 'play');
      setKey(bar.play, on ? 'mvPause' : 'mvPlay');
      line.classList.toggle('playing', on);
      stage.classList.toggle('playing', on);
      B.prev.disabled = !q.canStep(-1);
      B.next.disabled = !q.canStep(1);
      scopeCycle.sync();
      press(B.filter, q.filtering());
      press(F.audio, q.types.includes('audio'));
      press(F.video, q.types.includes('video'));
      press(F.marked, q.marked);
      press(B.sections, ctx.transport.sectionsMedia);
      // 影音折叠模式：提示 = 名称 + 说明（与总控栏折叠模式弹出层里的影音开关一致）。
      const secText = fmt('cbNamed', { name: t('cbSecMedia'), text: t('cbSecMediaTip') });
      setLabel(B.sections, secText);
      // 整理：书籍顺序要有两本以上的书，文件顺序要有两项以上。
      const n = L.info();
      B.books.disabled = n.books < 2;
      B.files.disabled = n.n < 2;
    }
    // 进度与时间（组件）；时间轴或曲目变了时内容区跟着重画。
    function progress() {
      if (bar.progress()) paintStage();
    }
    function refresh(list = true) {
      paintStage();
      bar.refresh();
      states();
      if (list) L.paint();
    }

    // ---- 内容区的交互（media/surface.mjs）：单击播放 / 暂停当前曲目，横向拖动定位，提示在这个面板里。
    const unsurface = M().surface(stage, {
      player: () => tp(),
      seek: (e) => !e.target.closest('button'),
      play: (t) => !t.closest('button'),
      press: () => Q().toggle(),
      hud: () => hud,
      tap: true,
    });
    // 内容区上转滚轮：调音量（每格一档 5%，同音量按钮上的滚轮），提示在这个面板的浮层里；Ctrl + 滚轮留给浏览器缩放，弹出层里的照常滚动。
    stage.addEventListener(
      'wheel',
      (e) => {
        if (!e.deltaY || e.ctrlKey || e.target.closest?.('[popover],dialog')) return;
        e.preventDefault();
        vol.nudge(e.deltaY < 0 ? 1 : -1);
      },
      { passive: false },
    );
    // 屏蔽系统右键菜单（输入框除外）。
    root.addEventListener('contextmenu', (e) => {
      if (!e.target.closest?.('input,textarea,[contenteditable="true"]')) e.preventDefault();
    });

    // ---- 按键
    let holding = null;
    function stopHold() {
      if (!holding) return;
      holding = null;
      ctx.pageHold.stop();
    }
    function down(e) {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const tg = e.target?.nodeType === 1 ? e.target : null;
      if (tg?.closest('input,textarea,[contenteditable="true"],.pip-menu')) return;
      const k = e.key,
        low = k.toLowerCase();
      if (tg?.closest('button') && (k === ' ' || k === 'Enter')) return e.stopPropagation();
      if (k === ' ') {
        if (!e.repeat) Q().toggle();
      } else if (['arrowleft', 'arrowright', 'a', 'd'].includes(low)) {
        if (!e.repeat && !holding && Q().track()) {
          holding = e.code;
          ctx.pageHold.start(low === 'arrowleft' || low === 'a' ? -1 : 1, tp(), hud);
        }
      } else if (low === 'arrowup' || low === 'arrowdown') {
        L.move(low === 'arrowup' ? -1 : 1);
      } else if (k === 'Enter') {
        if (!e.repeat) L.enter();
      } else if (
        low === 'q' ||
        low === ';' ||
        e.code === 'Semicolon' ||
        low === 'e' ||
        low === "'" ||
        e.code === 'Quote'
      ) {
        const d = low === 'q' || low === ';' || e.code === 'Semicolon' ? -1 : 1;
        if (!e.shiftKey) M().setVolume(nudge(M().volume, d), hud);
        else if (!e.repeat) Q().step(d);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    }
    function up(e) {
      if (!holding || e.code !== holding) return;
      stopHold();
      e.stopPropagation();
    }
    keys.addEventListener('keydown', down);
    keys.addEventListener('keyup', up);
    win.addEventListener('blur', stopHold);

    // ---- 更新（这个窗口的动画帧：主窗口在后台时画中画照常更新）
    let frame = 0,
      listDirty = false;
    function later(list = true) {
      listDirty ||= list;
      if (!frame)
        frame = win.requestAnimationFrame(() => {
          frame = 0;
          refresh(listDirty);
          listDirty = false;
        });
    }
    function labels() {
      for (const b of root.querySelectorAll('button[data-label]')) setKey(b, b.dataset.label);
      relabel(root);
      pinCycle.sync();
      scopeCycle.sync();
      root.setAttribute('aria-label', t('pipPanel'));
      bar.lang();
      L.lang();
      if (own) {
        doc.documentElement.lang = document.documentElement.lang;
        doc.title = t('pipTitle');
      }
    }
    const view = {
      // 'media' 事件只响应面板用得上的键（白名单）：别的（'current'、'focus'：主窗口的阅读焦点，'full'）与面板无关，面板只显示当前曲目。
      media(key) {
        if (key === 'time') return progress();
        if (key === 'state') {
          states();
          progress();
          return L.paint();
        }
        if (key === 'volume') return vol.sync();
        if (key === 'track') {
          L.track();
          return later(false);
        }
        if (key === 'merge') {
          // 合并进度条的分段、读取进度变了：列表的小线、按钮与选项、进度条随之更新。
          L.relist();
          mg.refresh();
          return later(false);
        }
        if (key === 'display' || key === 'pip' || key === 'controls') later();
      },
      queue(key) {
        if (key === 'list') {
          L.relist();
          fav.refresh();
        }
        if (key === 'favorites') fav.refresh();
        states();
      },
      states,
      marks(book) {
        bar.marks(book);
        bar.states(); // 图片区段是否可用（ctx.marks.sectionable）随书签 / 排序的更新途径变化
      },
      lang() {
        labels();
        vol.sync();
        mg.refresh(true);
        fav.refresh();
        later();
      },
    };
    views.add(view);
    labels();
    L.relist();
    refresh();
    ready.then(() => win.requestAnimationFrame(() => L.reveal(true)));
    return {
      root,
      screen,
      ready,
      destroy() {
        if (!views.delete(view)) return;
        stopHold();
        L.destroy();
        filterPop.hide();
        for (const p of sortPops) p.hide();
        vol.hide();
        fav.close();
        pinCycle.hide();
        scopeCycle.hide();
        mg.destroy();
        unsurface();
        hud.hide();
        dockSize.disconnect();
        rootSize.disconnect();
        keys.removeEventListener('keydown', down);
        keys.removeEventListener('keyup', up);
        win.removeEventListener('blur', stopHold);
        if (M().stage.container === screen) M().stage.drop();
        root.remove();
      },
    };
  };
}
