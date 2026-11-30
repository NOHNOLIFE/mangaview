// 媒体功能面板：文件行（reader/filebar.mjs）上指针悬停或键盘聚焦「播放键」「时间」时在其上方弹出的矩形面板（320 × 124，紧凑，不宽于总控栏），
// 把当前媒体（视频、音频，作用对象是 ctx.media.target()）要用到的功能集中在一处：画中画功能栏中组的全部功能 + 「打开画中画」+ 书签、封面与字幕等单个文件的功能。
// 点击播放键仍是播放 / 暂停（面板只是展开，不算动作）。同一个面板、两个触发处：播放键触发时左缘对齐总控栏左缘，时间触发时右缘对齐总控栏右缘
// （core/mediapanel.mjs panelBox）；弹出、定位、收起经 ui/hoverpop.mjs 的 sharedPop（top layer，悬停与聚焦等同）。
// 三行，同一套列网格（九列：左四格 | 分隔 | 右四格，按钮都是 32px 的普通图标按钮，上下行逐列对齐；没有横向分割线，分组只靠一道短竖线，同顶部工具栏）：
// - 头部：文件名块（浅底圆角，同顶部工具栏的名称区）：类型图标 + 文件名 + 图钉（文件名按钮，ui/names.mjs followName，与文件行、画中画标题行是同一个按钮：
//   点击开 / 关「跟随」，media/follow.mjs；最多两行、省略中间），占前八列；第九列是「全屏」（只有视频可用，音频时变暗占位）。
// - 主区：左四格是音量（静音键 + 占三格的短滑杆，不标数值；controlbar-dial.mjs 的 slider），在这一组上转滚轮、在静音键上按方向键逐档；
//   右四格是「上一个媒体」「下一个媒体」（ctx.media.step / canStep：有当前曲目时在播放列表里切换）与占两格的「画中画」
//   （普通图标按钮，只是点击范围宽一倍；ctx.deck：打开 / 在画中画显示 / 关闭，开着时按下；浏览器不支持时不出现）。
// - 底部：左四格是标记组「添加书签」「标记范围」（media/trackbar.mjs markKit，与文件行共用）「设置为封面」（音频时变暗占位）
//   「在原书中显示」（markKit 的按钮，只在虚拟书的页上出现，排在标记组的末尾，data-id 为 mp-origin）；
//   右四格是播放方式组「播放速率」（显示当前倍数的按钮，与总控栏的滚动速率按钮是同一个组件 controlbar-dial.mjs 的 dial：悬停或键盘聚焦弹出滑杆与常用档位，
//   点击回到 1.0×，滚轮或方向键逐档）「循环范围」（播放列表的 queue.scope 轮换按钮，与画中画同一个偏好）
//   「合并进度条」（deckmerge.mjs mergeButton，不登记读时长的许可）「字幕」（subtitles.mjs 登记的控件，菜单按这个按钮定位）。
// 面板里的 data-id 都带 mp- 前缀（mp-prev、mp-next、mp-deck、mp-full、mp-mute、mp-volume（滑杆）、mp-rate（播放速率按钮）、mp-scope、mp-merge、mp-subs……，书签三个按钮另带 data-slot）：
// 面板在总控栏的 DOM 里，不能与总控栏按钮的 data-id 重名。
// 位置稳定：不可用的按钮变暗占位、不移除；因条件不可用的用 aria-disabled + 原因（书签按钮，同 trackbar.mjs）。面板里嵌套的弹层（播放速率、循环范围、合并选项、字幕菜单）
// 开着时面板不收起（字幕菜单不在面板的 DOM 里，经 sharedPop 的 hold 判断，收起后 check 重新按指针与焦点决定）。状态只在面板开着时更新，
// 随 'media'（不含 'time'）、'transport'、'queue'、'marks'、'range'（前置标记）、'fold'、'select'、'lang' 事件重画。
// 键盘：焦点在触发处时按 ↑ 进入面板（面板里 Esc 收起）。
// mediaPanel(ctx, {host, trigger?}) → {pop, attach(元素, 'play' | 'time'), show(触发处), hide(), open(), sync()}：host 为放面板的容器（总控栏里，指针在面板上不算离开总控栏）。
import { extend } from '../core/lang.mjs';
import { panelBox, headIcon, disabledOf, RATE_PRESETS, PANEL_H } from '../core/mediapanel.mjs';
import { RATES, RATE_STEP, rateOf, stepRate, rateText, rateLabel } from '../core/control.mjs';
import { make, icon, setIcon, setLabel, keepFocus } from '../ui/dom.mjs';
import { followName, fitLines } from '../ui/names.mjs';
import { isAv } from '../core/model.mjs';
import { sharedPop } from '../ui/hoverpop.mjs';
import { cycle } from '../ui/cycle.mjs';
import { SCOPES } from '../core/playlist.mjs';
import { dial, slider, wheelOn, arrows, volumeModel } from '../reader/controlbar-dial.mjs';
import { markKit } from './trackbar.mjs';
import { mergeButton } from './deckmerge.mjs';
import { SCOPE_ICON, SCOPE_LABEL } from './deckview.mjs';

extend({
  mpPanel: ['Media controls', '媒体功能', 'メディア操作', '미디어 기능'],
  mpRate: ['Playback speed', '播放速率', '再生速度', '재생 속도'],
  // 「上一个 / 下一个媒体」：本面板与画中画面板的按钮行（media/deckview.mjs）共用。
  cbMediaPrev: ['Previous media', '上一个媒体', '前のメディア', '이전 미디어'],
  cbMediaNext: ['Next media', '下一个媒体', '次のメディア', '다음 미디어'],
});

export function mediaPanel(ctx, { host }) {
  const { t } = ctx;
  const M = () => ctx.media,
    Q = () => ctx.media.queue,
    T = () => ctx.transport;
  const file = () => {
    const tg = M()?.target?.() ?? null;
    return tg && isAv(tg.kind) ? tg : null;
  };

  // ---- DOM
  const pop = make('div', 'mp');
  pop.setAttribute('role', 'group');
  pop.dataset.nodrag = '';
  const btn = (id, name, label, action, cls = '') => {
    const b = keepFocus(ctx.iconButton(name, t(label), action, 'mp-btn ' + cls));
    b.dataset.id = 'mp-' + id; // 总控栏的按钮用 data-id 取（#controlbar [data-id=…]）：面板在它里面，用带前缀的 id 免得重名
    b.dataset.label = label;
    return b;
  };
  const press = (b, on) => b.setAttribute('aria-pressed', String(!!on));
  const after = () => later();

  // 头部：类型图标、文件名（按钮，点击定位）、画中画、全屏。
  const head = make('div', 'mp-head'),
    nameBtn = make('button', 'mp-name'),
    fullBtn = btn('full', 'full-enter', 'mvFull', () => {
      const p = file()?.player;
      if (p) M().fullscreen(p);
      after();
    });
  nameBtn.type = 'button';
  nameBtn.dataset.nodrag = '';
  head.append(nameBtn, fullBtn);

  // 主区：音量 | 上一个 / 下一个 + 画中画；与底部同一套列（左右各四格，中间一道短分隔线）。
  const main = make('div', 'mp-main'),
    steps = make('div', 'mp-group mp-steps'),
    prev = btn('prev', 'skip-back', 'cbMediaPrev', () => M()?.step(-1)),
    next = btn('next', 'skip-forward', 'cbMediaNext', () => M()?.step(1)),
    deckBtn = btn(
      'deck',
      'deck',
      'deckPanel',
      () => {
        const tg = M().target();
        if (tg && ctx.deck?.supported) ctx.deck.entry(tg);
        after();
      },
      'mp-deck',
    );
  steps.append(prev, next, deckBtn);
  // 音量：静音键 + 短滑杆（数值不显示）。
  const vm = volumeModel(ctx),
    vs = slider({ slider: vm.slider, presets: [] }),
    mute = btn('mute', 'volume', 'cbMute', vm.toggleMute),
    volLine = make('div', 'mp-group mp-vol');
  vs.range.dataset.id = 'mp-volume';
  volLine.append(mute, vs.range);
  wheelOn(volLine, vm.nudge);
  arrows(mute, vm.nudge);
  const sepOf = () => {
    const s = make('span', 'mp-sep');
    s.setAttribute('aria-hidden', 'true');
    return s;
  };
  main.append(volLine, sepOf(), steps);

  // 底部：标记组、播放方式组。
  const foot = make('div', 'mp-foot'),
    marks = make('div', 'mp-group mp-marks'),
    modes = make('div', 'mp-group mp-modes');
  const kit = markKit(ctx, {
    button: (id, name, label, action) => btn(id, name, label, action),
    file,
    after,
  });
  const coverBtn = btn('cover', 'cover', 'coverHere', () => {
    ctx.actions.setCover?.(file()?.player ?? undefined);
    after();
  });
  coverBtn.dataset.slot = 'cover';
  marks.append(kit.buttons.bookmark, kit.buttons.section, coverBtn);
  const scope = cycle({
    id: 'mp-scope',
    states: SCOPES.map((s) => ({ value: s, icon: SCOPE_ICON[s] })),
    get: () => Q().scope,
    set: (s) => Q().setScope(s),
    label: (s) => t(SCOPE_LABEL[s]),
    cls: 'icon-btn mp-btn',
  });
  keepFocus(scope.button);
  // 播放速率：显示当前倍数的按钮，与总控栏的滚动速率按钮是同一个组件（dial）；小面板放在本面板里（嵌套弹层，开着时本面板不收起）。
  const rate = dial({
    id: 'mp-rate',
    cls: 'cb-rate mp-rate',
    label: () => t('mpRate') + ' ' + rateLabel(T().playRate),
    face: (b) => {
      b.textContent = rateText(T().playRate);
    },
    click: () => T().setPlayRate(1),
    nudge: (d) => T().setPlayRate(stepRate(T().playRate, d, 'play')),
    slider: {
      min: RATES.play.min,
      max: RATES.play.max,
      step: RATE_STEP,
      get: () => T().playRate,
      set: (v) => T().setPlayRate(rateOf(v, 'play')),
      text: rateLabel,
    },
    presets: RATE_PRESETS.map((v) => ({ value: v, text: rateLabel(v) })),
  });
  keepFocus(rate.button);
  pop.append(rate.pop);
  rate.sync(); // 面板还没打开过时按钮也有数字、名称与提示
  const merge = mergeButton(ctx, { root: pop, watch: false, cls: 'mp-btn' });
  merge.button.dataset.id = 'mp-merge';
  const subs = btn('subs', 'subtitles', 'mvSubs', () => {
    const p = file()?.player;
    if (p) subsControl()?.click?.(p, ctx.player.api, subs);
    sync();
  });
  subs.dataset.control = 'subs'; // 字幕菜单按 [data-control="subs"] 判断是否点在同一个按钮上（再点一次即收起）
  delete subs.dataset.label;
  modes.append(rate.button, scope.button, merge.button, subs);
  foot.append(marks, sepOf(), modes);
  pop.append(head, main, foot);
  // 滑杆上的点击不交给总控栏的「按钮不留焦点」处理（controlbar.mjs）：滑杆要保留焦点，方向键才能继续调。
  pop.addEventListener('click', (e) => {
    if (e.target.closest?.('input')) e.stopPropagation();
  });
  host.append(pop);
  const subsControl = () => ctx.player.controls().find((x) => x.id === 'subs');

  // ---- 弹出与定位（共用的浮层，两个触发处）
  const where = new WeakMap();
  const subsMenuOpen = () => !!document.querySelector('.mv-subs-pop:popover-open');
  const shared = sharedPop(pop, {
    hold: subsMenuOpen,
    fill(trigger) {
      const bar = host.closest('#controlbar') ?? host,
        r = bar.getBoundingClientRect(),
        box = panelBox({ trigger: where.get(trigger) ?? 'play', bar: r, vw: innerWidth });
      pop.style.width = box.width + 'px';
      pop.style.height = PANEL_H + 'px';
      sync(true);
    },
    after(trigger) {
      const bar = host.closest('#controlbar') ?? host,
        box = panelBox({ trigger: where.get(trigger) ?? 'play', bar: bar.getBoundingClientRect(), vw: innerWidth });
      pop.style.left = box.left + 'px';
      fitName();
    },
  });
  // 字幕菜单收起后（它在面板之外）：面板按指针与焦点的位置决定是否也收起。
  document.addEventListener(
    'toggle',
    (e) => {
      if (e.newState === 'closed' && e.target.matches?.('.mv-subs-pop')) setTimeout(() => shared.check?.());
    },
    true,
  );
  function attach(el, trigger) {
    where.set(el, trigger);
    shared.attach(el);
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' || !shared.open()) return;
      const first = [...pop.querySelectorAll('button:not(:disabled)')].find((b) => b.offsetParent); // 面板里收着的弹层（合并选项）的按钮不算
      if (!first) return;
      e.preventDefault();
      e.stopPropagation();
      first.focus();
    });
  }
  const open = () => shared.open();
  function hide() {
    shared.hide();
    for (const x of [rate, scope, merge]) x.hide();
  }

  // ---- 状态（只在开着时更新）
  let shown = null; // 头部显示的文件页
  function fitName() {
    const n = nameBtn.firstChild;
    if (n) fitLines(n);
  }
  function sync(force = false) {
    if (!force && !open()) return;
    const f = file();
    if (!f) return hide();
    const p = f.player,
      failed = p?.state === 'failed';
    // 头部
    if (f.page !== shown || force) {
      followName(f.page, M().follow, { lines: 2, lead: icon(headIcon(f.kind)), button: nameBtn });
      shown = f.page;
      if (open()) fitName();
    }
    const supported = !!ctx.deck?.supported;
    deckBtn.hidden = !supported;
    if (supported) {
      const s = ctx.deck.look(f);
      press(deckBtn, s.pressed);
      setLabel(deckBtn, t(s.label));
    }
    const off = disabledOf({
      kind: f.kind,
      failed,
      canPrev: !!M().canStep(-1),
      canNext: !!M().canStep(1),
      canCover: !!ctx.canSetCover?.(p ?? undefined),
    });
    const isFull = !!M().isFull?.(p);
    fullBtn.disabled = off.has('full');
    press(fullBtn, isFull);
    setIcon(fullBtn, isFull ? 'full-exit' : 'full-enter');
    setLabel(fullBtn, t(isFull ? 'mvExitFull' : 'mvFull'));
    prev.disabled = off.has('prev');
    next.disabled = off.has('next');
    // 音量、速率
    vs.sync(t('cbVolume'));
    setIcon(mute, M().volIcon());
    press(mute, M().muted);
    setLabel(mute, t(M().muted ? 'cbUnmute' : 'cbMute'));
    rate.sync();
    // 底部
    kit.states();
    // 在原书中显示：只在虚拟书的页上出现，排在标记组的末尾。
    const origin = kit.buttons.origin;
    if (origin.hidden !== !origin.isConnected) origin.hidden ? origin.remove() : marks.append(origin);
    coverBtn.disabled = off.has('cover');
    setLabel(coverBtn, t('coverHere'));
    scope.sync();
    merge.refresh();
    const ctl = subsControl(),
      s = p && ctl?.state ? (ctl.state(p, ctx.player.api, subs) ?? {}) : { disabled: true };
    if (!p) subs.removeAttribute('aria-haspopup');
    subs.disabled = !!s.disabled || failed;
    press(subs, !s.disabled && s.pressed);
    setLabel(subs, t(s.label ?? 'mvSubs'));
    pop.setAttribute('aria-label', t('mpPanel'));
  }
  let frame = 0;
  function later() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        sync();
      });
  }
  ctx.on('media', (key) => key !== 'time' && key !== 'display' && sync());
  for (const key of ['transport', 'queue', 'marks', 'range', 'fold', 'select']) ctx.on(key, () => sync());
  ctx.on('lang', () => {
    if (!open()) return;
    merge.refresh(true);
    sync(true);
  });
  return { pop, attach, show: (el) => shared.show(el), hide, open, sync };
}
