// 播放器上的书签：进度条上的书签标记与前置标记（标记范围，.mv-front）、「添加书签」「标记范围」按钮（音频卡片与文件栏）。由 marks/bookmarks.mjs 安装（S 为书签模块的共享对象）。
// 进度条标记只依赖进度条元素本身（drawBar / wireBar：给一个进度条和它的书、页、时长、定位函数（以及可选的时间轴，core/timeline.mjs）就能画、能交互），
// 不依赖它所在的面板；标记的提示建在进度条所在的文档里。
import { clock } from '../core/model.mjs';
import { EMPTY, ownLine, length, files, at as axisAt, sig as sigOf } from '../core/timeline.mjs';
import { layoutBar } from '../core/barmarks.mjs';
import { list, isMedia } from '../marks/list.mjs';
import { lit, rangePop } from '../marks/rangepop.mjs';
const GAP = 3; // 合并进度条上不同文件之间的缝（像素）
const NEAR = 9; // 指针离标记这么多像素以内算指向它（挤在一起时取最近的）
export function install(ctx, S) {
  const { make } = ctx;
  // ---- 进度条上的书签：按时间位置画出时间轴上各文件的全部书签，每个是轨道上的圆点。
  // 指针指向某个标记（标记挤在一起时取最近的）：高亮它并提示时间与名称；点击跳到该标记的时间。键盘聚焦标记同样。
  // 进度条按时间轴画（core/timeline.mjs）：tl 省略时是这个文件自己的（带时间范围的页只有范围那一段），宿主可传入别的时间轴
  // （合并进度条，trackbar.mjs），这时画出轴上所有文件的标记。
  // 落在 span 之外的标记不画；同一文件相邻的 span 之间画分隔（.mv-sep，样式在 trackbar.css），不同文件之间不画线、轨道留一道小缝（虚线的样子）。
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
        return sorted.get(bk).filter((x) => x.i >= 0 && isMedia(x.bm) && x.bm.page === pg.name);
      };
    const own = !tl,
      mine = d && page ? itemsOf(book, page) : [];
    if (own) tl = page ? ownLine(book, page, d, []) : EMPTY;
    const L = length(tl),
      groups = own
        ? page && L
          ? [{ book, page, items: mine }]
          : []
        : files(tl).map((f) => ({ ...f, items: itemsOf(f.book, f.page) }));
    const front = ctx.range?.front(),
      fronts = front?.t == null ? [] : groups.filter((g) => g.book === front.book && g.page === front.page);
    const sig =
      sigOf(tl) +
      '|' +
      groups.map((g) => g.items.map((x) => [x.bm.id, x.bm.t, S.name(g.book, x.bm)].join(',')).join(';')).join('/') +
      '|' +
      (fronts.length ? front.t : '');
    if (layer._sig === sig) return;
    layer._sig = sig;
    hot(layer, null);
    const built = layoutBar(
      tl,
      groups.map((g) => ({ book: g.book, page: g.page, items: g.items.map((x) => ({ t: x.bm.t, id: x.bm.id })) })),
    );
    const out = [],
      marks = [];
    const at = (left) => left + '%';
    for (const n of built.nodes) {
      if (n.type === 'mark') {
        const g = groups[n.g],
          x = g.items[n.k],
          nm = S.name(g.book, x.bm),
          name = nm ? ' · ' + nm : '',
          tip = clock(x.bm.t) + name,
          b = make('button', 'mv-mk mark');
        b.setAttribute('aria-label', tip);
        b.style.left = at(n.left);
        b.dataset.t = n.t;
        b.dataset.tip = tip;
        b._file = { book: g.book, page: g.page };
        b._pct = n.left; // 指针最近的判断用（不读布局）
        marks.push(b);
        out.push(b);
        continue;
      }
      const el = make('i', 'mv-sep');
      el.style.left = at(n.left);
      out.push(el);
    }
    // 前置标记（标记范围）：落在这条轴上它所在文件的 span 里时画一个方括号的前半（--virt），不接收指针。
    for (const g of fronts) {
      const u = axisAt(tl, g.book, g.page, front.t);
      if (u == null || !L) continue;
      const el = make('i', 'mv-front');
      el.style.left = at((u / L) * 100);
      out.push(el);
    }
    const track = bar.querySelector('.mv-track');
    if (track) {
      const h = GAP / 2 + 'px',
        mask = built.gaps.length
          ? 'linear-gradient(to right,#000 0,' +
            built.gaps
              .map(
                (p) =>
                  `#000 calc(${p}% - ${h}),transparent calc(${p}% - ${h}),transparent calc(${p}% + ${h}),#000 calc(${p}% + ${h})`,
              )
              .join(',') +
            ',#000 100%)'
          : '';
      track.style.maskImage = mask;
      track.style.webkitMaskImage = mask;
      if (built.gaps.length)
        track.dataset.gaps = built.gaps.length; // 缝的数量（测试用）
      else delete track.dataset.gaps;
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
  // 指向 / 聚焦的标记（null 为没有）：只高亮它自己。
  function hot(layer, b) {
    if (layer._hot === b) return;
    layer._hot = b;
    for (const el of layer.children) el.classList.toggle('hot', !!b && el === b);
    tip(b, layer.ownerDocument);
  }
  // 离指针最近的标记：按到它的距离；NEAR 像素以外为 null。
  function nearest(layer, e) {
    let best = null,
      gap = NEAR;
    const box = layer.getBoundingClientRect();
    let r = null; // 标记的纵向范围只读一次（所有标记大小一样），不逐标记读布局
    for (const b of layer._marks ?? []) {
      r ??= b.getBoundingClientRect();
      const cx = box.left + (b._pct / 100) * box.width, // 标记所在的时间点（圆点的中心）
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
  // 登记到播放器：media.mjs 在 bookmarks.mjs 之后安装，建好 ctx.player 后调用 ctx.marks.attachPlayer。
  function attachPlayer(player) {
    player.drawMarks = drawFor;
    player.decorate(drawPlayer);
    player.add({
      id: 'bookmark',
      icon: 'bookmark',
      label: 'bmAdd',
      order: 20,
      click: (p) => ctx.safe(S.add)(p),
    });
    player.add({
      id: 'section', // 内部 id 沿用（别组的文件按它找按钮）
      icon: 'bm-section',
      label: 'rangeMark',
      order: 21,
      click: (p) => ctx.safe(S.markRange)(p),
      // 有前置标记时图标左半边亮起，悬停 / 聚焦弹出「跳到前置标记」「取消标记」（marks/rangepop.mjs）。
      state: (p, api, b) => {
        if (!b._range) {
          b._range = true;
          rangePop(ctx, b);
        }
        lit(ctx, b);
        return {};
      },
    });
  }
  Object.assign(S, { drawPlayer, drawBar, attachPlayer });
}
