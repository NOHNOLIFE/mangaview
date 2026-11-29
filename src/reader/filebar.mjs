// 文件栏：总控栏里三区那一行上方的一到两行（行容器是 ctx.controlBar.fileRow，与总控栏一起弹出 / 收起、同宽），作用于当前文件
// （ctx.media.target()：有当前曲目时就是它——播放或暂停、在不在视窗里、在不在本书都一样；没有当前曲目时是阅读焦点所在的页，
// 规则见 core/selection.mjs fileTarget；长按 A / D 作用于同一个对象；空格作用于阅读焦点，见 spaceAction）。
// 标题行与播放行是与画中画功能栏共用的组件（media/trackbar.mjs）：
// - 标题行：文件名在行的正中（视频、音频的文件名点击 / Enter 让主窗口定位到这个文件所在的页，必要时切书，ctx.media.queue.locate；
//   图片的文件名是普通文字，可选中复制）。右端是按钮区（.fb-head-tools），按钮靠右排列、有几个排几个（不留空位，文件类型变了按钮数量跟着变）：
//   先是组件的「添加书签」「添加区段书签」，再是这种文件的「设置为封面」「全屏」（core/filebar.mjs arrange：图片没有全屏，音频没有这两个），
//   再是其他模块登记的按钮（「画中画」，media/pip.mjs，order 20；浏览器不支持时没有），最右端是本模块的「固定」开关（order 100，
//   ctx.controlBar.pin：总控栏连同文件栏停靠在底部常显，按下 = 固定中，见 controlbar.mjs）。
//   设置为封面是 ctx.actions.setCover，全屏是 ctx.media.fullscreen。字幕按钮在总控栏右区（controlbar.mjs）。
//   往标题行右端加按钮：ctx.fileBar.addHead({id, icon, label(文案 key), order?, click(当前文件), state?(当前文件)→{disabled,pressed,icon,label}})，
//   按 order 从小到大排列在两个书签按钮之后（本模块的按钮 order 10，「画中画」20，默认 50，同值按登记顺序）；当前文件为 {book, page, i, kind, player}
//   （没有为 null），文件变了、当前曲目变了或播放状态变了时重新取 state。
// - 播放行：播放 / 暂停（等同媒体自己的播放键）、进度条（书签与区段标记、悬停预览；合并进度条开着时显示当前曲目所在的合并段）、
//   时间（轴上的位置 / 轴总长，悬停或键盘聚焦时原位换成「快退」「快进」），独占一行，只在当前文件是视频、音频时出现
//   （图片时整行不显示，文件栏少一行；总控栏底边固定，三区那一行不动）。
//   固定时图片也保留这一行的位置（内容不显示，.tb-void）：总控栏高度不随文件类型变化，阅读区不因此变高变矮。
// - 任何宽度都不横向溢出：标题行先缩短文件名；文件名被截断且宽度不到 NAME_MIN 时把次要按钮（设置为封面、全屏）收进「⋯」
//   （排在它们原来的位置，悬停展开，ui/hoverpop.mjs）；播放行由进度条让出宽度（filebar.css）。
// - 只在总控栏显示时更新：显示时取一次，之后随 'media' 事件（'current' 当前文件变了、'state' 播放 / 暂停、'time' 时间、'merge' 合并段变了）更新；
//   收起后不做任何工作。
import { extend } from '../core/lang.mjs';
import { BUTTONS, DIRECT, buttonsOf, arrange } from '../core/filebar.mjs';
import { make, icon } from '../ui/dom.mjs';
import { morePop } from '../ui/hoverpop.mjs';
import { trackBar } from '../media/trackbar.mjs';

extend({
  fbBar: ['File bar', '文件栏', 'ファイルバー', '파일 바'],
  fbPin: ['Pin the control bar', '固定总控栏', 'コントロールバーを固定', '컨트롤 바 고정'],
});
// 本模块的按钮排在登记的按钮之前（order 10）；文件名至少留这么宽，再窄就把次要按钮收进「⋯」。
const OWN = 10,
  NAME_MIN = 200;
// 本模块自己的按钮（设置为封面、全屏）的图标与文案；两个书签按钮在组件里。
const LOOK = {
  cover: { icon: 'cover', label: 'coverHere' },
  full: { icon: 'full-enter', label: 'mvFull' },
};

export function install(ctx) {
  const row = ctx.controlBar?.fileRow;
  if (!row) return;
  const { t } = ctx;
  const M = () => ctx.media;
  const showing = () => ctx.controlBar.showing();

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
  // 标题行与播放行（media/trackbar.mjs）：作用于当前文件；只在总控栏显示时响应。
  const bar = trackBar(ctx, {
    names: {
      head: 'fb-head',
      name: 'fb-name',
      tools: 'fb-head-tools',
      line: 'fb-line',
      play: 'fb-play',
      time: 'fb-time',
    },
    button: (id, name, label, action) => btn(id === 'play' ? '' : 'fb-x', name, action),
    target: () => M()?.target() ?? null,
    live: showing,
    press: (f) => f.player && M().press(f.player, 'bar'),
    locate: ({ book, page }) => M()?.queue?.locate({ book, page }),
    after: () => later(),
  });
  const { head, name, line } = bar;
  const slots = { ...bar.buttons };
  for (const id of BUTTONS) {
    if (slots[id]) continue;
    const b = btn('fb-x', LOOK[id].icon, () => click(id, b));
    b.dataset.slot = id;
    slots[id] = b;
  }
  const more = btn('cb-more fb-more', 'more', null),
    pop = make('div', 'cb-pop fb-more-pop'),
    moreH = morePop(more, pop);
  row.append(head, line, pop);
  row.hidden = false;

  // ---- 按钮的动作：媒体传入它的播放器。
  function click(id) {
    const p = bar.file()?.player ?? null;
    if (id === 'cover') ctx.actions.setCover?.(p ?? undefined);
    else if (id === 'full') p && M().fullscreen(p);
    later();
  }
  // ---- 标题行右端的按钮（ctx.fileBar.addHead）。
  const heads = [];
  function addHead(spec) {
    const b = btn('fb-h', spec.icon, () => {
      spec.click?.(bar.file());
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
  // 按钮区的内容：组件的两个书签按钮之后，本模块的按钮（order OWN）与登记的按钮按 order 排列。
  let own = [];
  function compose() {
    const order = (h) => h.spec.order ?? 50,
      before = heads.filter((h) => order(h) < OWN).map((h) => h.b),
      after = heads.filter((h) => order(h) >= OWN).map((h) => h.b);
    bar.setTools([...before, ...own, ...after]);
  }

  // ---- 状态显示
  let shownKind = undefined,
    compact = false;
  function refresh() {
    const changed = bar.refresh(),
      tg = bar.file();
    row.dataset.kind = tg?.kind ?? '';
    const media = tg?.kind === 'video' || tg?.kind === 'audio';
    line.hidden = !media && !ctx.controlBar.pinned?.();
    shownKind = tg?.kind;
    states(false);
    if (changed) fit();
  }
  // 本模块的按钮：按文件类型排列，窄时次要按钮收进「⋯」（core/filebar.mjs arrange；两个书签按钮由组件排在最前）。
  function place(tight) {
    const { row: ids, more: inMore } = arrange(shownKind, tight);
    const next = ids.filter((id) => !DIRECT.includes(id)).map((id) => (id === 'more' ? more : slots[id]));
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
  function states(withBar = true) {
    if (withBar) bar.states();
    const tg = bar.file(),
      p = tg?.player ?? null,
      failed = p?.state === 'failed',
      has = new Set(buttonsOf(tg?.kind));
    for (const id of Object.keys(LOOK)) {
      const b = slots[id];
      let s = {};
      if (!has.has(id)) s = { disabled: true };
      else if (id === 'cover') s = { disabled: failed || !ctx.canSetCover?.(p ?? undefined) };
      else {
        const full = !!M().isFull?.(p);
        s = {
          disabled: !p || failed,
          pressed: full,
          icon: full ? 'full-exit' : 'full-enter',
          label: full ? 'mvExitFull' : 'mvFull',
        };
      }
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
    if (key === 'time') bar.progress();
    else if (key === 'state') {
      states();
      bar.progress();
    } else refresh();
  });
  const redraw = (book) => showing() && bar.marks(book);
  ctx.on('marks', (book) => {
    if (!showing()) return;
    redraw(book);
    bar.states(); // 图片区段是否可用（ctx.marks.sectionable）随书签 / 排序的更新途径变化
  });
  ctx.on('synced', (book, keys) => keys.includes('bookmarks') && redraw(book));
  ctx.on('fold', () => showing() && bar.states());
  ctx.on('select', () => showing() && bar.states()); // 换书：书签按钮能不能用（只给当前书添加）随之变化
  ctx.on('lang', () => {
    if (!showing()) return;
    bar.lang();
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
