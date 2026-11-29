// 媒体与总控（reader/transport.mjs 的 ctx.transport）、文件栏、总控栏的衔接：
// - 后台播放（press，用于点击画面 / 卡片、它自己的播放键、文件栏的播放键、空格）：只播放 / 暂停这个文件，不滚动、不跳转，不启动自动滚动；
//   在阅读区点击的（from 'page'）同时落焦到它（track.mjs land，播不了的也落焦）；
//   开始播放时它成为当前曲目（p.by = 'user'）；它不在播放列表里时列表换成它所在的书（queue.mjs ensure），已在列表里的不改列表。
//   自动滚动运行中：点的是自动滚动正在播的那个，则暂停它并停止自动滚动；是别的媒体（不是当前曲目），则停止自动滚动并后台播放它；
//   是与自动滚动无关的当前曲目（漫画模式下，或混合模式尚未遇到媒体时）则只播放 / 暂停它，不影响自动滚动。
//   新的曲目的画面显示在哪里按上一次的明确选择（track.mjs）；当前曲目只播放 / 暂停，显示位置不变（页内占位自己负责收回）。
// - 自动滚动（三种模式的驱动器都在 reader/engine.mjs）与 W / S（reader/keys.mjs）经 ctx.media.run 播放、暂停媒体并查看它的状态
//   （run.first：阅读焦点是能播放的媒体时为它的页；run.play(页, by)：by 为 'scroll' 自动滚动或 'walk' W / S；run.busy：有后台曲目在播放）；
//   它们播放的媒体成为当前曲目，不读写播放列表；自动滚动的播完由它自己决定下一步（order.mjs finished → ctx.engine.ended），
//   W / S 的规则同自动播放（autoplay.mjs）。翻屏对齐经 ctx.media.align（autoplay.mjs）。
// - 当前文件（track.mjs target）变化时派发 ctx.emit('media', 'current')；当前曲目变了另派发 'track'（track.mjs），播放 / 暂停派发 'state'，
//   当前文件或当前曲目的时间变化派发 'time'（媒体元素自己的事件经 S.notify 转来，元素停放或在外部容器里时照样派发）。
// - 上一个 / 下一个媒体（总控栏）：自动滚动运行中由自动滚动切换（ctx.engine.goto：滑到居中播放）；否则有当前曲目时在播放列表里切换（不跳转，保持播放或暂停，queue.mjs）；
//   都不是时在本书里按页序滑到上一个 / 下一个媒体居中、落焦（ctx.motion，两端相接），不播放、不选中。
// - 播放速率 ctx.transport.playRate 作用于所有媒体元素（含之后加载的），变速不变调（preservesPitch 保持默认）。
// - 总控栏、文件栏经 ctx.media 读写音量，读当前文件（target）与当前媒体的名称与时间（now）；变化时派发 ctx.emit('media', 字段名)。
import { pageKind, shownName } from '../core/model.mjs';
import { stepIn } from '../core/playlist.mjs';

export function install(ctx, S) {
  const { main } = ctx,
    { players, times, api } = S;
  const start = (...a) => S.start(...a),
    current = (...a) => S.current(...a),
    fileTarget = (...a) => S.target(...a),
    pick = (...a) => S.pick(...a),
    select = (...a) => S.select(...a),
    claimNow = (...a) => S.claimNow(...a),
    candidates = (...a) => S.candidates(...a),
    sectionMap = (...a) => S.sectionMap(...a),
    savedPos = (...a) => S.savedPos(...a),
    inView = (...a) => S.inView(...a),
    align = (...a) => S.align(...a);
  // 有折叠规则生效（reader/fold.mjs 的 ctx.fold.on；没有时：滚动模式不是混合，或开着只播区段）。
  const folding = () => (ctx.fold ? !!ctx.fold.on : ctx.transport.mode !== 'mixed' || !!S.only);
  // 媒体一侧的区段规则（只播区段的筛选与起播位置都只经这两个函数，开关见 sections.mjs 的 S.only / S.sectionMap）：
  // allowed(书) → (页) => 是否过筛选：开着只播区段且本书有区段时要有自己的区段；head(页) 有自己区段时第一个区段的起点（秒），否则 0。
  const allowed = (book) => {
    const m = sectionMap(book);
    return m ? (page) => !!m.get(page.name)?.length : () => true;
  };
  const head = (page) => sectionMap(ctx.current)?.get(page.name)?.[0]?.a ?? 0;
  const on = (p) => (p.state === 'ready' && !p.el.paused) || p.wantPlay;
  const playerOf = (el) => S.playerOf(el?.closest?.('.page'));
  const pause = (p) => {
    if (p.wantPlay) p.wantPlay = false;
    else if (p.state === 'ready' && !p.el.paused) p.el.pause();
    p.userPaused = true;
  };

  // 停止自动滚动：暂停它正在播放和等着播放的媒体（算作手动暂停）；后台播放的不动。
  function pauseScroll() {
    if (S.queued?.play && S.queued.by === 'scroll') S.queued = null;
    for (const p of S.all()) if (p.by === 'scroll' && on(p)) pause(p);
  }
  // 播放状态变化后：当前文件可能变了。
  S.changed = () => later();

  // ---- 后台播放：单个媒体自己的播放键、点击画面、文件栏的播放键、空格。from：'page' 在阅读区点击，'bar' 文件栏的播放键、空格。
  function press(p, from = 'bar') {
    if (from === 'page' && p.book === ctx.current && S.hosted(p)) {
      const i = p.book.pages.indexOf(p.page);
      if (i >= 0) S.land(i);
    }
    if (p.state === 'failed') return;
    const tr = ctx.transport;
    if (tr.running && p === S.track && p.by === 'scroll') {
      if (on(p)) pause(p);
      tr.stop();
      return;
    }
    if (tr.running && p !== S.track) tr.stop();
    if (on(p)) {
      pause(p);
      return;
    }
    p.by = 'user';
    S.fresh?.(p);
    select(p, 'press');
    S.ensure?.(p);
    start(p);
  }

  // ---- 混合模式的驱动器（reader/engine.mjs）用：媒体按页（page 对象）指称，只看当前书、正文里的播放器。
  const playerAt = (page) => [...players.values()].find((p) => p.page === page && p.book === ctx.current);
  const run = {
    // 能否停下来播放：视频、音频，且没有记为播不了。
    playable: (page) => ['video', 'audio'].includes(pageKind(page)) && !page.bad && !S.failedPages.has(page),
    allowed, // 媒体一侧的区段筛选（见上），停靠媒体用（reader/autoscroll.mjs docks）
    // 开始运行时先播哪一个：阅读焦点是能播放的媒体就是它（在播放的接着播；刚播完的当前曲目除外）；否则为 null（直接滚动）。
    first() {
      const p = pick();
      return p && !(p === S.track && p.done) ? p.page : null;
    },
    // 播放这一页的媒体（已滚到视窗中央）：正在播放的不动；否则从记住的位置播放（只播区段时从区段开始，见 player.mjs start）。
    // by：'scroll' 自动滚动（播不了即跳过：hop）、'walk' W / S。窗口在后台时没有动画帧，立即接手（运动器已重画）。
    // fresh：滚动路线新落到这一页（不是暂停后继续同一个媒体）：有折叠规则生效时一律从头开始（有自己的区段则从第一个区段的起点），
    // 不读播放位置记忆；混合模式且没开只播区段时沿用记忆。
    play(page, by = 'scroll', fresh = false) {
      const from = fresh && folding() ? head(page) : null;
      const p = playerAt(page);
      if (p && (on(p) || (p.state === 'ready' && inView(p)))) {
        p.by = by;
        select(p, 'play');
        if (on(p)) return;
        if (from != null) S.seek(p, from);
        start(p);
        return;
      }
      const time = from ?? times.get(page) ?? savedPos(ctx.current, page);
      S.queued = { page, time, play: true, hop: by === 'scroll', by };
      claimNow();
      requestAnimationFrame(claimNow);
    },
    // 有后台曲目（'user'）正在播放（W / S 落到媒体时只落焦、不播放）。
    busy: () => !!S.track && S.track.by === 'user' && on(S.track),
    // 'wait' 等着挂源 / 播放；'playing' 在播放；'done' 播完（含区段播完）；'failed' 播不了；'away' 已离开视窗；'paused' 在视窗内被暂停。
    state(page) {
      if (S.queued?.page === page && S.queued.play) return 'wait';
      const p = playerAt(page);
      if (!p || !inView(p)) return 'away';
      if (p.state === 'failed') return 'failed';
      if (on(p)) return 'playing';
      if (p.done || (p.state === 'ready' && p.el.ended)) return 'done'; // 'pause' 先于 'ended' 到达
      return 'paused';
    },
    pause: pauseScroll,
  };

  // ---- 当前文件的变化（选中、滚动、切书后）：派发 'current'；marked 是当前媒体（它的时间变化派发 'time'）。
  let marked = null,
    markedPage = null,
    frame = 0;
  function mark() {
    const tg = fileTarget(),
      p = current() ?? null,
      page = tg?.page ?? null;
    if (p === marked && page === markedPage) return;
    marked = p;
    markedPage = page;
    ctx.emit('media', 'current');
  }
  function later() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        mark();
      });
  }
  // 滚动后当前文件可能变了（视窗中心换了一页）。
  main.addEventListener('scroll', later, { passive: true });

  // ---- 播放速率
  const rate = () => ctx.transport.playRate;
  function applyRate(p) {
    p.el.defaultPlaybackRate = rate();
    p.el.playbackRate = rate();
  }

  // ---- 媒体元素的事件（player.mjs 经 S.notify 转来）
  S.notify = (p, type) => {
    if (type === 'play') {
      select(p, 'play', { stay: true });
      later();
      ctx.emit('media', 'state');
    } else if (type === 'pause' || type === 'ended' || type === 'emptied') {
      later();
      ctx.emit('media', 'state');
    } else if (type === 'time' || type === 'durationchange') {
      if (p === marked || p === S.track) ctx.emit('media', 'time');
    } else if (type === 'meta') applyRate(p);
  };
  ctx.on('transport', (key) => {
    if (key === 'playRate') for (const p of S.all()) applyRate(p);
  });
  // 切书：当前文件可能变了（运行中的自动滚动由 reader/engine.mjs 自己处理）。
  ctx.on('select', () => later());

  // ---- 上一个 / 下一个媒体
  // 本书里按页序的目标页序号（两端相接；没有别的媒体时为 null）：从当前媒体或阅读焦点所在的页算起。
  function target(d) {
    const book = ctx.current;
    if (!book) return null;
    const list = candidates(book, sectionMap(book)),
      p = current(),
      cur = p && p.book === book ? book.pages.indexOf(p.page) : (S.focusFile()?.i ?? ctx.view.position()?.i ?? 0); // 滑动中是正在滑向的那一页
    return stepIn(list, cur, d);
  }
  const queueMode = () => !ctx.transport.running && !!S.track;
  function step(d) {
    if (queueMode()) return ctx.media.queue.step(d);
    const book = ctx.current,
      i = target(d);
    if (i == null || !book) return;
    if (ctx.transport.running) return ctx.engine?.goto(i);
    if (S.full) S.leaveFull();
    ctx.motion.to({ i, f: 0.5 }, { focus: i, owner: 'media' });
  }

  // ---- 总控栏读写的接口（ctx.media 由 media.mjs 建立；按属性描述符并入，保留取值函数）
  const bar = {
    // 后台播放 / 暂停：x 为播放器（文件栏传 target().player）或正文里媒体页内的元素。
    press: (x, from = 'bar') => {
      const p = x?.el instanceof HTMLMediaElement ? x : playerOf(x);
      if (p) press(p, from);
    },
    // 当前文件（文件栏）：{book, page, i, kind, player}，见 track.mjs target。
    target: () => fileTarget(),
    // 视频全屏（文件栏的全屏按钮）：再按一次退出；isFull(p) 是否正在全屏。
    fullscreen: (p) => S.fullscreen(p),
    isFull: (p) => !!p && S.full === p,
    get volume() {
      return S.volume;
    },
    get muted() {
      return S.muted;
    },
    // hud：提示浮层（hud.mjs 的实例，画中画面板的按键传入），省略时不显示提示。
    setVolume: (v, hud = null) => S.setVolume(v, hud),
    setMuted: (b) => S.setMuted(b),
    volIcon: () => S.volIcon(),
    step,
    canStep: (d) => (queueMode() ? ctx.media.queue.canStep(d) : target(d) != null),
    hasMedia: (book) => !!book?.pages.some((pg) => ['video', 'audio'].includes(pageKind(pg))),
    // 有没有当前曲目（总控栏右区的禁用规则用）。
    hasTrack: () => !!S.track,
    run,
    align: (d, step) => align(d, step),
    // 当前媒体的名称（最末一段）、完整路径、时间与时长（秒）、是否在播放；没有当前媒体时为 null。
    now() {
      const p = current();
      if (!p) return null;
      const full = shownName(p.page);
      return {
        name: full.slice(full.lastIndexOf('/') + 1),
        full,
        time: api.time(p),
        duration: api.duration(p),
        playing: on(p),
      };
    },
  };
  Object.defineProperties(ctx.media, Object.getOwnPropertyDescriptors(bar));
  Object.assign(S, { press, mark: later, markNow: mark, on, pause });
}
