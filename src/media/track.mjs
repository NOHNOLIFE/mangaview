// 当前曲目（选中媒体，规则见 core/selection.mjs）、它的画面的显示位置（ctx.media.stage）、阅读焦点（ctx.media.focus / land），以及当前文件与书签作用的对象。
// - 当前曲目 S.track：带 .selected 类（不压暗、没有大播放键，shell.css）。select(播放器, 原因, {stay, page}) 换成别的，release(播放器) 被释放或打不开、
//   stop() 结束后台播放（播放列表没有可接续的项时，queue.mjs）时取消；离开视窗、切书都不取消（由自动播放开始、用户尚未接手的除外，见 autoplay.mjs）。变化时派发 ctx.emit('media', 'track')。
//   换成别的之前，原曲目是视频时把它当前的画面存为该文件的小图（ctx.frames.keep，不读文件）。
// - 后台播放：当前曲目的播放器脱离正文的虚拟列表存活。正文回收它所在的页时（view.mjs release → letGo）不释放，而是把页的内容收进一个
//   不在文档里的节点（unhost），媒体元素移到主文档里隐藏的停放处（#mv-park），继续播放、保持源；该页再出现在正文里时（hooks.media → host）
//   把内容和媒体元素放回页里，不重新加载、不中断。其余播放器照旧：离开视窗卸载源，页被回收即释放（dispose）。
//   播放列表接续到不在正文里的文件（别的书里的、没滚到的）时，播放器不经正文直接建出来（shell.mjs build(null, …)），同样停放。
//   不在正文里的播放器只能是当前曲目：换成别的当前曲目时，停放中的原曲目随即释放。
// - 显示位置（ctx.media.stage）：当前曲目的画面在页内（页不在正文里时停放），或在登记的外部容器里（如画中画窗口，可以在另一个文档里）。
//   画面是媒体元素与字幕容器（p.el、p.subs）：移出时包进一个 div.mv-screen（另带 .video / .audio 类，样式由容器所在的文档提供）放进容器，
//   页内原位置显示占位（.mv-away：视频盖住画面，音频在卡片的字幕区；点它只把画面收回页内，不触发翻屏等其他点击）；收回时放回原处、移除 .mv-screen。
//   视频的占位底下是压暗的一帧：搬走那一刻从媒体元素画到 canvas 上（不读文件）；元素还没有画面（从未在页内显示过）时用它已有的缩略图
//   （ctx.frames.cached，不生成），都没有时是黑底。
//   搬动都在同一任务内同步完成：同一文档内优先用 moveBefore（保持播放状态），跨文档时直接移入。
//   - stage.where() → 'page' | 'out'：当前曲目的画面现在在哪里（'out' 时在 stage.container 里）；
//   - stage.container：登记的外部容器（没有为 null）；
//   - stage.take(容器)：登记容器并把当前曲目的画面移进去（没有当前曲目时只登记，之后成为当前曲目的直接进去）；
//   - stage.back()：画面收回页内，容器仍登记（可再 take(stage.container)）；stage.drop()：收回并注销容器（外部窗口关闭时）；
//   - stage.screen()：当前曲目在外部容器里的 .mv-screen，没有为 null。
//   位置变化（含换了当前曲目、画面换了一个 .mv-screen）时派发 ctx.emit('media', 'display')。
//   显示位置跟随上一次的明确选择（take 选外部，back 选页内；drop 后为页内）：换当前曲目时 select(p, 原因, {stay: true})
//   （播放列表里的切换、接续、移除）保持原来的显示位置；其余方式开始播放新的曲目时，后台播放的（p.by === 'user'：点文件本体、播放键、
//   文件栏的播放键、空格、书签跳转）按上一次的选择放（选的是外部且容器登记着就直接进去，页内不显示）；自动滚动、自动播放的
//   与 {page: true}（全屏）、视频全屏期间换上的在页内显示，不改变那个选择。
// - 视频全屏期间（S.full，shell.mjs）当前曲目不在正文里时（别的书里、没滚到的），lift(p) 把它的页节点临时挂到阅读区里
//   （铺满窗口显示），unlift(p) 取下（媒体元素先回停放处）；该页回到正文时 host 一并接手。playerOf(页节点) 找节点对应的播放器（含这种情况）。
// - 阅读焦点（规则见 core/selection.mjs focusAt）：当前书里的一页，没有书时为空。落焦动作调用 land(i)（ctx.media.land，调用前已滚到位）
//   记下这一页与当时的滚动位置；视窗没有再动（正文重排的校正不算动，view.mjs correctedTop）就保持，否则是视窗中线所在的页（centerIndex，
//   单文件模式下是显示的那一页）；不落在被折叠的页上（视窗中线在折叠行上时取该行之后最近的未折叠页，没有则取之前的，
//   规则同在 focusAt，按 view.folded 的段二分查找），文件栏、空格因此不作用到被折叠的文件。focusFile() / ctx.media.focus() → {book, page, i, kind, player}（媒体页带上它的播放器）或 null。
//   不随鼠标悬停改变。滚动、重画、切书后每帧至多核对一次（focusSoon），只按页的累计高度二分查找，不遍历页、不读布局；
//   变化时派发 ctx.emit('media', 'focus')，并让当前文件随之更新（S.mark）。
//   显示：焦点是视频、音频时它的页节点带 .mv-focus（未选中时大播放键是强调色，视频恢复到普通的压暗程度，shell.css；
//   当前曲目不显示）；页节点回收、停放（unhost / host）时不带走，由下一次核对标到新节点上。
// - 当前文件（target，规则见 core/selection.mjs fileTarget：有当前曲目时就是它——播放或暂停、在不在视窗里、在不在本书都一样；
//   没有当前曲目时是阅读焦点所在的页，含图片）：文件栏、长按 A / D 作用的对象，{book, page, i, kind, player}；
//   current 是其中的媒体播放器（播不了的、图片为 null）。书签作用的对象（here：当前曲目在本书且中线在视窗内时是它，
//   否则阅读焦点所在的页的播放器）：书签快捷键、右键书签面板。
// - 自动滚动开始时先播哪个、空格作用于哪个（pick：阅读焦点是能播放的视频、音频时是它的播放器，否则为 null）。
import { extend } from '../core/lang.mjs';
import { pageKind, at } from '../core/model.mjs';
import { selectAfter, focusAt, fileTarget, markTarget } from '../core/selection.mjs';

extend({
  mvAway: [
    'Playing in picture-in-picture',
    '正在画中画播放',
    'ピクチャーインピクチャーで再生中',
    'PIP 화면에서 재생 중',
  ],
  mvAwayBack: ['Click to show it here', '点击在此处显示', 'クリックでここに表示', '클릭하면 여기에 표시'],
});

export function install(ctx, S) {
  const { main, make, icon, t } = ctx,
    { players } = S;
  const park = make('div');
  park.id = 'mv-park';
  park.setAttribute('aria-hidden', 'true');
  document.body.append(park);
  const stage = { where: 'page', out: null, want: 'page' }; // want：上一次明确选择的显示位置
  const hosted = (p) => !!p && players.get(p.node) === p;
  const changed = () => ctx.emit('media', 'display');

  // ---- 搬动：同一文档、都在文档里时用 moveBefore（不重新加载、不中断），否则 insertBefore（同一任务内移回文档的媒体不会被暂停）。
  function move(child, parent, before = null) {
    if (child.parentNode === parent && child.nextSibling === before) return;
    if (parent.moveBefore && child.isConnected && parent.isConnected && child.ownerDocument === parent.ownerDocument)
      try {
        parent.moveBefore(child, before);
        return;
      } catch {
        // 退回普通插入
      }
    parent.insertBefore(child, before);
  }
  // 页内的原位置：视频的画面、字幕层在页节点里大播放键之前；音频的字幕区在卡片里壳之前，媒体元素在大播放键之前。
  function home(p, withEl) {
    if (p.kind === 'video') {
      move(p.subs, p.node, p.big);
      if (withEl) move(p.el, p.node, p.subs);
    } else {
      move(p.subs, p.card, p.shell);
      if (withEl) move(p.el, p.node, p.big);
    }
  }
  // 画面在外部时页内的占位：点它只收回画面，不再冒泡到正文（点击翻屏、媒体的点击都不触发）。
  function awayOf(p) {
    if (!p.away) {
      p.away = make('button', 'mv-away');
      p.away.type = 'button';
      p.away.append(make('span', 'mv-away-text'));
      p.away.addEventListener('click', (e) => {
        e.stopPropagation();
        S.stage.back();
      });
      labelAway(p);
    }
    return p.away;
  }
  function labelAway(p) {
    p.away
      .querySelector('.mv-away-text')
      .replaceChildren(
        icon(p.kind === 'video' ? 'film' : 'music'),
        make('span', '', t('mvAway')),
        make('small', '', t('mvAwayBack')),
      );
  }
  // 视频的占位底下的画面：搬走那一刻的一帧（媒体元素有画面时直接画，不读文件），否则已有的缩略图（不生成），都没有时不放（黑底）。
  const STILL_W = 640;
  function still(p) {
    const away = p.away,
      el = p.el,
      token = (p.stillAt = (p.stillAt ?? 0) + 1);
    away.querySelector(':scope > .mv-still')?.remove();
    if (el.videoWidth && el.videoHeight && el.readyState >= 2) {
      const k = Math.min(1, STILL_W / el.videoWidth),
        c = make('canvas', 'mv-still');
      c.width = Math.max(1, Math.round(el.videoWidth * k));
      c.height = Math.max(1, Math.round(el.videoHeight * k));
      try {
        c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
        away.prepend(c);
        return;
      } catch {
        // 画不了时退回缩略图
      }
    }
    Promise.resolve(ctx.frames?.cached?.(p.book, p.page))
      .then((th) => {
        if (!th?.url || p.stillAt !== token || p.away !== away) return;
        const img = new Image();
        img.className = 'mv-still';
        img.alt = '';
        img.draggable = false;
        img.src = th.url;
        away.prepend(img);
      })
      .catch(() => {});
  }
  // 按状态放好媒体元素与字幕容器：外部容器里（当前曲目且 where 为 'out'）、页里（在正文里）、停放处（不在正文里，字幕容器留在页的内容里）。
  function seat(p) {
    const out = p === S.track && stage.where === 'out' && stage.out;
    if (out) {
      const scr = (p.screen ??= make('div', 'mv-screen ' + p.kind));
      if (scr.parentNode !== out) out.append(scr);
      const away = awayOf(p);
      if (p.kind === 'video' && p.el.parentNode !== scr) still(p); // 搬走的那一刻（已在外部的重新放置时保留原来那一帧）
      if (p.kind === 'video') move(away, p.node, p.big);
      else move(away, p.card, p.shell);
      move(p.el, scr);
      move(p.subs, scr);
      p.node.classList.add('mv-out');
      return;
    }
    p.away?.remove();
    p.node.classList.remove('mv-out');
    if (hosted(p) || p.lifted) home(p, true);
    else {
      home(p, false);
      move(p.el, park);
    }
    p.screen?.remove();
  }
  // 停放中的播放器回到正文的页节点 node：页的内容、类名一起搬过去，媒体元素放回原处（或留在外部容器里）。
  function host(p, node) {
    const old = p.node;
    for (const c of old.classList) if (c !== 'mv-focus') node.classList.add(c);
    node.replaceChildren(...old.childNodes);
    if (p.lifted) {
      p.lifted = false;
      old.remove(); // 全屏时临时挂在阅读区里的节点（lift）
    }
    p.node = node;
    players.set(node, p);
    node._dispose = () => letGo(p);
    seat(p);
    if (p.art) ctx.coverBg?.(p.art, p.book); // 停放期间封面可能换了（'cover' 事件只更新文档里的）
    S.render(p);
  }
  // 正文回收当前曲目的页：媒体元素先移到停放处（仍在文档里，不中断），页的内容收进不在文档里的节点。
  function unhost(p) {
    if (S.full === p) S.leaveFull();
    const node = p.node,
      keep = make('div');
    for (const c of node.classList) if (c !== 'mv-focus') keep.classList.add(c);
    players.delete(node);
    p.node = keep;
    p.visible = false;
    if (p.el.parentNode === node) move(p.el, park);
    keep.append(...node.childNodes);
  }
  // 正文回收一页（view.mjs release 经 node._dispose）：当前曲目停放，其余释放。
  function letGo(p) {
    if (p === S.track && p.state !== 'failed') unhost(p);
    else S.dispose(p);
  }
  // 释放播放器时：移除停放处、外部容器里的媒体元素与 .mv-screen。
  function unpark(p) {
    if (p.el.parentNode === park) p.el.remove();
    p.screen?.remove();
  }

  // ---- 当前曲目
  // stay：保持原来的显示位置；page：在页内显示（全屏）。其余按上一次的选择放后台播放的曲目（见文件开头）。
  function setTrack(p, stay = false, page = false) {
    const old = S.track;
    p ??= null;
    if (p === old) return;
    old?.node.classList.remove('selected');
    if (old) ctx.frames?.keep?.(old);
    S.track = p;
    p?.node.classList.add('selected');
    const wasOut = stage.where === 'out';
    if (!stay) stage.where = !page && !S.full && stage.want === 'out' && stage.out && p?.by === 'user' ? 'out' : 'page';
    S.follow?.(old, p); // 视频全屏跟随当前曲目（shell.mjs）
    if (old) {
      seat(old);
      if (!hosted(old)) S.dispose(old);
      else if (!old.visible && (old.state === 'loading' || old.state === 'ready')) S.unload(old);
    }
    if (p) seat(p);
    S.markNow?.(); // 当前文件随之变化：立即派发，总控栏、文件栏与 .selected 同步
    ctx.emit('media', 'track');
    if (wasOut || stage.where === 'out') changed();
  }
  const select = (p, type = 'press', { stay = false, page = false } = {}) =>
    setTrack(selectAfter(S.track, { type, player: p }), stay, page);
  const release = (p) => setTrack(selectAfter(S.track, { type: 'gone', player: p }), true);
  const after = (e) =>
    setTrack(selectAfter(S.track, { auto: S.track?.by === 'auto' || S.track?.by === 'walk', ...e }), true); // 'walk'：W / S 开始的，同自动播放
  ctx.on('lang', () => {
    for (const p of S.all()) if (p.away) labelAway(p);
  });

  // ---- 显示位置
  S.stage = {
    where: () => stage.where,
    get container() {
      return stage.out;
    },
    take(container) {
      if (!container) return;
      stage.out = container;
      stage.where = stage.want = 'out';
      if (S.track) seat(S.track);
      changed();
    },
    back() {
      stage.want = 'page';
      if (stage.where === 'page') return;
      stage.where = 'page';
      if (S.track) seat(S.track);
      changed();
    },
    drop() {
      const was = stage.where === 'out' || !!stage.out;
      stage.where = stage.want = 'page';
      if (S.track) seat(S.track);
      stage.out = null;
      if (was) changed();
    },
    screen: () => (stage.where === 'out' && S.track?.screen?.parentNode === stage.out ? S.track.screen : null),
  };

  // ---- 视窗
  // 书坐标（正文超长时窗口化，DOM 位置加上窗口起点 base，见 reader/view.mjs）。
  const middle = (p) => ctx.view.base + p.node.offsetTop + p.node.offsetHeight / 2;
  // 中线在视窗内：只算正文里、当前书的播放器。
  const inView = (p) => {
    if (!hosted(p) || p.book !== ctx.current) return false;
    const y = middle(p),
      top = ctx.view.top;
    return y >= top && y <= top + main.clientHeight;
  };
  // 视窗中心所在的页（单文件模式下是显示的那一页），没有时为 -1。
  function centerIndex() {
    const book = ctx.current,
      view = ctx.view;
    if (!book?.pages.length) return -1;
    if (view.single) {
      const a = view.anchor();
      return a ? book.pages.findIndex((pg) => pg.name === a.name) : -1;
    }
    const s = view.panes?.[0]?.starts ?? [];
    return s.length === book.pages.length + 1 ? at(s, view.top + main.clientHeight / 2).i : -1;
  }
  // ---- 阅读焦点
  // landed：最近一次落焦 {book, page, i, top, fix}（见文件开头），视窗动过、切书、页序变了即作废。
  let landed = null;
  // 当前的折叠（视窗中线在折叠行上、落焦的页被折叠时阅读焦点取哪一页，core/selection.mjs focusAt）；没有折叠为 null。
  const folds = (book) => (ctx.view.folded ? { runs: ctx.view.folded.runs, n: book.pages.length } : null);
  function focusIndex() {
    const book = ctx.current;
    if (!book?.pages.length) return -1;
    if (landed && landed.book === book && book.pages[landed.i] === landed.page) {
      const view = ctx.view,
        r = focusAt(landed, { top: view.top, fixed: view.correctedTop, now: performance.now() }, -1, folds(book));
      if (r.land) {
        landed = r.land;
        return r.i;
      }
    }
    landed = null;
    return focusAt(null, {}, centerIndex(), folds(book)).i;
  }
  // 落焦：当前书第 i 页（调用前已滚到位）。正要滑过去的先落焦：land(i, to)，to 是滑到位时的滚动位置（书坐标），
  // 滑动期间（至多 LAND_SLIDE 毫秒）焦点就在它上面；到位后再调用 land(i)，被打断则 land(-1) 取消落焦（焦点回到视窗中线所在的页）。
  const LAND_SLIDE = 1500;
  function land(i, to = null) {
    const book = ctx.current,
      page = book?.pages[i];
    if (!page) {
      if (!landed) return;
      landed = null;
    } else if (to == null) landed = { book, page, i, top: ctx.view.top, fix: ctx.view.correctedTop };
    else landed = { book, page, i, top: to, fix: ctx.view.correctedTop, until: performance.now() + LAND_SLIDE };
    markFocus();
  }
  // 阅读焦点所在的页 {book, page, i, kind, player}（媒体页带上它的播放器）；没有为 null。
  function focusFile() {
    const book = ctx.current,
      i = focusIndex();
    if (i < 0) return null;
    const page = book.pages[i],
      kind = pageKind(page),
      player = kind === 'video' || kind === 'audio' ? S.find(book, page) : null;
    return { book, page, i, kind, player };
  }
  // 显示：焦点所在的媒体页节点带 .mv-focus；焦点变了派发 'focus'，当前文件随之更新。每帧至多一次（focusSoon）。
  let marked = null,
    seen = { book: null, i: -1 },
    focusFrame = 0;
  function markFocus() {
    if (focusFrame) cancelAnimationFrame(focusFrame);
    focusFrame = 0;
    const book = ctx.current,
      i = focusIndex(),
      page = i >= 0 ? book.pages[i] : null,
      kind = page && pageKind(page),
      node = ((kind === 'video' || kind === 'audio') && ctx.view.panes?.[0]?.slots?.get(i)) || null;
    if (node !== marked) {
      marked?.classList.remove('mv-focus');
      marked = node;
      node?.classList.add('mv-focus');
    }
    if (seen.book === (book ?? null) && seen.i === i) return;
    seen = { book: book ?? null, i };
    S.mark?.();
    ctx.emit('media', 'focus');
  }
  const focusSoon = () => {
    if (!focusFrame) focusFrame = requestAnimationFrame(markFocus);
  };
  main.addEventListener('scroll', focusSoon, { passive: true });
  ctx.on('select', focusSoon);
  // 当前文件（core/selection.mjs fileTarget）：有当前曲目时是它（任何书里、播放或暂停），否则阅读焦点所在的页。
  function target() {
    const tr = S.track,
      own = tr && { book: tr.book, page: tr.page, i: tr.book.pages.indexOf(tr.page), kind: tr.kind, player: tr };
    return fileTarget(own, own || !ctx.current ? null : focusFile());
  }
  const usable = (p) => (p && p.state !== 'failed' ? p : null);
  const current = () => usable(target()?.player);
  // 书签作用的媒体播放器：当前曲目在本书且中线在视窗内时是它，否则阅读焦点所在的页的（图片、播不了的为 null）。
  function here() {
    const tr = S.track,
      own = !!tr && tr.book === ctx.current && inView(tr);
    return usable(markTarget(tr, { inBook: own, inView: own }, own || !ctx.current ? null : focusFile()?.player));
  }
  // 能播放的视频、音频（没有记为播不了）。
  const playable = (page) => ['video', 'audio'].includes(pageKind(page)) && !page.bad && !S.failedPages.has(page);
  // ---- 全屏的当前曲目不在正文里：页节点临时挂到阅读区里（铺满窗口），取下时媒体元素先回停放处（同一任务内，不中断）。
  function lift(p) {
    if (!p || hosted(p) || p.lifted) return;
    p.lifted = true;
    main.append(p.node);
    seat(p);
  }
  function unlift(p) {
    if (!p?.lifted) return;
    p.lifted = false;
    seat(p);
    p.node.remove();
  }
  // 页节点对应的播放器：正文里的，或临时挂在阅读区里的当前曲目。
  const playerOf = (node) => (node && (players.get(node) ?? (S.track?.node === node ? S.track : null))) || null;
  // 阅读焦点是能播放的视频、音频时为它的播放器，否则为 null。
  const pick = () => {
    const f = ctx.current ? focusFile() : null;
    return f?.player && f.player.state !== 'failed' && playable(f.page) ? f.player : null;
  };
  Object.assign(S, {
    hosted,
    host,
    lift,
    unlift,
    playerOf,
    letGo,
    unpark,
    seat,
    select,
    release,
    after,
    stop: () => setTrack(null, true), // 结束后台播放：外部容器的登记与显示位置不变
    inView,
    centerIndex,
    focusFile,
    land,
    focusSoon,
    playable,
    target,
    current,
    here,
    pick,
  });
}
