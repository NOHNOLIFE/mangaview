import { pageMarks, sig } from './list.mjs';
// 页上的书签标记：缩略图的角标（缩略图栏、全屏缩略图共用），以及缩略图栏上按页内位置画的细标记与前置标记（标记范围）。每页的标记汇总见 list.mjs 的 pageMarks。
export function install(ctx, S) {
  const { view, make, icon } = ctx;
  // 角标：一个书签图标，书签多于一个时带数量。绝对定位叠在缩略图一角，不改变排布。
  function badge(m) {
    const el = make('span', 'mk'),
      i = icon('bookmark');
    el.setAttribute('aria-hidden', 'true');
    el.append(i);
    if (m.n > 1) el.append(make('b', '', String(m.n)));
    return el;
  }

  // 缩略图栏：在正文的等比缩小长条上，为有书签的页叠一层标记（角标 + 按页内位置画的细标记：一道横线）。
  // 标记层在长条之外（切书时长条被清空也不受影响），只随排版（ctx.on('layout')）重新定位；书签变化时只重建内容变了的那几页。
  const nav = document.getElementById('preview'),
    layer = make('div', 'pv-marks'),
    bar = new Map();
  layer.setAttribute('aria-hidden', 'true');
  nav.append(layer);
  function drawBar(reset = false) {
    if (reset) {
      bar.clear();
      layer.replaceChildren();
    }
    const book = ctx.current,
      s = view.panes[1].starts,
      ok = book && s.length === book.pages.length + 1,
      marks = ok ? pageMarks(book) : new Map(),
      seen = new Set();
    for (const [i, m] of marks) {
      const name = book.pages[i].name,
        k = sig(m);
      let r = bar.get(name);
      seen.add(name);
      if (!r) {
        r = { el: make('div', 'pv-mk'), sig: null };
        r.el.dataset.name = name;
        bar.set(name, r);
        layer.append(r.el);
      }
      if (r.sig !== k) {
        r.sig = k;
        r.el.replaceChildren(
          badge(m),
          ...m.ticks.map((t) => {
            const d = make('i', 'tick mark');
            d.style.top = t.f * 100 + '%';
            return d;
          }),
        );
      }
      r.el.style.top = s[i] + 'px';
      r.el.style.height = s[i + 1] - s[i] + 'px';
    }
    for (const [name, r] of bar)
      if (!seen.has(name)) {
        r.el.remove();
        bar.delete(name);
      }
    drawFront(book, s, ok);
  }
  // 前置标记（标记范围，ctx.range.front()）：在它所在的页内的落点（图片按页内位置，媒体在页的上沿）画一道 --virt 的横线。
  const mark = make('div', 'pv-front');
  mark.setAttribute('aria-hidden', 'true');
  function drawFront(book, s, ok) {
    const f = ctx.range?.front(),
      i = ok && f && f.book === book ? book.pages.indexOf(f.page) : -1;
    if (i < 0) return mark.remove();
    mark.style.top = s[i] + (f.f ?? 0) * (s[i + 1] - s[i]) + 'px';
    if (!mark.isConnected) layer.append(mark);
  }
  ctx.on('range', () => drawBar());
  ctx.on('layout', () => drawBar());
  ctx.on('marks', (book) => {
    if (book === ctx.current) drawBar();
  });
  ctx.on('select', () => drawBar(true));
  S.badge = badge;
}
