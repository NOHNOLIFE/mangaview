// 文件详情框（可复用）：视频、音频在列表里悬停或键盘聚焦时立即弹出，取代 title 提示。用于缩略图栏、全屏缩略图、书签面板、书架书签、
// 全屏书签、选择起点（以及播放列表）。
// 内容：文件名（不带路径，类型图标在首行开头，最多两行，放不下时省略中间、保留结尾：view.mjs 的 midLines / fitLines）、
// 一条进度条，滑块在上次播放的位置（正在播放时为强调色、实时更新），条上画出该文件的全部书签与区段（进度条是 ctx.player.seekBar / paintBar，
// 标记是 ctx.marks.drawBar，与播放器同一画法，开着影音折叠模式时同样只显示区段书签范围）；不读文件，时长未知时不画进度条。宽度固定（filecard.css），不随名称长短变化。
// 书签上弹出的（mark）：同一文件的各书签内容相同，只是进度条上方另有一个朝下的三角（.fc-pin）指着这个书签的时间（区段书签那一端则指在它的时间上），
// 它这一对标记高亮，并在最下一行显示它的时间和名称。
// 不可交互（inert、不接收指针）、不挡住所指的格子（优先放在右侧，其次左侧、下方、上方），夹在窗口内；popover（top layer），在 <dialog> 之上；
// 指针移开、焦点离开、按下指针即消失；所指的元素随滚动移动时跟着走，被移除或滚出窗口时消失。
// 所在的面板还在淡入时不弹（attach 的 ready），淡入结束时指针 / 焦点仍在某项上再弹。
//
// 接口（ctx.fileCard）：
// - attach(box, resolve, {ready?})：在容器 box 上事件委托（适用于虚拟列表，容器只接一次）：指针移到、焦点进入 box 里的元素时调用 resolve(目标元素)，
//   返回 {el, book, page, mark?} 即为 el 弹出（page 不是视频、音频时不弹；mark 为书签 {id, end}，end 为区段书签那一端），返回 null 则收起；
//   指针离开 box、焦点移出 box 时收起。
//   ready()：所在的面板是否已完全显示（浮出的面板淡入完成；固定停靠的始终为真，可用 ctx.settled(面板)）。为假时不弹（已弹出的收起），
//   记着指针 / 焦点所在的元素；面板或其祖先的动画、过渡结束时自动复查，就绪时指针仍在 box 上（或焦点仍在 box 里）即补弹。
//   返回 {recheck()}：面板用别的方式进入就绪状态（没有动画）时调用它补弹。
// - show(el, {book, page, mark?})：为 el 弹出（列表自己管理选中项时用，如全屏界面里键盘移动的选中）；内容相同时不重画。
// - hide()：收起。
// - current()：当前所指的元素，没有为 null。
// - within(窗口, {thumb?})：另一个窗口（画中画）里的详情框，接口同上（popover 建在那个文档里，按那个窗口的大小摆放）；窗口小到放不下时不弹出，
//   退回元素上的 title 提示（完整路径）。thumb 为真时（只有画中画的播放列表用）详情框顶部另有一张缩略图：视频是缩略图栏的同一张画面
//   （ctx.frames：播放位置的画面 > 最早的书签 > 片长约 10% 处；已有的直接用，没有时按「指向的」一档立即生成（插队，正在播放也生成），
//   生成中显示类型图标占位，完成后就地换上；指向别的项或收起时没开始的请求作废），音频是它的图（art.mjs）。
//   小图变了（'thumbs' 事件，含别的窗口）时正显示的详情框就地换上新的。其他详情框不带图。
import { shownName, pageKind, clock } from '../core/model.mjs';
import { midLines, fitLines } from '../reader/view.mjs';
import { audioArt } from './art.mjs';
import { union } from '../core/sections.mjs';
import { whole, ofRanges, length, toAxis } from '../core/timeline.mjs';

const GAP = 8,
  EDGE = 4,
  TICK = 250; // 正在播放时刷新进度的间隔（毫秒）
const isMedia = (page) => !!page && pageKind(page) !== 'image';

export function install(ctx) {
  const { t, make, icon } = ctx;
  const live = new Set(); // 各窗口的详情框（主窗口一份，画中画窗口各一份）
  // 一个窗口里的详情框。fallback：窗口小到放不下（会盖住所指的元素或超出窗口）时不弹出，改在元素上设 title（画中画窗口用）。
  // thumb：顶部带缩略图（画中画的播放列表）。
  function instance(win, fallback = false, thumb = false) {
    const doc = win.document;
    let card = null,
      pic = null,
      head = null,
      parts = null,
      pin = null,
      note = null,
      cur = null, // {el, book, page, mark, box}
      wanted = null, // 正在请求生成画面的 AbortController（带图的详情框）
      timer = 0,
      frame = 0;
    // 第一次弹出时才建（进度条要等播放器模块装好）。
    function build() {
      card = make('div', 'fc');
      card.popover = 'manual';
      card.inert = true;
      card.setAttribute('aria-hidden', 'true');
      head = make('div', 'fc-name');
      parts = ctx.player?.seekBar(() => null) ?? null;
      note = make('div', 'fc-mark');
      if (thumb) card.append((pic = make('div', 'fc-thumb')));
      card.append(head);
      if (parts) {
        parts.bar.tabIndex = -1;
        pin = make('i', 'fc-pin');
        parts.bar.append(pin);
        card.append(parts.bar);
      }
      card.append(note);
      doc.body.append(card);
    }
    const same = (a, b) =>
      a.el === b.el &&
      a.book === b.book &&
      a.page === b.page &&
      (a.mark?.id ?? null) === (b.mark?.id ?? null) &&
      !!a.mark?.end === !!b.mark?.end;
    function show(el, info, box = null) {
      if (!el?.isConnected || !info?.book || !isMedia(info.page)) return hide();
      const next = { el, book: info.book, page: info.page, mark: info.mark ?? null, box };
      if (cur && same(cur, next) && card?.matches(':popover-open')) {
        cur.box = box;
        return;
      }
      if (!card) build();
      cur = next;
      render(true);
      // 重新放进 top layer：之后才打开的对话框（全屏界面、选择起点）也盖不住它。
      if (card.matches(':popover-open')) card.hidePopover();
      card.showPopover();
      fit();
      if (!place() && fallback) {
        hide();
        // 放不下：退回 title 提示（完整路径）。
        if (!el.title) {
          el.title = shownName(info.page);
          el.fcTip = true;
        }
        return;
      }
      if (el.fcTip) {
        el.removeAttribute('title');
        el.fcTip = false;
      }
      clearInterval(timer);
      timer = setInterval(tick, TICK);
    }
    // 文件名按详情框的宽度截成至多两行（要在详情框显示之后测量）。
    function fit() {
      const n = head?.firstElementChild;
      if (n) fitLines(n);
    }
    function hide() {
      cur = null;
      wanted?.abort();
      wanted = null;
      clearInterval(timer);
      timer = 0;
      if (card?.matches(':popover-open')) card.hidePopover();
    }
    // 正在播放时刷新进度；所指的元素没了就收起。
    function tick() {
      if (!cur) return;
      if (!cur.el.isConnected) return hide();
      render(false);
    }
    function render(full) {
      const { book, page, mark } = cur,
        kind = pageKind(page),
        pos = ctx.player?.position?.(book, page) ?? { t: 0, d: page.d ?? null, playing: false },
        d = Number.isFinite(pos.d) && pos.d > 0 ? pos.d : null,
        now = Math.max(0, pos.t || 0);
      if (full && pic) picture(book, page, kind);
      if (full) {
        const name = shownName(page);
        head.replaceChildren(
          midLines(name.slice(name.lastIndexOf('/') + 1), { lead: icon(kind === 'audio' ? 'music' : 'film') }),
        );
        if (card.matches(':popover-open')) fit();
      }
      card.classList.toggle('playing', !!pos.playing);
      if (parts) {
        parts.bar.hidden = !d;
        if (d) {
          ctx.player.paintBar(parts, { el: { duration: d }, book, page }, Math.min(d, now));
          if (full || !parts.bar.querySelector('.mv-marks')?._sig) ctx.marks?.drawBar(parts.bar, book, page, d, null);
        }
      }
      // 书签：指针指在它（或区段书签那一端）的时间上，它这一对标记高亮，最下一行是它的时间和名称。
      const bm = mark ? book.bookmarks?.find((b) => b.id === mark.id) : null,
        m = bm ? (mark.end ? bm.end : bm) : null,
        at = Number.isFinite(m?.t) ? m.t : null;
      if (pin) {
        pin.hidden = at == null || !d;
        if (at != null && d) {
          // 只显示区段书签范围的进度条（影音折叠模式，core/timeline.mjs 的区段并集）：指针按同一映射。
          const rs = ctx.transport?.sectionsMedia ? union(ctx.marks?.ranges?.(book, page) ?? []) : [],
            tl = rs.length ? ofRanges(book, page, rs) : whole(book, page, d),
            L = length(tl);
          pin.style.left = Math.min(100, Math.max(0, L ? ((toAxis(tl, book, page, at) ?? 0) / L) * 100 : 0)) + '%';
        }
        const layer = parts.bar.querySelector('.mv-marks');
        for (const el of layer?.children ?? [])
          el.classList.toggle(
            'hot',
            !!bm && (el.dataset.sec === bm.id || (el.classList.contains('mark') && +el.dataset.t === bm.t)),
          );
      }
      note.hidden = at == null;
      if (full && at != null) {
        const name = ctx.marks?.name(book, bm) ?? '';
        note.replaceChildren(
          icon(mark.end ? 'bm-end' : 'bookmark'),
          make('span', '', (mark.end ? t('secEnd') : t('bmWord')) + ' ' + clock(at) + (name ? ' · ' + name : '')),
        );
      }
    }
    // 缩略图：视频用缩略图栏的同一张画面（没有时先显示类型图标，按「指向的」一档立即生成），音频用它的图。
    // 同一个文件重画（小图变了、语言、书签）时原来的画面留到新的到来。
    function picture(book, page, kind) {
      wanted?.abort();
      wanted = null;
      const same = pic._page === page;
      pic._page = page;
      if (kind === 'audio') return pic.replaceChildren(audioArt(ctx, make('span', 'fc-art'), book, page));
      if (!same || !pic.querySelector('.fc-frame')) pic.replaceChildren(icon('film'));
      const ctl = (wanted = new AbortController());
      const put = (th) => {
        if (!th?.url || cur?.page !== page || ctl.signal.aborted) return th;
        const img = make('img', 'fc-frame');
        img.alt = '';
        img.src = th.url;
        pic.replaceChildren(img);
        return th;
      };
      Promise.resolve(ctx.frames?.cached?.(book, page))
        .then(put)
        .then((th) => {
          if (th || !ctx.frames?.want || ctl.signal.aborted) return;
          return ctx.frames.want(book, page, ctl.signal).then(put);
        })
        .catch(() => {})
        .finally(() => {
          if (wanted === ctl) wanted = null;
        });
    }
    // 放在格子旁边，不挡住它：右侧放得下放右侧，否则左侧，再否则下方、上方；夹在窗口内。返回是否放得下（不挡住它、不超出窗口）。
    function place() {
      if (!cur) return false;
      const r = cur.el.getBoundingClientRect(),
        W = win.innerWidth,
        H = win.innerHeight;
      if (!cur.el.isConnected || !r.width || r.bottom < 0 || r.top > H || r.right < 0 || r.left > W) {
        hide();
        return true;
      }
      const w = card.offsetWidth,
        h = card.offsetHeight,
        midY = r.top + r.height / 2 - h / 2,
        midX = r.left + r.width / 2 - w / 2;
      let x,
        y,
        fits = w + 2 * EDGE <= W && h + 2 * EDGE <= H;
      if (r.right + GAP + w <= W - EDGE) [x, y] = [r.right + GAP, midY];
      else if (r.left - GAP - w >= EDGE) [x, y] = [r.left - GAP - w, midY];
      else if (r.bottom + GAP + h <= H - EDGE) [x, y] = [midX, r.bottom + GAP];
      else {
        [x, y] = [midX, r.top - GAP - h];
        if (y < EDGE) fits = false;
      }
      card.style.left = Math.round(Math.min(W - w - EDGE, Math.max(EDGE, x))) + 'px';
      card.style.top = Math.round(Math.min(H - h - EDGE, Math.max(EDGE, y))) + 'px';
      return fits;
    }
    // 委托：容器里的元素由 resolve 认出；离开容器即收起。ready 为假（面板还在淡入）时不弹，就绪时补弹指针 / 焦点所在的那一项。
    function attach(box, resolve, { ready = null } = {}) {
      let over = null, // 指针所在的元素（离开 box 时清空）
        inside = null; // 焦点所在的元素（焦点移出 box 时清空）
      const pick = (target) => {
        if (ready && !ready()) {
          if (cur?.box === box) hide();
          return;
        }
        const info = target?.nodeType === 1 ? resolve(target) : null;
        if (info?.el && isMedia(info.page)) show(info.el, info, box);
        else if (cur?.box === box) hide();
      };
      const recheck = () => {
        if (cur?.box === box || (ready && !ready())) return;
        const target = over?.isConnected && box.contains(over) ? over : inside?.isConnected ? inside : null;
        if (target) pick(target);
      };
      box.addEventListener('pointerover', (e) => {
        if (e.pointerType === 'touch') return;
        over = e.target;
        pick(over);
      });
      box.addEventListener('pointerleave', () => {
        over = null;
        if (cur?.box === box) hide();
      });
      box.addEventListener('focusin', (e) => {
        inside = e.target;
        pick(inside);
      });
      box.addEventListener('focusout', (e) => {
        if (box.contains(e.relatedTarget)) return;
        inside = null;
        if (cur?.box === box) hide();
      });
      // 面板（box 或它的祖先）的进场动画、过渡结束即复查。
      if (ready) {
        const settle = (e) => {
          if ((over || inside) && e.target.nodeType === 1 && e.target.contains(box)) recheck();
        };
        for (const type of ['animationend', 'transitionend']) doc.addEventListener(type, settle, true);
      }
      return { recheck };
    }
    // 按下指针（点击跳转、拖动滚动）即收起；滚动时跟着所指的元素走（每帧至多一次）。
    doc.addEventListener('pointerdown', hide, true);
    doc.addEventListener(
      'scroll',
      () => {
        if (cur && !frame)
          frame = win.requestAnimationFrame(() => {
            frame = 0;
            place();
          });
      },
      { capture: true, passive: true },
    );
    win.addEventListener('blur', hide);
    win.addEventListener('resize', hide);
    const it = {
      attach,
      show: (el, info) => show(el, info),
      hide,
      current: () => cur?.el ?? null,
      lang() {
        if (cur) render(true);
      },
      // 小图变了（本窗口截出新的、写入播放位置的画面，或别的窗口）：正显示的就地换上。
      thumbs(keys) {
        if (pic && cur && pageKind(cur.page) === 'video' && ctx.frames?.touches?.(cur.book, cur.page, keys))
          picture(cur.book, cur.page, 'video');
      },
      marks(book) {
        if (cur?.book === book) {
          const l = parts?.bar.querySelector('.mv-marks');
          if (l) l._sig = null;
          render(true);
        }
      },
    };
    live.add(it);
    if (win !== window) win.addEventListener('pagehide', () => live.delete(it), { once: true });
    return it;
  }
  ctx.on('lang', () => {
    for (const it of live) it.lang();
  });
  ctx.on('marks', (book) => {
    for (const it of live) it.marks(book);
  });
  ctx.on('thumbs', (keys) => {
    for (const it of live) it.thumbs(keys);
  });
  const main = instance(window);
  const others = new WeakMap();
  ctx.fileCard = {
    attach: main.attach,
    show: main.show,
    hide: main.hide,
    current: main.current,
    // 另一个窗口（画中画）里的详情框：同样的接口，放不下时退回 title 提示；thumb 为真时带缩略图（第一次取用时决定）。
    within(win, { thumb = false } = {}) {
      if (win === window) return main;
      let it = others.get(win);
      if (!it) others.set(win, (it = instance(win, true, thumb)));
      return it;
    },
  };
}
