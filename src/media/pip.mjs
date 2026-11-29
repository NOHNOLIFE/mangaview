// 画中画窗口（Document Picture-in-Picture）：一个始终置顶的小窗口，显示后台播放的画面并在里面完成全部播放列表操作（面板见 pipview.mjs）。
// 它不是另一套播放：曲目、进度、列表与主窗口是同一份，只是当前曲目的画面显示在哪里不同（ctx.media.stage，track.mjs）。
// - 入口：文件栏标题行的「画中画」（ctx.fileBar.addHead，order 20）、音频卡片按钮行上的同一个按钮（ctx.player.add，只上音频卡片，
//   不进文件栏下行的按钮位）、Z 键（ctx.keys，键位登记在 panels/help.mjs）。作用的文件：文件栏 / Z 是当前文件（ctx.media.target()），
//   音频卡片是该卡片。做什么由 core/pip.mjs entry 决定：视频、音频成为当前曲目并开始播放（已在播放的不中断、进度不变），画面搬进窗口
//   （没开就打开）；它的画面已在窗口里时再按即关闭窗口；图片（有当前曲目时文件栏显示的总是它，所以只在没有曲目时）只打开窗口，
//   窗口开着时再按关闭。
//   入口在用户手势里直接调用 requestWindow（不隔着异步）。浏览器不支持该接口时不登记任何入口，其余功能不受影响。
// - 打开：requestWindow，在空白文档里装上面板（pipview.mjs mount：自带样式表（由主窗口取文本后注入，窗口自己不发请求，离线可用）、图标、
//   lang、拖动滚动与按键；切换「固定」时调整这个窗口的大小），面板的内容区登记为显示位置（stage.take）。窗口的标题由面板设置（「MangaView - 播放器」）。
// - 窗口的尺寸与位置：窗口大小变化后（去抖 SAVE_AFTER）把内尺寸存为布局类偏好 'pipWindow'（core/pip.mjs winSize 归一化，没有记录时 480×480）。
//   页面不能指定位置（画中画窗口不允许 moveTo），位置只能靠浏览器自己的记忆。查证 Chromium 源码
//   （chrome/browser/picture_in_picture/picture_in_picture_bounds_cache.{h,cc}）：它按标签页（WebContents）、同源缓存上一个画中画窗口的位置与大小，
//   不写盘；新的请求不指定尺寸、或指定的内容尺寸与上次请求的完全相同时沿用缓存（窗口回到用户上次拖到的位置、调到的大小），否则清空缓存、
//   按请求的尺寸在默认位置打开；主窗口换了显示器（且不在画中画所在的显示器）、换了源时也作废。所以本标签页里每次都用同一个尺寸请求
//   （第一次打开时取存档的尺寸，记在 sessionStorage 的 'mv2:pipAsk'，随刷新保留、关掉标签页即没有，与浏览器的缓存同寿命；规则见 core/pip.mjs askSize），
//   让浏览器沿用上次的位置与大小；跨重启（新的标签页 / 应用窗口）只恢复尺寸，位置是浏览器的默认位置。
//   画中画窗口始终置顶，接口没有取消置顶的开关，所以没有「置顶」按钮。
// - 关闭：窗口自己的关闭按钮、再按入口、主窗口刷新或关闭；同一浏览器里另一个窗口（另一个 MangaView 窗口）再开画中画时浏览器会关掉这一个。
//   都在窗口的 pagehide 里同步收回：画面回到页内（或停放处），继续后台播放；万一浏览器仍暂停了它，立即恢复（进度不变）。
// - 中键：视频、音频上按中键（阅读区的媒体页、缩略图栏与全屏缩略图里的媒体格子，经 middle(容器, resolve, ctx) 接入）= 在画中画里打开并播放
//   该文件（play：等同入口的「显示」：成为当前曲目并开始播放（已在播放的不中断），画面搬进窗口，没开就打开、已开着就直接换成它；
//   by 为 'user'，主窗口不滚动、不跳转）；浏览器不支持画中画时只开始播放（画面在原来的显示位置）。这些元素上按下中键时取消默认动作，
//   不触发浏览器的中键自动滚动（其他地方照旧）；动作在松开时（auxclick）进行，仍在按下中键的用户手势里，可以直接打开窗口。
// - 打开 / 关闭时派发 ctx.emit('media', 'pip')；打开 / 关闭与显示位置变化（'display'）时重画播放器上登记的按钮（入口按钮的按下状态）。
// 接口 ctx.pip：supported（浏览器是否支持）；entry(文件)（入口的动作，须在用户手势里调用；文件为 {book, page, kind}，可为 null）；
// play(文件)（中键的动作，须在用户手势里调用；文件为 {book, page}，不是视频、音频的不做）；
// close()；window()（打开着的画中画窗口，没有为 null）；mount(容器, {keys})（把面板装进任意容器，见 pipview.mjs）。
import { extend } from '../core/lang.mjs';
import { pageKind } from '../core/model.mjs';
import { entry as decide, askSize, winSize, WIN_MAX } from '../core/pip.mjs';
import { install as viewer } from './pipview.mjs';

extend({
  pipOpen: ['Picture-in-picture', '画中画', 'ピクチャーインピクチャー', 'PIP 화면'],
  pipClose: ['Exit picture-in-picture', '退出画中画', 'ピクチャーインピクチャーを終了', 'PIP 화면 종료'],
});
// 中键（见文件开头）：在容器 box 上委托，resolve(目标元素) → {book, page}（不是可接手的元素为 null）。只接视频、音频。
export function middle(box, resolve, ctx) {
  const file = (e) => {
    if (e.button !== 1 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return null;
    const f = e.target?.nodeType === 1 ? resolve(e.target) : null,
      kind = f?.page && pageKind(f.page);
    return kind === 'video' || kind === 'audio' ? f : null;
  };
  box.addEventListener('mousedown', (e) => {
    if (file(e)) e.preventDefault(); // 不触发中键自动滚动
  });
  box.addEventListener('auxclick', (e) => {
    const f = file(e);
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    ctx.pip?.play(f);
  });
}
const SIZE_KEY = 'pipWindow', // 布局类偏好：窗口的内尺寸 {width, height}
  ASK = 'mv2:pipAsk', // sessionStorage（前缀同 core/prefs.mjs prefix）：本标签页的请求尺寸 {ask, saved}（见文件开头）
  SAVE_AFTER = 500; // 窗口大小停止变化这么久后保存
// 尺寸的上限：屏幕的可用尺寸。
const screenMax = () => ({
  width: globalThis.screen?.availWidth || WIN_MAX.width,
  height: globalThis.screen?.availHeight || WIN_MAX.height,
});
function session() {
  try {
    return JSON.parse(sessionStorage.getItem(ASK));
  } catch {
    return null;
  }
}
function remember(v) {
  try {
    sessionStorage.setItem(ASK, JSON.stringify(v));
  } catch {}
}

export function install(ctx) {
  const api = globalThis.documentPictureInPicture ?? null,
    mount = viewer(ctx);
  const P = { win: null, view: null, opening: null, saving: 0 };
  ctx.prefs.add(SIZE_KEY);
  const Q = () => ctx.media.queue,
    stage = () => ctx.media.stage;
  ctx.pip = {
    supported: !!api,
    entry: (file) => act(file),
    play,
    close,
    window: () => P.win,
    mount,
  };
  if (!api) return;

  // 入口作用于 file 时会做什么（'show' | 'open' | 'close'）。
  function what(file) {
    const tr = Q().track(),
      isTrack = !!tr && !!file && tr.book === file.book && tr.page === file.page,
      out = !!P.view && stage().container === P.view.screen && stage().where() === 'out' && !!stage().screen();
    return decide({ open: !!P.win || !!P.opening, kind: file?.kind ?? null, track: isTrack, out });
  }
  function act(file) {
    const w = what(file);
    if (w === 'close') return close();
    if (w === 'show') {
      const tr = Q().track();
      if (!tr || tr.book !== file.book || tr.page !== file.page) Q().play({ book: file.book, page: file.page });
      else if (!Q().playing()) Q().toggle();
    }
    open(() => P.view && stage().take(P.view.screen));
  }
  // 中键：成为当前曲目并播放（已在播放的不中断），画面显示在画中画里（没开就打开）；不支持画中画时只开始播放。
  function play(file) {
    const kind = file?.page && pageKind(file.page);
    if (kind !== 'video' && kind !== 'audio') return;
    const tr = Q().track();
    if (!tr || tr.book !== file.book || tr.page !== file.page) Q().play({ book: file.book, page: file.page });
    else if (!Q().playing()) Q().toggle();
    const now = Q().track();
    if (!api || !now || now.book !== file.book || now.page !== file.page) return; // 播不了的不打开窗口
    open(() => P.view && stage().take(P.view.screen));
  }
  // 打开窗口（已开着就直接 then）：requestWindow 在这里同步调用，调用方须在用户手势里。
  function open(then) {
    if (P.win) return then();
    if (!P.opening) {
      // 请求的尺寸：本标签页里每次相同，浏览器才沿用上次的位置与大小（见文件开头）。
      const max = screenMax(),
        saved = ctx.get(SIZE_KEY, null),
        ask = askSize(saved, session(), max);
      remember({ ask, saved: winSize(saved, max) });
      P.opening = api
        .requestWindow({ width: ask.width, height: ask.height })
        .then(async (win) => {
          const view = mount(win.document.body, { keys: win, resize: true });
          await view.ready;
          if (win.closed) {
            view.destroy();
            return;
          }
          P.win = win;
          P.view = view;
          win.addEventListener('pagehide', () => shut(win), { once: true });
          win.addEventListener('resize', () => {
            clearTimeout(P.saving);
            P.saving = setTimeout(save, SAVE_AFTER);
          });
          changed();
        })
        .catch((e) => console.warn(e))
        .finally(() => (P.opening = null));
    }
    P.opening.then(() => P.win && then());
  }
  // 窗口的内尺寸存为偏好（并记进本标签页的记录，之后打开仍用同一个请求尺寸）。
  function save() {
    clearTimeout(P.saving);
    P.saving = 0;
    const win = P.win;
    if (!win || !win.innerWidth || !win.innerHeight) return;
    const size = winSize({ width: win.innerWidth, height: win.innerHeight }, screenMax()),
      s = session();
    ctx.put(SIZE_KEY, size);
    if (s?.ask) remember({ ask: s.ask, saved: size });
  }
  // 窗口关闭（pagehide，或这里主动关闭之前）：同一任务里把画面收回页内，再让窗口消失；原来在播放的保持播放。
  function shut(win) {
    if (P.win !== win) return;
    if (P.saving) save(); // 刚调整过大小、还没保存
    const tr = Q().track(),
      was = Q().playing();
    const view = P.view;
    P.win = null;
    P.view = null;
    view.destroy();
    changed();
    if (was)
      setTimeout(() => {
        const now = Q().track();
        if (now && now.page === tr.page && !Q().playing()) Q().toggle();
      }, 0);
  }
  function close() {
    const win = P.win;
    if (!win) return;
    shut(win);
    win.close();
  }
  function changed() {
    ctx.emit('media', 'pip');
    ctx.player.refresh();
  }
  ctx.on('media', (key) => {
    if (key === 'display') ctx.player.refresh();
  });
  // 主窗口刷新或关闭：画中画窗口随之关闭（浏览器本来也会关掉它）。
  window.addEventListener('pagehide', close);

  // ---- 入口
  const look = (file) => {
    const on = what(file) === 'close';
    return { pressed: on, label: on ? 'pipClose' : 'pipOpen' };
  };
  ctx.fileBar?.addHead({ id: 'pip', icon: 'pip', label: 'pipOpen', order: 20, click: (tg) => act(tg), state: look });
  ctx.player.add({
    id: 'pip',
    icon: 'pip',
    label: 'pipOpen',
    order: 30,
    kinds: ['audio'],
    click: (p) => act(p),
    state: (p) => look(p),
  });
  // Z：等同文件栏的「画中画」（作用于当前文件）。
  ctx.keys.push({
    down(e) {
      if (e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return false;
      e.preventDefault();
      if (!e.repeat) act(ctx.media.target());
      return true;
    },
  });
}
