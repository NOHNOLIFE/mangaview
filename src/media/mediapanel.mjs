// 媒体功能面板：文件行（reader/filebar.mjs）上指针悬停或键盘聚焦「播放键」「时间」时在其上方弹出的矩形面板（约 460 × 190，矮胖，不宽于总控栏），
// 把当前媒体（视频、音频，作用对象是 ctx.media.target()）要用到的功能集中在一处：画中画功能栏中组的全部功能 + 「打开画中画」+ 原总控栏右区与文件栏标题行的媒体功能。
// 点击播放键仍是播放 / 暂停（面板只是展开，不算动作）。同一个面板、两个触发处：播放键触发时左缘对齐总控栏左缘，时间触发时右缘对齐总控栏右缘
// （core/mediapanel.mjs panelBox）；弹出、定位、收起经 ui/hoverpop.mjs 的 sharedPop（top layer，悬停与聚焦等同）。
// 三段，主次分明（不是并排换行的一排按钮）：
// - 头部（40px）：类型图标 + 文件名（最多两行、省略中间，点击定位到该文件，同 ui/names.mjs fileName 的行为），右端是画面的去向：「画中画」
//   （ctx.pip：打开 / 在画中画显示 / 关闭，浏览器不支持时不出现）、「全屏」（只有视频可用，音频时变暗占位）。
// - 主区（约 96px，两栏）：左栏两个大按钮（48px）「上一个媒体」「下一个媒体」（ctx.media.step / canStep：有当前曲目时在播放列表里切换）；
//   右栏两条直接可调的滑杆（不再套一层弹层，controlbar-dial.mjs 的 slider 与总控栏的速率、音量小面板同一份）：音量（静音键 + 滑杆 + 百分比）、
//   播放速率（数值键，点击回到 1.0× + 滑杆 + 一排常用档位）；在滑杆行上转滚轮、在数值键 / 静音键上按方向键逐档。
// - 底部（36px 图标按钮，两组，中间一道分隔线）：标记组「添加书签」「添加区段书签」（media/trackbar.mjs markKit，与文件行共用）「设置为封面」（音频时变暗占位）；
//   播放方式组「循环范围」（播放列表的 queue.scope 轮换按钮，与画中画同一个偏好）「影音折叠模式」（ctx.transport.sectionsMedia，与总控栏折叠模式里的同一个偏好）
//   「合并进度条」（pipmerge.mjs mergeButton，不登记读时长的许可）「字幕」（subtitles.mjs 登记的控件，菜单按这个按钮定位）。
// 面板里的 data-id 都带 mp- 前缀（mp-prev、mp-next、mp-pip、mp-full、mp-mute、mp-volume（滑杆）、mp-rate（数值键）、mp-rate-slider（滑杆）、mp-scope、mp-sections、mp-merge、mp-subs……，书签三个按钮另带 data-slot）：
// 面板在总控栏的 DOM 里，不能与总控栏按钮的 data-id 重名。
// 位置稳定：不可用的按钮变暗占位、不移除；因条件不可用的用 aria-disabled + 原因（书签按钮，同 trackbar.mjs）。面板里嵌套的弹层（循环范围、合并选项、字幕菜单）
// 开着时面板不收起（字幕菜单不在面板的 DOM 里，经 sharedPop 的 hold 判断，收起后 check 重新按指针与焦点决定）。状态只在面板开着时更新，
// 随 'media'（不含 'time'）、'transport'、'queue'、'marks'、'fold'、'select'、'lang' 事件重画。
// 键盘：焦点在触发处时按 ↑ 进入面板（面板里 Esc 收起）。
// mediaPanel(ctx, {host, trigger?}) → {pop, attach(元素, 'play' | 'time'), show(触发处), hide(), open(), sync()}：host 为放面板的容器（总控栏里，指针在面板上不算离开总控栏）。
import { extend } from '../core/lang.mjs';
import { isAv, shownName, stem } from '../core/model.mjs';
import { panelBox, headIcon, disabledOf, RATE_PRESETS, PANEL_H } from '../core/mediapanel.mjs';
import { RATES, RATE_STEP, rateOf, stepRate, rateLabel } from '../core/control.mjs';
import { make, icon, setIcon, setLabel, keepFocus } from '../ui/dom.mjs';
import { midLines, fitLines } from '../ui/names.mjs';
import { sharedPop } from '../ui/hoverpop.mjs';
import { cycle } from '../ui/cycle.mjs';
import { SCOPES } from '../core/playlist.mjs';
import { slider, wheelOn, arrows, volumeModel } from '../reader/controlbar-dial.mjs';
import { markKit } from './trackbar.mjs';
import { mergeButton } from './pipmerge.mjs';
import { SCOPE_ICON, SCOPE_LABEL } from './pipview.mjs';

extend({
  mpPanel: ['Media controls', '媒体功能', 'メディア操作', '미디어 기능'],
  mpRate: ['Playback speed', '播放速率', '再生速度', '재생 속도'],
  // 「上一个 / 下一个媒体」：本面板与画中画面板的按钮行（media/pipview.mjs）共用。
  cbMediaPrev: ['Previous media', '上一个媒体', '前のメディア', '이전 미디어'],
  cbMediaNext: ['Next media', '下一个媒体', '次のメディア', '다음 미디어'],
});

export function mediaPanel(ctx, { host }) {
  const { t, fmt } = ctx;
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
    pipBtn = btn('pip', 'pip', 'pipPanel', () => {
      const tg = M().target();
      if (tg && ctx.pip?.supported) ctx.pip.entry(tg);
      after();
    }),
    fullBtn = btn('full', 'full-enter', 'mvFull', () => {
      const p = file()?.player;
      if (p) M().fullscreen(p);
      after();
    });
  nameBtn.type = 'button';
  nameBtn.dataset.nodrag = '';
  nameBtn.addEventListener('click', () => {
    const f = file();
    if (f) Q()?.locate({ book: f.book, page: f.page });
  });
  head.append(nameBtn, pipBtn, fullBtn);

  // 主区：两个大按钮 + 两条滑杆。
  const main = make('div', 'mp-main'),
    steps = make('div', 'mp-steps'),
    prev = btn('prev', 'skip-back', 'cbMediaPrev', () => M()?.step(-1), 'mp-big'),
    next = btn('next', 'skip-forward', 'cbMediaNext', () => M()?.step(1), 'mp-big');
  steps.append(prev, next);
  const sliders = make('div', 'mp-sliders');
  // 音量：静音键 + 滑杆 + 百分比。
  const vm = volumeModel(ctx),
    vs = slider({ slider: vm.slider, presets: [] }),
    mute = btn('mute', 'volume', 'cbMute', vm.toggleMute, 'mp-cell'),
    volLine = make('div', 'mp-line mp-vol');
  vs.range.dataset.id = 'mp-volume';
  volLine.append(mute, vs.range, vs.value);
  wheelOn(volLine, vm.nudge);
  arrows(mute, vm.nudge);
  // 播放速率：数值键（点击回到 1.0×）+ 滑杆 + 常用档位。
  const rs = slider({
      slider: {
        min: RATES.play.min,
        max: RATES.play.max,
        step: RATE_STEP,
        get: () => T().playRate,
        set: (v) => T().setPlayRate(rateOf(v, 'play')),
        text: rateLabel,
      },
      presets: RATE_PRESETS.map((v) => ({ value: v, text: rateLabel(v) })),
    }),
    rate = btn('rate', 'more', 'mpRate', () => T().setPlayRate(1), 'mp-cell mp-rate'),
    rateLine = make('div', 'mp-line mp-spd');
  rate.replaceChildren();
  rs.range.dataset.id = 'mp-rate-slider';
  rs.presets.classList.add('mp-presets');
  rateLine.append(rate, rs.range);
  const nudgeRate = (d) => T().setPlayRate(stepRate(T().playRate, d, 'play'));
  wheelOn(rateLine, nudgeRate);
  arrows(rate, nudgeRate);
  sliders.append(volLine, rateLine, rs.presets);
  main.append(steps, sliders);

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
  const sections = btn('sections', 'sec-media', 'cbSecMedia', () => T().setSectionsMedia(!T().sectionsMedia));
  delete sections.dataset.label; // 提示是名称 + 说明，在 sync 里写
  const merge = mergeButton(ctx, { root: pop, watch: false, cls: 'mp-btn' });
  merge.button.dataset.id = 'mp-merge';
  const subs = btn('subs', 'subtitles', 'mvSubs', () => {
    const p = file()?.player;
    if (p) subsControl()?.click?.(p, ctx.player.api, subs);
    sync();
  });
  subs.dataset.control = 'subs'; // 字幕菜单按 [data-control="subs"] 判断是否点在同一个按钮上（再点一次即收起）
  delete subs.dataset.label;
  modes.append(scope.button, sections, merge.button, subs);
  const sep = make('span', 'mp-sep');
  sep.setAttribute('aria-hidden', 'true');
  foot.append(marks, sep, modes);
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
    for (const x of [scope, merge]) x.hide();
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
      const full = shownName(f.page);
      nameBtn.replaceChildren(midLines(stem(full.slice(full.lastIndexOf('/') + 1)), { lead: icon(headIcon(f.kind)) }));
      nameBtn.title = full;
      shown = f.page;
      if (open()) fitName();
    }
    const supported = !!ctx.pip?.supported;
    pipBtn.hidden = !supported;
    if (supported) {
      const s = ctx.pip.look(f);
      press(pipBtn, s.pressed);
      setLabel(pipBtn, t(s.label));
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
    rs.sync(t('mpRate'));
    rate.textContent = rateLabel(T().playRate);
    setLabel(rate, t('mpRate') + ' ' + rateLabel(T().playRate));
    // 底部
    kit.states();
    coverBtn.disabled = off.has('cover');
    setLabel(coverBtn, t('coverHere'));
    scope.sync();
    const secText = fmt('cbNamed', { name: t('cbSecMedia'), text: t('cbSecMediaTip') });
    press(sections, T().sectionsMedia);
    setLabel(sections, secText);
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
  for (const key of ['transport', 'queue', 'marks', 'fold', 'select']) ctx.on(key, () => sync());
  ctx.on('lang', () => {
    if (!open()) return;
    merge.refresh(true);
    sync(true);
  });
  return { pop, attach, show: (el) => shared.show(el), hide, open, sync };
}
