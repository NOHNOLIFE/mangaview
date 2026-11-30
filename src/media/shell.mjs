// 单个文件的播放面板（壳）：正文里每个媒体页的 DOM（build）、音频卡片上的控件与宽度不够时的「⋯」弹出层、进度条（makeBar：按时间轴画，带悬停预览 peek.mjs）与时间
// （makeTime：悬停 / 聚焦时原位换成快退 / 快进；这两样文件栏共用），以及状态显示（render：播放键、登记的按钮、进度与时间）、
// 书签标记等装饰（decorate）的重画、视频全屏（fullscreen）。
// 视频画面内没有控件，只有字幕和未选中时的大播放键；它的文件名、播放键、进度条等按钮在文件栏（reader/filebar.mjs）。
// 音频卡片的控件常显：播放 / 暂停、进度条（含书签标记）、时间、登记的按钮（添加书签、添加区段书签、画中画；登记时 card: false 的只在栏上，如字幕），
// 与文件栏同时存在、状态同步；「⋯」悬停展开（ui/hoverpop.mjs）。卡片的标题只显示最末一段、不带扩展名。
// 音量、循环、折叠模式、字幕等在总控栏（reader/controlbar.mjs）。
// 外观：未选中（见 core/selection.mjs）压暗并在中央显示大播放键（点它等同点击画面）；视频压得更暗，阅读焦点所在的（.mv-focus，track.mjs）、
// 键盘聚焦的视频恢复到音频的压暗程度；阅读焦点所在的未选中视频、音频的大播放键是强调色；选中不压暗、不描边；悬停不改变外观。
// 播放与暂停只在播放键图标、进度条颜色和音频的跳动音柱上有区别。播放不了的不显示大播放键。
// 字幕容器 .mv-subs 由这里建好（aria-live="off"）：视频叠在画面底部；音频是卡片里始终占位、可容 4 行的区域（字幕纵向居中），里面另有音柱（.mv-bars），
// 没有字幕可显示（.mv-nosubs，subtitles.mjs）的音频选中时显示、横向铺满字幕区，播放中按真实音频（取不到时随机波形）跳动（wave.mjs，render 时通知它）。
// 只有按钮、进度条、可选中的文件名带 data-nodrag，面板的空白处可以拖动滚动正文。
// 音频卡片：纯色底，右侧一张方形小图（像内嵌的专辑图，art.mjs：书的当前封面，没有封面时按文件名配色的占位图；封面换了已显示的卡片跟着变）。
// 视频全屏：整个页面进入全屏（已在全屏时不再请求），该视频成为选中媒体、画面在页内（在画中画里的先收回），在正文里居中（窗口尺寸变化时
// 仍在虚拟列表的可见范围里；不在正文里的——别的书里的——临时挂到阅读区里，track.mjs lift），并铺满窗口居中显示（.mv-full：不受正文里的
// 宽度上限影响，盖住其他页），其余照常：鼠标到底缘弹出文件栏和总控栏，快捷键、字幕照常；全屏期间滚轮不滚动正文，退出后回到进入前的阅读位置。
// 全屏跟随当前曲目（follow，track.mjs 换曲目时调用）：全屏期间当前曲目换了（播完接续、上一个 / 下一个、列表点选），新曲目是视频时
// 全屏画面换成它（不重新请求页面全屏，退出时仍回到最初进入前的位置），是音频（或没有曲目、播不了）时退出全屏。
import { extend } from '../core/lang.mjs';
import { shownName, stem, clock } from '../core/model.mjs';
import { midName } from '../reader/view.mjs';
import { EMPTY, whole, ofRanges, length, toAxis, fromAxis } from '../core/timeline.mjs';
import { morePop } from '../ui/hoverpop.mjs';
import { audioArt } from './art.mjs';
import { wave } from './wave.mjs';
import { peek } from './peek.mjs';

extend({
  mvPlay: ['Play', '播放', '再生', '재생'],
  mvPause: ['Pause', '暂停', '一時停止', '일시 정지'],
  mvSeek: ['Playback position', '播放进度', '再生位置', '재생 위치'],
  mvFull: ['Fullscreen', '全屏', '全画面', '전체 화면'],
  mvExitFull: ['Exit fullscreen', '退出全屏', '全画面を終了', '전체 화면 종료'],
  mvMore: ['More controls', '更多控件', 'その他の操作', '더 보기'],
  mvBack: ['Rewind', '快退', '巻き戻し', '되감기'],
  mvFwd: ['Fast-forward', '快进', '早送り', '빨리 감기'],
});
// 壳的宽度预算（像素，与 shell.css 一致）：放不下全部控件时，次要控件收进「⋯」弹出层。
// BARS：音柱的初始根数（显示时 wave.mjs 按字幕区宽度重排）。
const BTN = 32,
  GAP = 2,
  PAD = 12,
  BAR_MIN = 120,
  BARS = 24;

export function install(ctx, S) {
  const { t, make, icon } = ctx,
    { players, times, controls, decorators, api } = S;
  // 壳里的按钮：鼠标点击不夺焦点（否则之后按空格会再点一次它），键盘仍可 Tab 聚焦；不参与拖动滚动。
  function button(name, label, action, cls = '') {
    const b = ctx.iconButton(name, label, action, cls);
    b.dataset.nodrag = '';
    b.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') e.preventDefault();
    });
    return b;
  }
  const setIcon = (b, name) => b.querySelector('use').setAttribute('href', '#i-' + name);
  const setLabel = (b, label) => {
    if (b.title !== label) {
      b.title = label;
      b.setAttribute('aria-label', label);
    }
  };

  // ---- 播放器。node 为正文里的页节点；为 null 时（播放列表接续到不在正文里的文件）建在一个不在文档里的节点上，
  // 之后该页出现在正文里时由 track.mjs host 放进去。
  function build(node, book, page, kind) {
    const host = node ?? document.createElement('div');
    if (!node) host.className = 'page';
    const el = document.createElement(kind);
    el.preload = 'metadata';
    el.controls = false;
    el.disableRemotePlayback = true;
    if (kind === 'video') {
      el.playsInline = true;
      el.disablePictureInPicture = true;
    }
    const p = {
      node: host,
      book,
      page,
      kind,
      el,
      state: 'idle',
      url: null,
      stamp: null,
      timer: 0,
      time: times.get(page) ?? S.savedPos(book, page),
      wantPlay: false,
      userPaused: false,
      done: false,
      narrow: null,
      extra: new Map(),
      by: null, // 谁开始播放它：'user' 后台播放、'scroll' 自动滚动、'auto' 自动播放、'walk' W / S（driver.mjs、order.mjs）
      visible: false, // 与视窗相交（media.mjs hooks.media 维护）
      // ---- 以下字段由各模块之后写入，这里一次声明（谁写谁读见注释）。
      hop: false, // 播放列表或自动滚动自动切到的，播不了即跳过（order.mjs claim、player.mjs fail）
      sec: null, // 开着影音折叠模式时当前所在的区段序号（player.mjs seek、sections.mjs、keys.mjs）
      selfSeek: false, // 下一次 seeking 是自己引起的，不清 sec（player.mjs、keys.mjs）
      ranges: null, // 这个媒体的区段书签并集（sections.mjs rangesOf 的缓存，书签变化时置空）
      _line: null, // 进度条自己的时间轴的缓存（shell.mjs lineOf）
      posEvery: 0, // 播放中定时记位置的定时器（player.mjs）
      away: null, // 画面在外部容器时页内的占位按钮（track.mjs）
      screen: null, // 画面在外部容器时的 .mv-screen（track.mjs）
      stillAt: 0, // 占位底下那一帧的序号（track.mjs still）
      lifted: false, // 全屏时临时挂在阅读区里（track.mjs lift）
      subs: null, // 字幕容器 .mv-subs（下面建；subtitles.mjs 读写）
      big: null, // 未选中时中央的大播放键（下面建）
      fail: null, // 播不了时的占位（下面建；player.mjs fail）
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
    // 未选中时中央的大播放键：不接收指针，点击落在画面 / 卡片上，等同点击画面（media.mjs tap）。
    p.big = make('span', 'mv-big');
    p.big.setAttribute('aria-hidden', 'true');
    p.big.append(icon('play'));
    if (kind === 'video') host.replaceChildren(el, p.subs, p.big);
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
      // 字幕区里的音柱：没有字幕可显示时，选中即显示、播放中跳动（wave.mjs）。
      const bars = make('span', 'mv-bars');
      bars.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < BARS; i++) bars.append(make('i'));
      p.subs.append(bars);
      p.wave = wave(p, bars);
      card.append(head, art, p.subs, p.shell);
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
    if (node) {
      node._dispose = () => S.letGo(p); // 正文回收这一页：当前曲目停放，其余释放（track.mjs）
      players.set(node, p);
    }
    decorate(p);
    render(p);
    return p;
  }
  // 音频卡片上的一行控件（视频没有）：播放键、进度条、时间（悬停换成快退 / 快进）、登记的按钮、「⋯」。
  function shell(p) {
    const s = make('div', 'mv-shell'),
      { bar, fill, knob } = makeBar(() => p),
      clockEl = makeTime(() => p, 'mv-time');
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
  function extraButton(p, c) {
    let b = p.extra.get(c);
    if (!b) {
      b = button(c.icon, t(c.label), () => c.click?.(p, api, b), 'mv-x');
      b.dataset.control = c.id;
      p.extra.set(c, b);
    }
    return b;
  }
  // 次要控件：登记的按钮。宽度够时排在一行，不够时收进「更多」弹出层（不换行、不溢出）。
  function secondary(p) {
    const list = [];
    for (const c of controls)
      if (c.card !== false && (!c.kinds || c.kinds.includes(p.kind))) {
        const b = extraButton(p, c);
        if (c.secondary === false) continue;
        list.push({ node: b, w: BTN, order: c.order ?? 50 });
      }
    return list.sort((a, b) => a.order - b.order);
  }
  function primaryExtra(p) {
    return controls
      .filter((c) => c.secondary === false && c.card !== false && (!c.kinds || c.kinds.includes(p.kind)))
      .map((c) => p.extra.get(c))
      .filter(Boolean);
  }
  function layoutControls(p) {
    if (!p.shell) return;
    const sec = secondary(p),
      W = p.shell.clientWidth,
      extra = primaryExtra(p);
    const fixed = PAD + BTN + p.timeEl.offsetWidth + BTN + extra.length * BTN + BAR_MIN + GAP * (4 + extra.length);
    const need = fixed + sec.reduce((n, x) => n + x.w + GAP, 0),
      narrow = W > 0 && W < need;
    p.more.before(...extra);
    if (narrow) {
      p.pop.append(...sec.map((x) => x.node));
      p.more.hidden = false;
    } else {
      p.more.before(...sec.map((x) => x.node));
      p.more.hidden = true;
      p.moreH.hide();
    }
    p.narrow = narrow;
    p.shell.classList.toggle('narrow', narrow);
    renderControls(p);
  }
  const fitter = new ResizeObserver((entries) => {
    for (const e of entries) {
      const p = players.get(e.target.closest('.page'));
      if (p) layoutControls(p);
    }
  });
  // 进度条（音频卡片、文件栏、文件详情框、画中画共用）：可点击、拖动、方向键定位；get() 为它当前作用的播放器（没有时为 null，不响应）。
  // 上面有一层 .mv-marks（书签标记，marks.mjs），进度由 paintBar 画；可交互的进度条接上悬停预览（peek.mjs）。
  // 进度条按时间轴画（core/timeline.mjs）：默认是这个播放器自己的（lineOf：整个文件；开着影音折叠模式且它有自己的区段时（S.secOf）为区段并集，
  // 点击与拖动只落在区段书签范围内，时间显示为「范围内已播 / 范围总长」）；宿主可以给 parts.line(播放器) 换成别的时间轴（trackbar.mjs：合并进度条），
  // 目标落在别的文件上时交给 parts.jump(span, t)（没有时为 ctx.media.merge.seek）：拖动中只移动滑块，松开才切过去。
  // 返回 parts {bar, fill, knob, line, jump, hold, axis}；hold 为拖动中滑块所在的轴上位置（null 为跟随播放），axis 为上次画的时间轴。
  function makeBar(get) {
    const bar = make('div', 'mv-bar'),
      track = make('div', 'mv-track'),
      fill = make('i', 'mv-fill'),
      knob = make('i', 'mv-knob');
    bar.dataset.nodrag = '';
    bar.tabIndex = 0;
    bar.setAttribute('role', 'slider');
    bar.setAttribute('aria-label', t('mvSeek'));
    bar.setAttribute('aria-valuemin', '0');
    track.append(fill);
    bar.append(track, make('div', 'mv-marks'), knob);
    const parts = { bar, fill, knob, line: null, jump: null, hold: null };
    let scrub = false,
      away = null; // 拖到别的文件上：松开时切过去的 {span, t}
    // 定位到轴上的位置 u：在这个播放器的文件里照旧定位；在别的文件里拖动中只移动滑块，commit 时切过去。
    function aim(p, u, commit) {
      const tl = lineFor(parts, p),
        r = fromAxis(tl, u);
      if (!r) return;
      if (r.span.page === p.page && r.span.book === p.book) {
        away = null;
        parts.hold = null;
        return S.seek(p, r.t);
      }
      away = r;
      if (!commit) {
        parts.hold = u;
        return paintBar(parts, p);
      }
      away = null;
      parts.hold = null;
      (parts.jump ?? ctx.media.merge.seek)(r.span, r.t);
    }
    const to = (e, commit = false) => {
      const p = get(),
        r = bar.getBoundingClientRect(),
        L = p ? length(lineFor(parts, p)) : 0;
      if (!L || !r.width) return;
      aim(p, Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * L, commit);
    };
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !get()) return;
      e.preventDefault();
      scrub = true;
      bar.setPointerCapture(e.pointerId);
      to(e);
    });
    bar.addEventListener('pointermove', (e) => {
      if (scrub) to(e);
    });
    bar.addEventListener('lostpointercapture', () => {
      scrub = false;
      const p = get(),
        r = away;
      away = null;
      parts.hold = null;
      if (p && r) (parts.jump ?? ctx.media.merge.seek)(r.span, r.t);
    });
    bar.addEventListener('keydown', (e) => {
      const p = get(),
        tl = p && lineFor(parts, p),
        L = tl ? length(tl) : 0;
      if (!L) return;
      const now = toAxis(tl, p.book, p.page, api.time(p)) ?? 0;
      const k = e.key,
        next =
          k === 'ArrowLeft' || k === 'ArrowDown'
            ? now - 5
            : k === 'ArrowRight' || k === 'ArrowUp'
              ? now + 5
              : k === 'Home'
                ? 0
                : k === 'End'
                  ? L
                  : null;
      if (next == null) return;
      e.preventDefault();
      e.stopPropagation();
      aim(p, Math.min(L, Math.max(0, next)), true);
    });
    peek(ctx, bar, () => {
      const p = get();
      return p ? { tl: lineFor(parts, p), player: p } : null;
    });
    return parts;
  }
  // 播放器自己的时间轴（见 makeBar）：按时长与区段（p.ranges 的同一份）记在播放器上，没变就是同一个对象。
  function lineOf(p) {
    const d = api.duration(p),
      rs = d ? S.secOf(p) : [],
      c = p._line;
    if (c && c.d === d && c.rs === rs) return c.tl;
    const tl = rs.length ? ofRanges(p.book, p.page, rs) : whole(p.book, p.page, d);
    p._line = { d, rs, tl };
    return tl;
  }
  const lineFor = (parts, p) => parts.line?.(p) ?? lineOf(p);
  // 画进度：parts 为 makeBar 的结果（播放器自己的就是 p），p 为作用的播放器（null 为空），at 为指定的时间（拖动、定位时）。
  // 位置与时间都是时间轴上的（见 makeBar）。
  function paintBar(parts, p, at) {
    const tl = p ? lineFor(parts, p) : EMPTY,
      total = length(tl),
      t = p ? (at ?? api.time(p)) : 0,
      now = parts.hold ?? (p ? (toAxis(tl, p.book, p.page, t) ?? 0) : 0),
      f = total ? Math.min(1, Math.max(0, now / total)) : 0,
      text = clock(now) + ' / ' + (total ? clock(total) : '-:--');
    parts.axis = tl; // 画的是哪条时间轴（宿主据此重画标记、按轴长设时间的宽度）
    parts.fill.style.transform = 'scaleX(' + f + ')';
    parts.knob.style.left = f * 100 + '%';
    parts.bar.setAttribute('aria-valuemax', String(Math.round(total || 0)));
    parts.bar.setAttribute('aria-valuenow', String(Math.round(now)));
    parts.bar.setAttribute('aria-valuetext', text);
    return text;
  }
  // 时间显示的宽度（ch）：按总时长的位数预留，播放中数字变化不推动其他控件。
  const timeWidth = (d) => (clock(d || 0) + ' / ' + clock(d || 0)).length;
  // 时间（音频卡片、文件栏共用）：当前 / 总时长；悬停或键盘聚焦时原位换成「快退」「快进」两个按钮（宽度不变，shell.css .mv-tbox）：
  // 点按一次 2 秒，长按与长按 A / D 的递增步长一致（同一份逻辑 S.hold，keys.mjs），显示同样的提示浮层；键盘按一次 2 秒。
  // get() 为它作用的播放器（没有时为 null，不响应）；hud 为提示显示在哪个浮层（hud.mjs，省略为主窗口的；画中画面板传入自己的）。返回 {box, text（时间文字）, sync(播放器)（按钮可用与否）,
  // size(时长)（按位数设宽度，变了返回 true）, labels()（换语言）}。
  function makeTime(get, cls, hud = S.hud) {
    const box = make('span', 'mv-tbox ' + cls),
      text = make('span', 'mv-clock'),
      steps = make('span', 'mv-steps');
    function step(name, label, d) {
      const b = button(name, t(label), () => {}, 'mv-step');
      b.dataset.d = d;
      let held = false;
      const end = () => {
        if (!held) return;
        held = false;
        S.hold.stop();
      };
      b.addEventListener('pointerdown', (e) => {
        const p = get();
        if (e.button !== 0 || !p || b.disabled) return;
        b.setPointerCapture?.(e.pointerId);
        held = S.hold.start(p, d, hud);
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(type, end);
      // 指针的点按已在按下 / 松开时处理；键盘（Enter / 空格）每按一次 2 秒。
      b.addEventListener('click', (e) => {
        const p = get();
        if (!e.detail && p && S.hold.start(p, d, hud)) S.hold.stop();
      });
      return b;
    }
    const back = step('rewind', 'mvBack', -1),
      fwd = step('fast-forward', 'mvFwd', 1);
    steps.append(back, fwd);
    box.append(text, steps);
    return {
      box,
      text,
      sync(p) {
        back.disabled = fwd.disabled = !p || p.state === 'failed';
      },
      size(d) {
        const w = String(timeWidth(d));
        if (box.dataset.w === w) return false;
        box.dataset.w = w;
        box.style.width = w + 'ch';
        return true;
      },
      labels() {
        setLabel(back, t('mvBack'));
        setLabel(fwd, t('mvFwd'));
      },
    };
  }
  // 时间显示按总时长的位数预留宽度：播放中数字变化不推动其他控件。
  function sizeTime(p) {
    if (p.clockEl?.size(api.duration(p))) layoutControls(p);
  }
  function progress(p, at) {
    if (p.bar) p.clockEl.text.textContent = paintBar(p, p, at);
  }
  function renderControls(p) {
    for (const [c, b] of p.extra) {
      const s = c.state?.(p, api, b) ?? {};
      b.disabled = !!s.disabled;
      if (s.pressed != null) b.setAttribute('aria-pressed', String(!!s.pressed));
      if (s.icon) setIcon(b, s.icon);
      setLabel(b, t(s.label ?? c.label));
    }
  }
  function render(p) {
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
  // ---- 视频全屏：页面全屏，该视频铺满窗口（.mv-full，样式在 shell.css），总控栏与文件栏照常从底缘弹出。
  // own：全屏是这里请求的（退出视频全屏时一并退出）；进入前已在全屏（工具栏的全屏按钮）时只铺满、不改变页面的全屏。
  let own = false,
    back = null;
  function fullscreen(p) {
    if (S.full === p) return leaveFull();
    if (S.full) drop();
    if (p.kind !== 'video' || p.state === 'failed') return;
    back = ctx.view.anchor();
    if (S.track === p && S.stage.where() === 'out') S.stage.back(); // 在画中画里的画面先收回页内
    S.select(p, 'press', { page: true }); // 全屏的视频即选中媒体（不压暗、没有大播放键），画面在页内
    enter(p);
    document.body.classList.add('mv-fullvideo');
    own = !document.fullscreenElement;
    if (own)
      document.documentElement.requestFullscreen?.().catch(() => {
        own = false;
        if (S.full === p) leaveFull();
      });
    changedFull();
  }
  // 铺满显示 p：先在正文里居中（窗口变成全屏尺寸、正文重排后它仍在虚拟列表的可见范围里，不被卸载），退出时回到 back；
  // 不在正文里的（别的书里、还没画出来的）临时挂到阅读区里。
  function enter(p) {
    S.full = p;
    const i = p.book === ctx.current ? p.book.pages.indexOf(p.page) : -1;
    if (i >= 0) ctx.view.jump({ i, f: 0.5 });
    if (!S.hosted(p)) S.lift(p);
    p.node.classList.add('mv-full');
  }
  // 当前曲目从 old 换成 p（track.mjs setTrack）：old 正在全屏时，视频接着全屏显示，其余退出全屏。
  function follow(old, p) {
    if (!S.full || S.full !== old || p === old) return;
    if (p?.kind !== 'video' || p.state === 'failed') return leaveFull();
    old.node.classList.remove('mv-full');
    S.unlift(old);
    enter(p);
    changedFull();
  }
  // 退出视频全屏：取消铺满，这里请求的页面全屏一并退出，回到进入前的阅读位置。
  function leaveFull() {
    if (!S.full) return;
    drop();
    if (own && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    own = false;
    restore();
    changedFull();
  }
  function drop() {
    S.full?.node.classList.remove('mv-full');
    S.unlift(S.full);
    S.full = null;
    document.body.classList.remove('mv-fullvideo');
    blockWheel();
  }
  // 窗口尺寸的变化由正文按视窗中心保持；全屏期间改变过的阅读位置在尺寸稳定后放回进入前的位置。
  function restore() {
    const a = back;
    back = null;
    const book = ctx.current;
    if (!book) return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (ctx.current !== book) return;
        const now = ctx.view.anchor(),
          i = a ? book.pages.findIndex((pg) => pg.name === a.name) : -1;
        if (!a) {
          if (now) ctx.view.top = 0;
        } else if (i >= 0 && (now?.name !== a.name || Math.abs(now.f - a.f) > 0.001)) ctx.view.jump({ i, f: a.f });
      }),
    );
  }
  function changedFull() {
    blockWheel();
    for (const p of S.all()) render(p);
    ctx.emit('media', 'full');
  }
  // 按 Esc 或别的方式退出了页面全屏：视频全屏随之结束。
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && S.full) {
      own = false;
      leaveFull();
    }
  });
  // 全屏期间滚轮不滚动正文（画面铺满窗口，滚动只会改变背后的阅读位置）。要拦默认滚动只能是非被动监听，
  // 而非被动的滚轮监听会让浏览器每次滚轮都先等主线程：只在全屏期间挂上，平时正文的滚轮滚动不经主线程。
  const noWheel = (e) => e.preventDefault();
  let wheelOff = false;
  function blockWheel() {
    if (!!S.full === wheelOff) return;
    wheelOff = !!S.full;
    if (wheelOff) ctx.main.addEventListener('wheel', noWheel, { passive: false });
    else ctx.main.removeEventListener('wheel', noWheel);
  }
  // 进度条上的标记、区段常显 / 变暗（sec-only）随书签、设置变化重画；只显示区段书签范围的进度随之重画。
  function decorate(p) {
    p.node.classList.toggle('sec-only', S.only && S.rangesOf(p).length > 0);
    for (const fn of decorators)
      try {
        fn(p);
      } catch (e) {
        console.warn(e);
      }
    progress(p);
  }
  function refreshAll() {
    for (const p of S.all()) {
      p.ranges = null;
      renderControls(p);
      decorate(p);
    }
    ctx.emit('media', 'controls');
  }
  ctx.on('lang', () => {
    for (const p of S.all()) {
      if (p.bar) {
        p.bar.setAttribute('aria-label', t('mvSeek'));
        setLabel(p.more, t('mvMore'));
        p.clockEl.labels();
      }
      render(p);
    }
  });
  Object.assign(S, {
    button,
    build,
    layoutControls,
    fitter,
    makeBar,
    makeTime,
    paintBar,
    timeWidth,
    sizeTime,
    progress,
    render,
    decorate,
    refreshAll,
    fullscreen,
    leaveFull,
    follow,
  });
}
