// 单个文件的播放面板（壳）：正文里每个媒体页的 DOM（build）、音频卡片上的控件与宽度不够时的「⋯」弹出层，以及状态显示（render：播放键、登记的按钮、进度与时间）、
// 书签标记等装饰（decorate）的重画。进度条与时间在 seekbar.ts，视频全屏在 fullscreen.ts。
// 视频画面内没有控件，只有字幕和未选中时的大播放键；它的文件名、播放键、进度条等按钮在文件栏（reader/filebar.ts）。
// 音频卡片的控件常显：播放 / 暂停、进度条（含书签标记）、时间、登记的按钮（添加书签、标记范围、播放器面板；登记时 card: false 的只在栏上，如字幕），
// 与文件栏同时存在、状态同步；「⋯」悬停展开（ui/hoverpop.ts）。卡片的标题只显示最末一段、不带扩展名。
// 音量、循环、字幕等在总控栏（reader/controlbar.ts）。
// 外观：未选中（见 core/selection.ts）压暗并在中央显示大播放键（点它等同点击画面）；视频压得更暗，阅读焦点所在的（.mv-focus，readfocus.ts）、
// 键盘聚焦的视频恢复到音频的压暗程度；阅读焦点所在的未选中视频、音频的大播放键是强调色；选中不压暗、不描边；悬停不改变外观。
// 播放与暂停只在播放键图标、进度条颜色和音频的跳动音柱上有区别。播放不了的不显示大播放键。
// 字幕容器 .mv-subs 由这里建好（aria-live="off"）：视频叠在画面底部；音频是卡片里始终占位、可容 4 行的区域（字幕纵向居中），里面另有音柱（.mv-bars），
// 没有字幕可显示（.mv-nosubs，subtitles.ts）的音频选中时显示、横向铺满字幕区，播放中按真实音频（取不到时随机波形）跳动（wave.ts，render 时通知它）。
// 只有按钮、进度条、可选中的文件名带 data-nodrag，面板的空白处可以拖动滚动正文。
// 音频卡片：纯色底，右侧一张方形小图（像内嵌的专辑图，art.ts：书的当前封面，没有封面时按文件名配色的占位图；封面换了已显示的卡片跟着变）。
// 视频未播放时的画面（poster）：视频的图（记忆图 :vt:，键规则 reader/frames.ts frameKey；经 ctx.frames.cached 只取已有的，不读文件、不生成）
// 叠在画面上（img.mv-poster，按 contain 铺满，压暗同画面），不显示首帧；开始播放、或被定位到起播位置以外（拖进度条等）即收起，
// 卸载源后再挂上时重新显示（挂源后定位到记住的位置不算）。没有图时照旧显示画面；图后来才有（截好、设置为视频的图、别的窗口写入）时，
// 还没收起的跟着换上（'thumbs' 事件）。画面在播放器面板里（.mv-out）、播不了（.mv-failed）时不显示（shell.css）。
import type { Book, MediaKind, Page } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState, PlayerControl, PageNode } from './types.ts';
import { extend } from '../core/lang.ts';
import { shownName, stem } from '../core/model.ts';
import { midName } from '../ui/names.ts';
import { setIcon, setLabel, keepFocus } from '../ui/dom.ts';
import { morePop } from '../ui/hoverpop.ts';
import { audioArt } from './art.ts';
import { wave } from './wave.ts';

extend({
  mvPlay: ['Play', '播放', '再生', '재생'],
  mvPause: ['Pause', '暂停', '一時停止', '일시 정지'],
  mvMore: ['More controls', '更多控件', 'その他の操作', '더 보기'],
});
// 壳的宽度预算（像素，与 shell.css 一致）：放不下全部控件时，次要控件收进「⋯」弹出层。
// BARS：音柱的初始根数（显示时 wave.ts 按字幕区宽度重排）。
const BTN = 32,
  GAP = 2,
  PAD = 12,
  BAR_MIN = 120,
  BARS = 24;

export function install(ctx: Ctx, S: MediaState): void {
  const { t, make, icon } = ctx,
    { players, controls, decorators, api } = S;
  // 壳里的按钮：鼠标点击不夺焦点（否则之后按空格会再点一次它），键盘仍可 Tab 聚焦；不参与拖动滚动。
  function button(name: string, label: string, action: (e: MouseEvent) => unknown, cls = ''): HTMLButtonElement {
    const b = keepFocus(ctx.iconButton(name, label, action, cls));
    b.dataset.nodrag = '';
    return b;
  }

  // ---- 播放器。node 为正文里的页节点；为 null 时（播放列表接续到不在正文里的文件）建在一个不在文档里的节点上，
  // 之后该页出现在正文里时由 stage.ts host 放进去。
  function build(node: PageNode | null, book: Book, page: Page, kind: MediaKind): MediaPlayer {
    const host = node ?? document.createElement('div');
    if (!node) host.className = 'page';
    const el = document.createElement(kind);
    el.preload = 'metadata';
    el.controls = false;
    el.disableRemotePlayback = true;
    if (kind === 'video') {
      (el as HTMLVideoElement).playsInline = true;
      (el as HTMLVideoElement).disablePictureInPicture = true;
    }
    const p: MediaPlayer = {
      node: host,
      book,
      page,
      kind,
      el,
      state: 'idle',
      url: null,
      res: null,
      stamp: null,
      timer: 0,
      wantPlay: false,
      userPaused: false,
      done: false,
      narrow: null,
      extra: new Map(),
      by: null, // 谁开始播放它：'user' 后台播放、'scroll' 自动滚动、'auto' 自动播放、'walk' W / S（driver.ts）
      visible: false, // 与视窗相交（media.ts hooks.media 维护）
      // ---- 以下字段由各模块之后写入，这里一次声明（谁写谁读见注释）。
      hop: false, // 播放列表或自动滚动自动切到的，播不了即跳过（driver.ts claim、player.ts fail）
      _line: null, // 进度条自己的时间轴的缓存（seekbar.ts lineOf）
      posEvery: 0, // 播放中定时记位置的定时器（player.ts）
      screen: null, // 画面在外部容器时的 .mv-screen（stage.ts）
      lifted: false, // 全屏时临时挂在阅读区里（stage.ts lift）
      subs: null, // 字幕容器 .mv-subs（下面建；subtitles.ts 读写）
      big: null, // 未选中时中央的大播放键（下面建）
      fail: null, // 播不了时的占位（下面建；player.ts fail）
      // 音频卡片独有（shell(p) 与下面的 build 填入，视频为 null）：
      card: null,
      art: null,
      wave: null,
      shell: null, // 卡片上的控件行
      bar: null,
      fill: null,
      knob: null,
      timeEl: null,
      clockEl: null,
      play: null,
      more: null,
      pop: null,
      moreH: null,
    };
    host.classList.add('media', kind);
    p.subs = make('div', 'mv-subs');
    p.subs.setAttribute('aria-live', 'off');
    // 未选中时中央的大播放键：不接收指针，点击落在画面 / 卡片上，等同点击画面（media.ts tap）。
    p.big = make('span', 'mv-big');
    p.big.setAttribute('aria-hidden', 'true');
    p.big.append(icon('play'));
    if (kind === 'video') host.replaceChildren(el, poster(p), p.subs, p.big);
    else {
      shell(p);
      // 文件名只显示最末一段（不带路径和扩展名），完整路径放悬停提示；可选中复制。
      const full = shownName(page),
        name = midName(stem(full.slice(full.lastIndexOf('/') + 1)));
      name.title = full;
      name.dataset.nodrag = '';
      const card = make('div', 'mv-card'),
        head = make('div', 'mv-head'),
        eq = make('span', 'mv-eq');
      eq.setAttribute('aria-hidden', 'true');
      eq.append(make('i'), make('i'), make('i'), make('i'));
      head.append(icon('music'), eq, name);
      const art = audioArt(ctx, make('span'), book, page); // 不存进页记录，每次建卡片时取当前封面
      // 字幕区里的音柱：没有字幕可显示时，选中即显示、播放中跳动（wave.ts）。
      const bars = make('span', 'mv-bars');
      bars.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < BARS; i++) bars.append(make('i'));
      p.subs.append(bars);
      p.wave = wave(p, bars);
      card.append(head, art, p.subs!, p.shell!);
      p.card = card;
      p.art = art;
      host.replaceChildren(card, el, p.big);
    }
    p.fail = make('div', 'mv-fail');
    p.fail.dataset.nodrag = '';
    p.fail.hidden = true;
    host.append(p.fail);
    el.volume = S.volume;
    el.muted = S.muted;
    el.defaultPlaybackRate = el.playbackRate = ctx.transport.playRate;
    S.events(p);
    posterEvents(p);
    if (node) {
      node._dispose = () => S.letGo(p); // 正文回收这一页：当前曲目停放，其余释放（stage.ts）
      players.set(node, p);
    }
    decorate(p);
    render(p);
    return p;
  }
  // ---- 视频未播放时的画面（见文件开头）。fresh：挂上源以来还没有播放、没有被定位过；shown：图已载入。
  interface Poster {
    img: HTMLImageElement;
    fresh: boolean;
    shown: boolean;
  }
  const posters = new WeakMap<MediaPlayer, Poster>();
  const showPoster = (s: Poster): void => void (s.img.hidden = !(s.fresh && s.shown));
  function fetchPoster(p: MediaPlayer, s: Poster): void {
    void ctx.frames
      .cached(p.book, p.page)
      .then((th) => {
        if (!th || !s.fresh || s.img.src === th.url) return;
        s.img.onload = () => {
          s.shown = true;
          showPoster(s);
        };
        s.img.src = th.url;
      })
      .catch(() => {});
  }
  function poster(p: MediaPlayer): HTMLImageElement {
    const img = make('img', 'mv-poster');
    img.alt = '';
    img.draggable = false;
    img.hidden = true;
    const s: Poster = { img, fresh: true, shown: false };
    posters.set(p, s);
    fetchPoster(p, s);
    return img;
  }
  // 媒体元素的事件：在 S.events(p) 之后登记（loadedmetadata 要排在 player.ts 定位到记住的位置之后）。
  function posterEvents(p: MediaPlayer): void {
    const s = posters.get(p),
      { el } = p;
    if (!s) return;
    const done = (): void => {
      s.fresh = false;
      showPoster(s);
    };
    // 挂源后定位到记住的位置（player.ts 的 loadedmetadata，先于这里登记）引起的那一次 seeking 不算。
    let resumed = false;
    el.addEventListener('loadedmetadata', () => (resumed = el.seeking));
    el.addEventListener('seeking', () => {
      if (resumed) resumed = false;
      else done();
    });
    el.addEventListener('play', done);
    // 卸载源（player.ts unload：之后状态为 idle）：下次挂上源时重新显示。
    el.addEventListener('emptied', () => {
      if (p.state !== 'idle' || s.fresh) return;
      s.fresh = true;
      showPoster(s);
      if (!s.shown) fetchPoster(p, s);
    });
  }
  ctx.on('thumbs', (keys) => {
    for (const p of S.all()) {
      const s = posters.get(p);
      if (s?.fresh && ctx.frames.touches(p.book, p.page, keys)) fetchPoster(p, s);
    }
  });
  // 音频卡片上的一行控件（视频没有）：播放键、进度条、时间（悬停换成快退 / 快进）、登记的按钮、「⋯」。
  function shell(p: MediaPlayer): void {
    const s = make('div', 'mv-shell'),
      { bar, fill, knob } = S.makeBar(() => p),
      clockEl = S.makeTime(() => p, 'mv-time');
    const play = button('play', t('mvPlay'), () => S.press(p, 'page'), 'mv-play');
    const more = button('more', t('mvMore'), () => {}, 'mv-more'),
      pop = make('div', 'mv-pop');
    pop.dataset.nodrag = '';
    more.hidden = true;
    const moreH = morePop(more, pop);
    Object.assign(p, { shell: s, bar, fill, knob, timeEl: clockEl.box, clockEl, play, more, pop, moreH });
    s.append(play, bar, clockEl.box, more, pop);
    layoutControls(p);
  }
  // 登记的按钮（ctx.player.add）在这个播放器上的那一个：点击、状态都带上按钮本身（字幕菜单按它定位）。
  function extraButton(p: MediaPlayer, c: PlayerControl): HTMLButtonElement {
    let b = p.extra.get(c);
    if (!b) {
      const nb: HTMLButtonElement = button(c.icon, t(c.label), () => c.click?.(p, api, nb), 'mv-x');
      b = nb;
      b.dataset.control = c.id;
      p.extra.set(c, b);
    }
    return b;
  }
  // 次要控件：登记的按钮。宽度够时排在一行，不够时收进「更多」弹出层（不换行、不溢出）。
  function secondary(p: MediaPlayer): Array<{ node: HTMLButtonElement; w: number; order: number }> {
    const list: Array<{ node: HTMLButtonElement; w: number; order: number }> = [];
    for (const c of controls)
      if (c.card !== false && (!c.kinds || c.kinds.includes(p.kind))) {
        const b = extraButton(p, c);
        if (c.secondary === false) continue;
        list.push({ node: b, w: BTN, order: c.order ?? 50 });
      }
    return list.sort((a, b) => a.order - b.order);
  }
  function primaryExtra(p: MediaPlayer): HTMLButtonElement[] {
    return controls
      .filter((c) => c.secondary === false && c.card !== false && (!c.kinds || c.kinds.includes(p.kind)))
      .map((c) => p.extra.get(c))
      .filter((b): b is HTMLButtonElement => !!b);
  }
  function layoutControls(p: MediaPlayer): void {
    if (!p.shell) return;
    const sec = secondary(p),
      W = p.shell.clientWidth,
      extra = primaryExtra(p);
    const fixed = PAD + BTN + p.timeEl!.offsetWidth + BTN + extra.length * BTN + BAR_MIN + GAP * (4 + extra.length);
    const need = fixed + sec.reduce((n, x) => n + x.w + GAP, 0),
      narrow = W > 0 && W < need;
    p.more!.before(...extra);
    if (narrow) {
      p.pop!.append(...sec.map((x) => x.node));
      p.more!.hidden = false;
    } else {
      p.more!.before(...sec.map((x) => x.node));
      p.more!.hidden = true;
      p.moreH!.hide();
    }
    p.narrow = narrow;
    p.shell.classList.toggle('narrow', narrow);
    renderControls(p);
  }
  const fitter = new ResizeObserver((entries) => {
    for (const e of entries) {
      const p = players.get(e.target.closest('.page') as Element);
      if (p) layoutControls(p);
    }
  });
  // 时间显示按总时长的位数预留宽度：播放中数字变化不推动其他控件。
  function sizeTime(p: MediaPlayer): void {
    if (p.clockEl?.size(api.duration(p))) layoutControls(p);
  }
  function progress(p: MediaPlayer, at?: number): void {
    if (p.bar) p.clockEl!.text.textContent = S.paintBar(p, p, at);
  }
  function renderControls(p: MediaPlayer): void {
    for (const [c, b] of p.extra) {
      const s = c.state?.(p, api, b) ?? {};
      b.disabled = !!s.disabled;
      if (s.pressed != null) b.setAttribute('aria-pressed', String(!!s.pressed));
      if (s.icon) setIcon(b, s.icon);
      setLabel(b, t(s.label ?? c.label));
    }
  }
  function render(p: MediaPlayer): void {
    const on = !p.el.paused && p.state === 'ready';
    if (p.play) {
      setIcon(p.play, on ? 'pause' : 'play');
      setLabel(p.play, t(on ? 'mvPause' : 'mvPlay'));
    }
    p.node.classList.toggle('playing', on);
    p.wave?.kick();
    p.clockEl?.sync(p);
    renderControls(p);
    progress(p);
  }
  // 进度条上的标记随书签、设置变化重画。
  function decorate(p: MediaPlayer): void {
    for (const fn of decorators)
      try {
        fn(p);
      } catch (e) {
        console.warn(e);
      }
    progress(p);
  }
  function refreshAll(): void {
    for (const p of S.all()) {
      renderControls(p);
      decorate(p);
    }
    ctx.emit('media', 'controls');
  }
  ctx.on('lang', () => {
    for (const p of S.all()) {
      if (p.bar) {
        p.bar.setAttribute('aria-label', t('mvSeek'));
        setLabel(p.more!, t('mvMore'));
        p.clockEl!.labels();
      }
      render(p);
    }
  });
  Object.assign(S, {
    button,
    build,
    layoutControls,
    fitter,
    sizeTime,
    progress,
    render,
    decorate,
    refreshAll,
  });
}
