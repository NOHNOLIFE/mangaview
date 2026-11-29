import { clock } from '../core/model.mjs';
import { union } from '../core/sections.mjs';
import { EMPTY, whole, ofRanges, length, at, toAxis, seps, files, sig as sigOf } from '../core/timeline.mjs';
import { list, isMedia } from '../marks/list.mjs';
// 播放器上的书签：进度条上的书签标记与区段、「添加书签」「添加区段书签」按钮（音频卡片与文件栏）。由 marks/bookmarks.mjs 安装（S 为书签模块的共享对象）。
// 进度条标记只依赖进度条元素本身（drawBar / wireBar：给一个进度条和它的书、页、时长、定位函数（以及可选的时间轴，core/timeline.mjs）就能画、能交互），
// 不依赖它所在的面板；标记的提示建在进度条所在的文档里。
const GAP = 3, // 合并进度条上不同文件之间的缝（像素）
  GAP_MIN = 0.012; // 缝两侧的段至少占轴长的这个比例
const NEAR = 9; // 指针离标记这么多像素以内算指向它（挤在一起时取最近的）
export function install(ctx, S) {
  const { t, make } = ctx;
  // ---- 进度条上的书签：按时间位置画出时间轴上各文件的全部书签。普通书签是轨道上的圆点；起点与区段书签是一对方括号，各在自己的时间点上（不连线、不分层）。
  // 指针指向某个标记（标记挤在一起时取最近的）：只高亮它这一对（区段的两个方括号，两者之间的一段在轨道上以区段配色显示），
  // 提示两端的时间与名称；点击跳到该标记的时间。键盘聚焦标记同样。
  // 进度条按时间轴画（core/timeline.mjs）：tl 省略时是这个文件自己的——开着影音折叠模式（ctx.transport.sectionsMedia）且它有区段时为区段并集
  // （与 shell.mjs makeBar 同一映射），否则整个文件；宿主可传入别的时间轴（合并进度条，trackbar.mjs），这时画出轴上所有文件的标记。
  // 落在 span 之外的标记不画；同一文件相邻的 span 之间画分隔（.mv-sep，样式在 trackbar.css），不同文件之间不画线、轨道留一道小缝（虚线的样子）。
  // 整个文件的轴上，区段的并集以外变暗（.mv-dim，开着影音折叠模式时才显示，见 media.css）。
  // seek(t, {book, page})：点击标记时定位（第二个参数是标记所在的文件）。
  function drawBar(bar, book, page, d, seek, tl = null) {
    let layer = bar.querySelector(':scope>.mv-marks');
    if (!layer) bar.append((layer = make('div', 'mv-marks')));
    wireBar(bar, layer);
    layer._seek = seek;
    const sorted = new Map(), // 书 → 整理好的书签列表（一次重画里每本书只整理一次）
      itemsOf = (bk, pg) => {
        if (!bk?.bookmarks?.length) return [];
        if (!sorted.has(bk)) sorted.set(bk, list(bk));
        return sorted.get(bk).filter((x) => x.i >= 0 && isMedia(x.bm) && x.bm.name === pg.name);
      };
    const own = !tl,
      mine = d && page ? itemsOf(book, page) : [],
      secs = mine.filter((x) => x.live),
      all = union(secs.map((x) => ({ a: x.bm.t, b: x.bm.end.t })));
    const folded = own && !!ctx.transport?.sectionsMedia && all.length > 0; // 自己的轴只含区段书签范围
    if (own) tl = folded ? ofRanges(book, page, all) : d && page ? whole(book, page, d) : EMPTY;
    const L = length(tl),
      groups = own
        ? page && L
          ? [{ book, page, items: mine }]
          : []
        : files(tl).map((f) => ({ ...f, items: itemsOf(f.book, f.page) }));
    const sig =
      sigOf(tl) +
      '|' +
      groups
        .map((g) =>
          g.items.map((x) => [x.bm.id, x.bm.t, x.live ? x.bm.end.t : '', S.name(g.book, x.bm)].join(',')).join(';'),
        )
        .join('/');
    if (layer._sig === sig) return;
    layer._sig = sig;
    hot(layer, null);
    const pct = (u) => Math.min(100, Math.max(0, (u / L) * 100)) + '%',
      out = [],
      marks = [];
    // 分隔：同一文件的 span 之间画一道细线（.mv-sep）；不同文件之间不画线，轨道在交界处留一道 GAP 像素的缝（遮罩），整条轨道像一段段的虚线。
    // 两侧的段都不短于轴长的 GAP_MIN 才留缝：大量很短的文件挤在一起时不留，轨道不至于被缝占满。
    const cuts = seps(tl),
      edges = [0, ...cuts.map((s) => s.u), L],
      gaps = [];
    cuts.forEach((s, k) => {
      if (!s.file) {
        const sep = make('i', 'mv-sep');
        sep.style.left = pct(s.u);
        out.push(sep);
      } else if (s.u - edges[k] >= L * GAP_MIN && edges[k + 2] - s.u >= L * GAP_MIN) gaps.push((s.u / L) * 100);
    });
    const track = bar.querySelector('.mv-track');
    if (track) {
      const h = GAP / 2 + 'px',
        mask = gaps.length
          ? 'linear-gradient(to right,#000 0,' +
            gaps
              .map(
                (p) =>
                  `#000 calc(${p}% - ${h}),transparent calc(${p}% - ${h}),transparent calc(${p}% + ${h}),#000 calc(${p}% + ${h})`,
              )
              .join(',') +
            ',#000 100%)'
          : '';
      track.style.maskImage = mask;
      track.style.webkitMaskImage = mask;
      if (gaps.length)
        track.dataset.gaps = gaps.length; // 缝的数量（测试用）
      else delete track.dataset.gaps;
    }
    // 变暗：整个文件的轴上，所有区段的并集以外的部分（没有区段时不画）。
    if (own && !folded && L) {
      let from = 0;
      for (const s of all) {
        if (s.a > from) out.push(dim(from, s.a));
        from = s.b;
      }
      if (secs.length && from < d) out.push(dim(from, d));
    }
    function dim(a, b) {
      const el = make('i', 'mv-dim');
      el.style.left = pct(a);
      el.style.width = ((b - a) / L) * 100 + '%';
      return el;
    }
    for (const g of groups) {
      const pos = (s) => at(tl, g.book, g.page, s),
        name = (x) => (S.name(g.book, x.bm) ? ' · ' + S.name(g.book, x.bm) : ''),
        file = { book: g.book, page: g.page };
      for (const x of g.items) {
        if (!x.live) {
          const u = pos(x.bm.t);
          if (u != null) out.push(marker(u, x.bm.t, 'mark', clock(x.bm.t) + name(x), file));
          continue;
        }
        const ua = pos(x.bm.t),
          ub = pos(x.bm.end.t);
        if (ua == null && ub == null) continue;
        const tip = t('secStart') + ' ' + clock(x.bm.t) + ' – ' + clock(x.bm.end.t) + name(x),
          a = ua ?? toAxis(tl, g.book, g.page, x.bm.t),
          b = ub ?? toAxis(tl, g.book, g.page, x.bm.end.t),
          span = make('i', 'mv-span');
        span.dataset.sec = x.bm.id;
        span.style.left = pct(a);
        span.style.width = (Math.max(0, b - a) / L) * 100 + '%';
        out.push(span);
        if (ua != null) out.push(marker(ua, x.bm.t, 'start', tip, file, x.bm.id));
        if (ub != null)
          out.push(
            marker(
              ub,
              x.bm.end.t,
              'end',
              t('secEnd') + ' ' + clock(x.bm.end.t) + ' · ' + t('secStart') + ' ' + clock(x.bm.t) + name(x),
              file,
              x.bm.id,
            ),
          );
      }
    }
    function marker(u, s, kind, tip, file, sec) {
      const b = make('button', 'mv-mk ' + kind);
      b.type = 'button';
      b.setAttribute('aria-label', tip);
      b.style.left = pct(u);
      b.dataset.t = s;
      b.dataset.tip = tip;
      b._file = file;
      if (sec) b.dataset.sec = sec;
      marks.push(b);
      return b;
    }
    layer.replaceChildren(...out);
    layer._marks = marks;
  }
  // 提示：一个浮在最上层（popover）的小条，跟着指向 / 聚焦的标记，不受面板裁切（视频全屏时也在最上层）；
  // 建在进度条所在的文档里（画中画窗口里的显示在那个窗口里），每个文档一个。
  const tips = new WeakMap();
  function tip(b, doc = document) {
    let tipEl = tips.get(doc);
    if (!tipEl?.isConnected) {
      tipEl = doc.createElement('div');
      tipEl.className = 'mv-tip';
      tipEl.popover = 'manual';
      tipEl.setAttribute('aria-hidden', 'true');
      doc.body.append(tipEl);
      tips.set(doc, tipEl);
    }
    if (!b) {
      if (tipEl.matches(':popover-open')) tipEl.hidePopover();
      return;
    }
    tipEl.textContent = b.dataset.tip;
    if (!tipEl.matches(':popover-open')) tipEl.showPopover();
    const r = b.getBoundingClientRect(),
      w = tipEl.offsetWidth,
      h = tipEl.offsetHeight;
    tipEl.style.left =
      Math.round(Math.min(doc.defaultView.innerWidth - w - 4, Math.max(4, r.left + r.width / 2 - w / 2))) + 'px';
    tipEl.style.top = Math.round(r.top - h - 6 < 4 ? r.bottom + 6 : r.top - h - 6) + 'px';
  }
  // 指向 / 聚焦的标记（null 为没有）：区段的一对（两个方括号和两者之间的一段）一起高亮，普通书签只高亮它自己。
  function hot(layer, b) {
    if (layer._hot === b) return;
    layer._hot = b;
    const id = b?.dataset.sec ?? null;
    for (const el of layer.children)
      el.classList.toggle('hot', !!b && (el === b || (id != null && el.dataset.sec === id)));
    tip(b, layer.ownerDocument);
  }
  // 离指针最近的标记：圆点按到它的距离，方括号按到它那一竖的距离；NEAR 像素以外为 null。
  function nearest(layer, e) {
    let best = null,
      gap = NEAR;
    const box = layer.getBoundingClientRect();
    for (const b of layer._marks ?? []) {
      const r = b.getBoundingClientRect(),
        cx = box.left + (parseFloat(b.style.left) / 100) * box.width, // 标记所在的时间点（方括号那一竖、圆点的中心）
        dy = e.clientY < r.top ? r.top - e.clientY : e.clientY > r.bottom ? e.clientY - r.bottom : 0,
        g = Math.hypot(e.clientX - cx, dy);
      if (g < gap) {
        gap = g;
        best = b;
      }
    }
    return best;
  }
  // 交互接在进度条上（标记本身不接收指针）：指向标记时按下不触发进度条的拖动定位，点击跳到该标记的时间；键盘聚焦标记时同样高亮和提示。
  function wireBar(bar, layer) {
    if (layer._wired) return;
    layer._wired = true;
    let down = null;
    bar.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch' && !e.buttons) hot(layer, nearest(layer, e));
    });
    bar.addEventListener('pointerleave', () => {
      const f = layer.ownerDocument.activeElement;
      hot(layer, layer.contains(f) ? f : null);
    });
    bar.addEventListener(
      'pointerdown',
      (e) => {
        down = e.button === 0 ? nearest(layer, e) : null;
        if (!down) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        hot(layer, down);
      },
      true,
    );
    bar.addEventListener(
      'click',
      (e) => {
        const b = e.target.closest('.mv-mk') ?? down;
        down = null;
        if (!b || !layer.contains(b)) return;
        e.stopPropagation();
        layer._seek?.(+b.dataset.t, b._file);
      },
      true,
    );
    layer.addEventListener('focusin', (e) => hot(layer, e.target.closest('.mv-mk')));
    layer.addEventListener('focusout', (e) => {
      if (!layer.contains(e.relatedTarget)) hot(layer, null);
    });
  }
  // 播放器（media.mjs 的 ctx.player）的进度条：音频卡片上的（视频画面内没有）；文件栏、画中画的进度条（trackbar.mjs）经
  // ctx.player.drawMarks(进度条, 播放器, 时间轴?, seek?) 画（时间轴省略为它自己的；seek(t, {book, page}) 省略为在这个播放器里定位，
  // 别的文件上的标记不响应），没有播放器时清空。
  const drawFor = (bar, p, tl = null, seek = null) =>
    p
      ? drawBar(
          bar,
          p.book,
          p.page,
          ctx.player.api.duration(p),
          seek ?? ((s, f) => (!f || f.page === p.page) && ctx.player.api.seek(p, s)),
          tl,
        )
      : drawBar(bar, null, null, 0, null);
  const drawPlayer = (p) => p.bar && drawFor(p.bar, p);
  // media.mjs 在 bookmarks.mjs 之后安装：等安装完再登记到播放器。
  queueMicrotask(() => {
    if (!ctx.player) return;
    ctx.player.drawMarks = drawFor;
    ctx.player.decorate(drawPlayer);
    ctx.player.add({
      id: 'bookmark',
      icon: 'bookmark-plus',
      label: 'bmAdd',
      order: 20,
      click: (p) => ctx.safe(S.add)(p),
    });
    ctx.player.add({
      id: 'section',
      icon: 'bm-section',
      label: 'secAdd',
      order: 21,
      click: (p) => ctx.safe(S.addSection)(p),
    });
  });
  Object.assign(S, { drawPlayer, drawBar });
}
