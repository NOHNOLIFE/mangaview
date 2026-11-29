// 文件栏：总控栏里三区那一行上方的一到两行（行容器是 ctx.controlBar.fileRow，与总控栏一起弹出 / 收起、同宽），作用于当前文件
// （ctx.media.target()：有当前曲目时就是它——播放或暂停、在不在视窗里、在不在本书都一样；没有当前曲目时是阅读焦点所在的页，
// 规则见 core/selection.mjs fileTarget；长按 A / D 作用于同一个对象；空格作用于阅读焦点，见 spaceAction）。
// - 标题行：文件名在行的正中（view.mjs fileName，与画中画的标题行同一表现：只显示最末一段、不带扩展名，过长省略中间、
//   放不下时向左让出；完整路径在悬停提示里）。视频、音频的文件名是按钮：点击 / Enter 让主窗口定位到这个文件所在的页（必要时切书，
//   ctx.media.queue.locate）；图片的文件名是普通文字（可选中复制）。
//   右端是按钮区（.fb-head-tools），按钮靠右排列、有几个排几个（不留空位，文件类型变了按钮数量跟着变）：先是这种文件的
//   「添加书签」「添加区段书签」「设置为封面」「全屏」（core/filebar.mjs arrange：图片没有全屏，音频只有书签与区段），
//   再是其他模块登记的按钮（「画中画」，media/pip.mjs，order 20；浏览器不支持时没有），最右端是本模块的「固定」开关（order 100，
//   ctx.controlBar.pin：总控栏连同文件栏停靠在底部常显，按下 = 固定中，见 controlbar.mjs）。
//   添加书签、添加区段书签沿用 ctx.player.add 的登记（与音频卡片上的同一份），设置为封面是 ctx.actions.setCover，全屏是 ctx.media.fullscreen。
//   字幕按钮在总控栏右区（controlbar.mjs）。
//   往标题行右端加按钮：ctx.fileBar.addHead({id, icon, label(文案 key), order?, click(当前文件), state?(当前文件)→{disabled,pressed,icon,label}})，
//   按 order 从小到大排列（本模块的按钮 order 10，「画中画」20，默认 50，同值按登记顺序）；当前文件为 {book, page, i, kind, player}
//   （没有为 null），文件变了、当前曲目变了或播放状态变了时重新取 state。
// - 播放行：播放 / 暂停（等同媒体自己的播放键）、进度条（书签与区段标记，media/marks.mjs；可点击、拖动）、当前时间 / 总时长，独占一行，
//   只在当前文件是视频、音频时出现（图片时整行不显示，文件栏少一行；总控栏底边固定，三区那一行不动）。
//   固定时图片也保留这一行的位置（内容不显示）：总控栏高度不随文件类型变化，阅读区不因此变高变矮。
//   时间处悬停或键盘聚焦时原位换成「快退」「快进」（media/shell.mjs makeTime，与音频卡片共用）。
// - 任何宽度都不横向溢出：标题行先缩短文件名；文件名被截断且宽度不到 NAME_MIN 时把次要按钮（设置为封面、全屏）收进「⋯」
//   （排在它们原来的位置，悬停展开，ui/hoverpop.mjs）；播放行由进度条让出宽度（filebar.css）。
// - 只在总控栏显示时更新：显示时取一次，之后随 'media' 事件（'current' 当前文件变了、'state' 播放 / 暂停、'time' 时间）更新；收起后不做任何工作。
import { extend } from '../core/lang.mjs';
import { BUTTONS, buttonsOf, arrange } from '../core/filebar.mjs';
import { make, icon } from '../ui/dom.mjs';
import { morePop } from '../ui/hoverpop.mjs';
import { fileName } from './view.mjs';

extend({
  fbBar: ['File bar', '文件栏', 'ファイルバー', '파일 바'],
  fbPin: ['Pin the control bar', '固定总控栏', 'コントロールバーを固定', '컨트롤 바 고정'],
});
// 本模块的按钮排在登记的按钮之前（order 10）；文件名至少留这么宽，再窄就把次要按钮收进「⋯」。
const OWN = 10,
  NAME_MIN = 200;
// 各按钮的图标与文案。
const LOOK = {
  bookmark: { icon: 'bookmark-plus', label: 'bmAdd' },
  section: { icon: 'bm-start', label: 'secAdd' },
  cover: { icon: 'cover', label: 'coverHere' },
  full: { icon: 'full-enter', label: 'mvFull' },
};

export function install(ctx) {
  const row = ctx.controlBar?.fileRow;
  if (!row) return;
  const { t } = ctx;
  const M = () => ctx.media,
    P = () => ctx.player;
  const showing = () => ctx.controlBar.showing();
  let tg = null; // 当前文件 {book, page, i, kind, player}
  const player = () => tg?.player ?? null;

  // ---- DOM
  const setIcon = (b, name) => b.querySelector('use').setAttribute('href', '#i-' + name);
  const setLabel = (b, text) => {
    if (b.title !== text) b.title = text;
    if (b.getAttribute('aria-label') !== text) b.setAttribute('aria-label', text);
  };
  function btn(cls, name, action) {
    const b = make('button', 'cb-btn ' + cls);
    b.type = 'button';
    b.append(icon(name));
    if (action) b.addEventListener('click', action);
    return b;
  }
  // 标题行：文件名 + 按钮区（本模块的按钮与其他模块登记的按钮）。
  const head = make('div', 'fb-head'),
    name = make('div', 'fb-name'),
    headTools = make('div', 'fb-head-tools');
  head.append(name, headTools);
  // 播放行：播放键、进度条、时间（悬停换成快退 / 快进）；只在视频、音频时显示。
  const line = make('div', 'fb-line'),
    mid = make('div', 'fb-mid'),
    play = btn('fb-play', 'play', () => {
      const p = player();
      if (p) M().press(p, 'bar');
    }),
    seek = P().seekBar(() => (showing() ? player() : null)),
    time = P().timeBox(() => (showing() ? player() : null), 'fb-time');
  mid.append(play, seek.bar, time.box);
  const slots = {};
  for (const id of BUTTONS) {
    const b = btn('fb-x', LOOK[id].icon, () => click(id, b));
    b.dataset.slot = id;
    slots[id] = b;
  }
  const more = btn('cb-more fb-more', 'more', null),
    pop = make('div', 'cb-pop fb-more-pop'),
    moreH = morePop(more, pop);
  line.append(mid);
  row.append(head, line, pop);
  row.hidden = false;

  // ---- 按钮的动作：媒体传入它的播放器；图片不传（书签、封面按视窗中心处）。
  const control = (id) =>
    P()
      ?.controls()
      .find((c) => c.id === id);
  function click(id, b) {
    const p = player();
    if (id === 'cover') ctx.actions.setCover?.(p ?? undefined);
    else if (id === 'full') p && M().fullscreen(p);
    else control(id)?.click?.(p ?? undefined, P().api, b);
    later();
  }
  // ---- 标题行右端的按钮（ctx.fileBar.addHead）。
  const heads = [];
  function addHead(spec) {
    const b = btn('fb-h', spec.icon, () => {
      spec.click?.(tg);
      later();
    });
    b.dataset.head = spec.id;
    heads.push({ spec, b });
    heads.sort((x, y) => (x.spec.order ?? 50) - (y.spec.order ?? 50)); // 稳定排序：同值按登记顺序
    compose();
    if (showing()) {
      states();
      fit();
    }
    return b;
  }
  // 按钮区的内容：本模块的按钮（order OWN）与登记的按钮按 order 排列。
  let own = [];
  function compose() {
    const order = (h) => h.spec.order ?? 50,
      before = heads.filter((h) => order(h) < OWN).map((h) => h.b),
      after = heads.filter((h) => order(h) >= OWN).map((h) => h.b);
    headTools.replaceChildren(...before, ...own, ...after);
  }

  // ---- 状态显示
  let shownPage = null,
    shownKind = undefined,
    compact = false,
    drawn = null; // 书签标记按哪个播放器、哪个时长画的：{p, d}
  function refresh() {
    tg = M()?.target() ?? null;
    const p = player();
    row.dataset.kind = tg?.kind ?? '';
    let changed = false; // 文件名或文件类型变了：重新排按钮区
    if (tg?.page !== shownPage) {
      changed = true;
      shownPage = tg?.page ?? null;
      if (shownPage) {
        const { book, page } = tg,
          media = tg.kind === 'video' || tg.kind === 'audio';
        name.replaceChildren(fileName(page, media ? () => M()?.queue?.locate({ book, page }) : null));
      } else name.replaceChildren();
    }
    const media = tg?.kind === 'video' || tg?.kind === 'audio';
    line.hidden = !media && !ctx.controlBar.pinned?.();
    mid.classList.toggle('fb-void', !p || !media);
    if (tg?.kind !== shownKind) {
      changed = true;
      shownKind = tg?.kind;
    }
    states();
    progress();
    if (changed) fit();
  }
  // 本模块的按钮：按文件类型排列，窄时次要按钮收进「⋯」（core/filebar.mjs arrange）。
  function place(tight) {
    const { row: ids, more: inMore } = arrange(shownKind, tight);
    const next = ids.map((id) => (id === 'more' ? more : slots[id]));
    if (tight === compact && next.length === own.length && next.every((b, i) => b === own[i])) return;
    compact = tight;
    moreH.hide();
    own = next;
    compose();
    pop.replaceChildren(...inMore.map((id) => slots[id]));
  }
  // 窄窗口：先不收起；文件名被截断且宽度不到 NAME_MIN（或标题行溢出）时把次要按钮收进「⋯」。
  const cut = () => {
    const h = name.querySelector('.mid-name > span');
    return !!h && h.scrollWidth > h.clientWidth + 0.5;
  };
  function fit() {
    place(false);
    if (!showing()) return;
    if ((name.clientWidth < NAME_MIN && cut()) || head.scrollWidth > head.clientWidth + 1) place(true);
  }
  function states() {
    const p = player(),
      failed = p?.state === 'failed',
      api = P().api,
      on = !!p && p.state === 'ready' && !p.el.paused;
    setIcon(play, on ? 'pause' : 'play');
    setLabel(play, t(on ? 'mvPause' : 'mvPlay'));
    play.disabled = !p || failed;
    time.sync(p);
    mid.classList.toggle('playing', on);
    mid.classList.toggle('sec-only', !!p?.node.classList.contains('sec-only'));
    const has = new Set(buttonsOf(tg?.kind));
    for (const id of BUTTONS) {
      const b = slots[id],
        c = control(id);
      let s = {};
      if (!has.has(id)) s = { disabled: true };
      else if (id === 'cover') s = { disabled: failed || !ctx.canSetCover?.(p ?? undefined) };
      else if (id === 'full') {
        const full = !!M().isFull?.(p);
        s = {
          disabled: !p || failed,
          pressed: full,
          icon: full ? 'full-exit' : 'full-enter',
          label: full ? 'mvExitFull' : 'mvFull',
        };
      } else s = { disabled: !tg || failed || !c };
      b.disabled = !!s.disabled;
      if (s.pressed != null) b.setAttribute('aria-pressed', String(!!s.pressed));
      else b.removeAttribute('aria-pressed');
      setIcon(b, s.icon ?? LOOK[id].icon);
      setLabel(b, t(s.label ?? LOOK[id].label));
    }
    more.disabled = !tg || failed;
    setLabel(more, t('cbMore'));
    for (const { spec, b } of heads) {
      const s = spec.state?.(tg) ?? {};
      b.disabled = !!s.disabled;
      if (s.pressed != null) b.setAttribute('aria-pressed', String(!!s.pressed));
      else b.removeAttribute('aria-pressed');
      setIcon(b, s.icon ?? spec.icon);
      setLabel(b, t(s.label ?? spec.label));
    }
    row.setAttribute('aria-label', t('fbBar'));
  }
  // 进度与时间；时长变了（读到元数据）时按位数重设时间的宽度、重画书签标记。
  function progress() {
    const p = player(),
      text = P().paintBar(seek, p);
    time.text.textContent = p ? text : '';
    const d = p ? P().api.duration(p) : null;
    if (drawn?.p !== p || drawn.d !== d) {
      drawn = { p, d };
      time.size(d);
      marks();
    }
  }
  function marks() {
    P().drawMarks?.(seek.bar, player());
  }

  // ---- 更新：只在显示时
  let frame = 0;
  function later() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (showing()) refresh();
      });
  }
  ctx.on('controlbar', (on) => {
    if (on) {
      refresh();
      fit();
    } else moreH.hide();
  });
  let rowWidth = 0;
  new ResizeObserver(() => {
    // 总控栏变宽 / 变窄（窗口缩放、侧栏停靠）时重新排；高度变化（播放行出现 / 消失）不用
    const w = row.clientWidth;
    if (w === rowWidth) return;
    rowWidth = w;
    if (showing()) fit();
  }).observe(row);
  ctx.on('media', (key) => {
    if (!showing()) return;
    if (key === 'time') progress();
    else if (key === 'state') {
      states();
      progress();
    } else refresh();
  });
  const redraw = (book) => showing() && tg?.book === book && marks();
  ctx.on('marks', redraw);
  ctx.on('synced', (book, keys) => keys.includes('bookmarks') && redraw(book));
  ctx.on('lang', () => {
    if (!showing()) return;
    refresh();
  });
  // 「固定」：标题行最右端（在登记的按钮之后）。
  addHead({
    id: 'pin',
    icon: 'pin-bar',
    label: 'fbPin',
    order: 100,
    click: () => ctx.controlBar.pin?.(!ctx.controlBar.pinned?.()),
    state: () => ({ pressed: !!ctx.controlBar.pinned?.() }),
  });
  refresh();
  // addHead：往标题行右端加按钮（见文件开头）；refresh()：立即按当前文件重画。
  ctx.fileBar = { addHead, refresh: later };
}
