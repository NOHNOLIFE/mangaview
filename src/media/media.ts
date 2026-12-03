// 视频、音频：正文里的播放器（原生 <video> / <audio> 负责播放，外面套一层自绘的壳）、当前曲目与后台播放、播放列表、自动播放、统一音量和媒体按键。
// - 页的类型按扩展名判断（model.ts kindOf）；排版见 model.ts offsets（视频按帧比例、高于视窗时封顶到一屏，音频是固定高度的横条）。
// - 正文里的媒体页由 view.ts 的 hooks.media 交给这里：与视窗相交的媒体挂上源（对象 URL，浏览器按需读取，不整体读进内存），
//   离开视窗即卸载源、释放解码器；相邻页不预加载。例外是当前曲目（track.ts、stage.ts）：离开视窗、切书都保持源，页被回收时停放，回到正文时放回页里。
//   缩略图栏、全屏缩略图里是固定样式的占位（ctx.mediaTile），不读文件。
// - 帧尺寸、时长在首次挂上源时读到，记入页记录（page.w / h / d），之后排版不再读文件；浏览器播不了的文件记下当时的
//   大小和修改时间（page.bad），文件没变就不再探测，只在用户点「重试」或文件变化后重做（变化在该页本来要读取时顺带比较）。
// - 只与该文件有关的按钮登记在 ctx.player.add（添加书签、标记范围、字幕等）：音频卡片上排成一行（默认是次要控件，宽度不够时收进弹出层；
//   card: false 的不上卡片，如字幕），文件栏（reader/filebar.ts）与总控栏的字幕按钮按 id 取用同一份登记（ctx.player.controls()），
//   点击、状态都带上所在的按钮；视频画面内没有控件。
//   列表级的控制（音量、上一个 / 下一个媒体、播放速率）在总控栏（reader/controlbar.ts），经 ctx.media 读写；自动滚动的循环在总控（ctx.transport.loop），
//   后台播放的循环范围、过滤与收藏列表在播放列表（ctx.media.queue，queue.ts），它们的按钮和列表在播放器面板（deck.ts、deckview.ts）；
//   进度条上有一层 .mv-marks 容器，ctx.player.decorate(fn) 在每个播放器创建时（以及 ctx.player.refresh() 时）调用 fn(播放器) 画标记。
// - 当前曲目、阅读焦点与当前文件（track.ts 与 readfocus.ts，规则见 core/selection.ts）：当前曲目即选中媒体，不压暗、没有大播放键；
//   阅读焦点是当前书里「眼前的」一页（落焦动作设定，视窗动过即为视窗中线所在的页），ctx.media.focus() → {book, page, i, kind, player} 或 null，
//   ctx.media.land(i) 落焦到当前书第 i 页（调用前已滚到位；正要滑过去的 land(i, 目标位置) 先落焦，被打断 land(-1)），变化时派发 ctx.emit('media', 'focus')；空格作用于它（能播放时，keys.ts）；
//   当前文件是当前曲目，否则阅读焦点所在的页，文件栏、长按 A / D 作用于它；ctx.media.current() 是其中的媒体播放器（没有为 null），
//   ctx.media.here() 是书签作用的媒体播放器，ctx.media.track() 是当前曲目的播放器。
//   当前曲目的画面的显示位置（页内 / 外部容器）是 ctx.media.stage（stage.ts）。
// - 后台播放与自动滚动的分工（driver.ts）：点媒体本体、它自己的播放键、文件栏的播放键、空格只是后台播放它（不滚动、不跳转）；
//   自动滚动播放的媒体（p.by === 'scroll'）播完由自动滚动决定下一步，后台播放的（'user'）与自动播放开始的（'auto'）按播放列表接续，W / S 开始的（'walk'）播完即停。
// - 播放列表的规则在 core/playlist.ts，没有当前曲目时的上一个 / 下一个媒体在 core/sections.ts；媒体页的时间范围（页记录上的 a / b）的规则在 core/timeline.ts，起播、定位、播完在 sections.ts。
// - 播放位置记忆：会话内存在 times，持久化在书目记录的 book.mediaPos=[{page:页名,t:秒}]（按条目合并，见 merge.ts），
//   只在暂停、离开视窗、切书、关闭窗口时保存，播放中至多每 POS_EVERY 毫秒保存一次；播到结尾（剩余不足 5 秒）清除。
// 对外接口一览（登记在这里，各成员由所标的文件挂上；外部只经 ctx.media / ctx.player，不碰 S）：
// - ctx.media：本文件——current here track stage focus land goto noteDuration hud；driver.ts——press target fullscreen isFull volume muted setVolume setMuted volIcon
//   step canStep hasMedia hasTrack run align（volume / muted 是取值函数，按属性描述符并入）；queue.ts——queue；follow.ts——follow；merge.ts——merge；subtitles.ts——subs；surface.ts——surface tap。
// - ctx.player：本文件——add controls seekBar timeBox paintBar paintLine decorate refresh list position api；marks.ts——drawMarks（ctx.marks.attachPlayer 登记）。
// - 其余：ctx.mediaTile（本文件，art.ts 的占位小块）、ctx.pageHold（keys.ts，长按 A / D 快退 / 快进）、ctx.fileCard（filecard.ts）。
// 本文件是唯一入口：建立子模块共享的 S，按顺序装配子模块，对外提供 ctx.media、ctx.player（含 api）和正文的 ctx.view.hooks.media。
// 老音轨兜底（audiofix.ts 控制、audioprobe.ts 读盘与按需加载、audioengine.ts 解码与输出，规则在 core/audiofix.ts、core/audiosync.ts）由 player.ts 在视频读到元数据时触发（S.fix）。
// 子模块（安装顺序）：volume 统一音量；sections 媒体页的时间范围；
// position 播放位置记忆；hud 提示浮层；seekbar 进度条与时间显示；shell 壳的 DOM 与状态显示；fullscreen 视频全屏；player 播放器的状态（挂源、失败、播放 / 暂停）；
// stage 后台播放的停放与画面的显示位置；track 当前曲目与当前文件；readfocus 阅读焦点；autoplay 自动播放；keys 媒体按键；surface 画面的交互（单击播放 / 暂停、横向拖动定位）；driver 与总控、文件栏的衔接（含播完后的去向、待接手的播放请求、翻屏对齐）；
// queue 播放列表；follow 跟随（播放列表换曲目时正文跟到新曲目）与定位；subtitles 外挂字幕。
// 进度条上的书签标记在 marks.ts（由 bookmarks.ts 安装，建好 ctx.player 后经 ctx.marks.attachPlayer 登记）。
import type { Book, MediaKind, Page, Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type {
  MediaApi,
  MediaPlayer,
  MediaState,
  PageNode,
  PlayerApiCore,
  PlayerControl,
  PlayerDecorator,
} from './types.ts';
import { isAvPage, pageKind, shownName, stem } from '../core/model.ts';
import { midName } from '../ui/names.ts';
import { mediaTile } from './art.ts';
import { noteDuration } from './durations.ts';
import { createFix } from './audiofix.ts';
import { audioIo } from './audioprobe.ts';
import { install as volume } from './volume.ts';
import { install as sections } from './sections.ts';
import { install as position } from './position.ts';
import { install as hud } from './hud.ts';
import { install as seekbar } from './seekbar.ts';
import { install as shell } from './shell.ts';
import { install as fullscreen } from './fullscreen.ts';
import { install as player } from './player.ts';
import { install as stage } from './stage.ts';
import { install as track } from './track.ts';
import { install as readfocus } from './readfocus.ts';
import { install as autoplay } from './autoplay.ts';
import { install as keys } from './keys.ts';
import { install as surface } from './surface.ts';
import { install as driver } from './driver.ts';
import { install as queue } from './queue.ts';
import { install as subtitles } from './subtitles.ts';
import { install as follow } from './follow.ts';

export function install(ctx: Ctx): void {
  // S：子模块之间共享的状态与函数。状态：players 正文里的媒体页节点 → 播放器（不含停放中的当前曲目；全部播放器用 S.all()）、
  // times 会话内的播放位置、controls / decorators 登记的按钮与装饰、failedPages 打不开的页、
  // track 当前曲目（track.ts）、api 播放器对外的操作；
  // volume / muted（volume.ts）由各子模块维护。函数由各子模块安装时登记，经 S 互相调用。
  // S 的全部成员（按安装的子模块登记，函数调用时才取，所以子模块之间不必关心安装先后）：
  //   状态与登记：players times controls decorators failedPages track api；all() find(书, 页) playable(页)；
  //   volume.ts：volume muted setVolume setMuted volIcon；
  //   sections.ts：clipOf clipStart clipTick clipAim；position.ts：savedPos resume rest forget remember；hud.ts：hud makeHud；
  //   seekbar.ts：makeBar makeTime paintBar paintLine；shell.ts：button build layoutControls fitter sizeTime progress render decorate refreshAll；
  //   fullscreen.ts：fullscreen leaveFull follow full；player.ts：moveTo seek events load unload dispose start selfSeek；
  //   stage.ts：stage hosted host lift unlift playerOf letGo unpark seat chooseStage stageChanged；track.ts：select release after stop inView target current here pick；
  //   readfocus.ts：focusFile land focusSoon；
  //   autoplay.ts：autoplayOn；keys.ts：hold；driver.ts：press mark markNow on pause changed notify finished claim；
  //   queue.ts：proceed ensure routeItems playItem；merge.ts：onDuration mergeNext takeWarm；marks.ts（书签模块安装）：drawPlayer drawBar attachPlayer。
  // 播放器对象 p 的全部字段在 shell.ts build() 里一次声明（含 by、hop 等的含义）。
  const S = {
    players: new Map<Element, MediaPlayer>(), // 正文里的媒体页节点 → 播放器
    times: new WeakMap<Page, Seconds>(), // 本次会话里各媒体的播放位置（页对象 → 秒），卸载源之后回来从这里继续
    controls: [] as PlayerControl[],
    decorators: [] as PlayerDecorator[],
    failedPages: new WeakSet<Page>(), // 本次会话里打不开的页：自动切换时跳过
    track: null as MediaPlayer | null,
  } as MediaState;
  // 能播放的视频、音频页：是影音类型，没有记为播不了（page.bad），本次会话里也没打不开过。各处判断「能不能停下来播放」都经它。
  S.playable = (page) => !!page && isAvPage(page) && !page.bad && !S.failedPages.has(page);
  // 全部活着的播放器：正文里的，加上停放中的当前曲目（只有它可以不在正文里）。
  S.all = () => {
    const out = [...players.values()],
      tr = S.track;
    if (tr && players.get(tr.node) !== tr) out.push(tr);
    return out;
  };
  const find = (book: Book, page: Page): MediaPlayer | null =>
    S.all().find((q) => q.book === book && q.page === page) ?? null;
  S.find = find;
  const { players, controls, decorators } = S;
  // 播放器对外的操作（供书签等使用）。
  const api: PlayerApiCore = {
    play: (p) => S.start(p),
    pause: (p) => {
      p.userPaused = true;
      p.el.pause();
    },
    seek: (p, s) => S.seek(p, s),
    duration: (p) => (Number.isFinite(p.el.duration) ? p.el.duration : (p.page.d ?? null)),
    time: (p) => (p.state === 'ready' ? p.el.currentTime : S.resume(p.book, p.page)),
  };
  S.api = api;
  // 老音轨兜底（audiofix.ts）：页记录 page.ac 变了就保存（当前书经 measured，别的书经 persist）；增益取统一音量 S.volume / S.muted。
  S.fix = createFix<MediaPlayer>({
    ...audioIo,
    save(p) {
      if (p.book === ctx.current) ctx.view.hooks.measured?.();
      else ctx.safe(ctx.persist)(p.book);
    },
    gain: () => (S.muted ? 0 : S.volume),
    muted: () => S.muted,
  });
  ctx.on('media', (key) => {
    if (key === 'volume') S.fix.volume();
  });
  volume(ctx, S);
  sections(ctx, S);
  position(ctx, S);
  hud(ctx, S);
  seekbar(ctx, S);
  shell(ctx, S);
  fullscreen(ctx, S);
  player(ctx, S);
  stage(ctx, S);
  track(ctx, S);
  readfocus(ctx, S);

  // ---- 正文里的媒体页（view.ts paint 调用）：k 为 0 是正文，1 是缩略图栏；visible 为与视窗相交。
  // 停放中的当前曲目的页回到正文：放回页里（stage.ts host），不重新加载。当前曲目不可见时也不卸载源（后台播放）。
  ctx.view.hooks.media = (node: PageNode, book: Book, page: Page, kind: MediaKind, k: number, visible: boolean) => {
    if (k) {
      if (!node.firstChild) node.append(ctx.mediaTile(page, book));
      return;
    }
    let p = players.get(node);
    if (!p) {
      const tr = S.track;
      if (tr && players.get(tr.node) !== tr && tr.book === book && tr.page === page) S.host((p = tr), node);
      else p = S.build(node, book, page, kind);
    }
    p.visible = visible;
    S.mark();
    S.focusSoon();
    if (visible) S.claim(p);
    if (visible) {
      if (p.state === 'idle') S.load(p);
    } else if (p !== S.track && (p.state === 'loading' || p.state === 'ready')) S.unload(p);
  };
  autoplay(ctx, S);

  // 画面的点击与横向拖动（ctx.media.tap、ctx.media.surface）在 surface.ts。
  ctx.mediaTile = (page, book = ctx.current) =>
    mediaTile(ctx, page, pageKind(page), book, midName(stem(shownName(page))));
  ctx.media = {
    current: () => S.current(),
    here: () => S.here(),
    // 当前曲目的播放器（没有为 null；播放器面板用，与当前文件无关）。
    track: () => S.track,
    stage: S.stage,
    // 阅读焦点（readfocus.ts）：focus() → {book, page, i, kind, player} 或 null；land(i) 落焦到当前书第 i 页（调用前已滚到位）。
    focus: () => S.focusFile(),
    land: (i, to) => S.land(i, to),
    // 别处打开文件时顺手读到的时长（悬停预览取帧）：页上还没有时记下并保存，合并进度条据此重算。
    noteDuration(book, page, d) {
      if (noteDuration(ctx, book, page, d)) S.onDuration();
    },
    // 在 host 里建一个提示浮层（hud.ts；播放器面板用，阅读界面的是 S.hud）。
    hud: (host) => S.makeHud(host),
    // 跳到媒体书签（marks/actions.ts，正文已滚到该页并落焦）：定位到书签时间，不改变播放状态——正在播放的从书签时间接着播，
    // 否则保持暂停；不成为当前曲目、不改播放列表。还没有播放器的，挂上源时从这个时间开始（player.ts 经 S.resume 读）。
    goto(book, page, s) {
      if (!Number.isFinite(s)) return;
      S.rest(page, s);
      const p = find(book, page);
      if (p && p.state !== 'failed') S.seek(p, s);
    },
  } as MediaApi;
  keys(ctx, S);
  surface(ctx, S);
  // ---- 播放器的扩展点：登记按钮、画进度条上的标记。
  // add({id,icon,label(文案 key),order?,secondary?=true,card?=true,kinds?:['video','audio'],click(播放器,api,按钮),state?(播放器,api,按钮)→{disabled,pressed,icon,label}})
  // 文件栏用：controls() 登记的按钮；seekBar(get) 建一条进度条（get() 为它作用的播放器），paintBar(进度条, 播放器) 画进度、返回时间文字；
  // timeBox(get, 类名, 提示浮层?) 建时间（悬停换成快退 / 快进，提示显示在给出的浮层里，省略为阅读界面的，见 seekbar.ts makeTime）。
  // 文件详情框（filecard.ts）用：seekBar、paintLine(进度条, 时间轴, 书, 页, 时间)（没有播放器时直接按时间轴画）、position(书, 页)。
  ctx.player = {
    add(c) {
      controls.push(c);
      for (const p of S.all()) S.layoutControls(p);
    },
    controls: () => controls,
    seekBar: (get) => S.makeBar(get),
    timeBox: (get, cls, hud) => S.makeTime(get, cls, hud),
    paintBar: (parts, p, at) => S.paintBar(parts, p, at),
    paintLine: (parts, tl, book, page, t) => S.paintLine(parts, tl, book, page, t),
    decorate(fn) {
      decorators.push(fn);
      for (const p of S.all())
        try {
          fn(p);
        } catch (e) {
          console.warn(e);
        }
    },
    refresh() {
      S.refreshAll();
    },
    list: () => S.all(),
    // 某个文件的播放进度 {t, d, playing}（文件详情框用，不读文件）：有播放器时是它的实时值，否则是本次会话记下的或保存的位置、页记录里的时长（未知为 null）。
    position(book, page) {
      const p = find(book, page);
      if (p) return { t: api.time(p) || 0, d: api.duration(p), playing: p.state === 'ready' && !p.el.paused };
      return { t: S.resume(book, page), d: page.d ?? null, playing: false };
    },
    api,
  };
  ctx.marks.attachPlayer(ctx.player); // 进度条上的书签标记与添加书签按钮（marks.ts）
  driver(ctx, S);
  queue(ctx, S);
  follow(ctx, S);
  subtitles(ctx);
  // 书签增删（本窗口或别的窗口）后重画该书的播放器上的标记；别的窗口保存的播放位置，本窗口还没挂上源的播放器随之跟进。
  const refreshBook = (book: Book) => {
    for (const p of S.all()) if (p.book === book) S.decorate(p);
  };
  ctx.on('marks', refreshBook);
  ctx.on('synced', (book, keys) => {
    if (keys.includes('bookmarks')) refreshBook(book);
    if (keys.includes('mediaPos'))
      for (const p of S.all())
        if (p.book === book && p.state !== 'ready') {
          S.rest(p.page, S.savedPos(book, p.page));
          S.progress(p);
        }
  });
}
