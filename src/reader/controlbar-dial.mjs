// 总控栏上悬停弹出的小面板：速率、音量（dial）。悬停 / 聚焦弹出、定位与收起见 ui/hoverpop.mjs（「⋯」同样用它）。
// dial：按钮显示数字或图标，面板是滑杆 + 常用档位（音量另有静音）；在按钮上滚轮、按方向键直接逐档调整；点击按钮由调用方决定（速率回到 1.0，音量静音）。
// volumeDial：音量按钮与它的小面板（统一音量 ctx.media，media/volume.mjs），总控栏与画中画面板标题行（media/pipview.mjs）是同一个组件：
// 图标随音量与静音，点击静音 / 取消，滚轮、方向键逐档 5%，面板里是静音（图标表示当前状态：静音时带 ×，有声音时不带；按下 = 静音中）、
// 滑杆与 25 / 50 / 75 / 100% 档位。按钮与面板建好后可以放进
// 别的文档（弹出层须与按钮在同一个文档里，hoverpop 按按钮所在的文档工作）；hud 为提示浮层（hud.mjs 的实例）时调音量的提示显示在那里。
// volumeDial(ctx, {cls, hud}) → {button, pop, sync()（音量、静音或语言变了时调用）, hide(), nudge(d)（逐档，d 为 ±1）}。
import { extend } from '../core/lang.mjs';
import { nudge as step } from '../core/model.mjs';
import { make, icon } from '../ui/dom.mjs';
import { hoverPop } from '../ui/hoverpop.mjs';

extend({
  cbVolume: ['Volume', '音量', '音量', '볼륨'],
  cbMute: ['Mute', '静音', 'ミュート', '음소거'],
  cbUnmute: ['Unmute', '取消静音', 'ミュート解除', '음소거 해제'],
});

// 方向键逐档：上 / 右加，下 / 左减（不滚动正文）。
export function arrows(btn, nudge) {
  btn.addEventListener('keydown', (e) => {
    const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (d == null) return;
    e.preventDefault();
    e.stopPropagation();
    nudge(d);
  });
}

// opt：{id, cls, label()（文案）, face(按钮)（画按钮上的数字或图标）, click(), nudge(d)（逐档，d 为 ±1）,
//   slider:{min,max,step,get(),set(v),text(v)}, presets:[{value,text}], extra?（面板最前面的元素，如静音按钮）}
export function dial(opt) {
  const btn = make('button', 'cb-btn cb-dial keep-pop ' + (opt.cls ?? ''));
  btn.type = 'button';
  btn.dataset.id = opt.id;
  const pop = make('div', 'cb-pop dial-pop'),
    range = make('input', 'dial-range'),
    value = make('output', 'dial-value'),
    presets = make('div', 'dial-presets');
  pop.dataset.for = opt.id;
  range.type = 'range';
  Object.assign(range, { min: opt.slider.min, max: opt.slider.max, step: opt.slider.step });
  range.addEventListener('input', () => opt.slider.set(Number(range.value)));
  range.addEventListener('keydown', (e) => e.stopPropagation()); // 方向键只调这个滑杆，不翻屏
  for (const p of opt.presets) {
    const b = make('button', 'dial-preset', p.text);
    b.type = 'button';
    b.dataset.value = p.value;
    b.addEventListener('click', () => opt.slider.set(p.value));
    presets.append(b);
  }
  const line = make('div', 'dial-line');
  line.append(range, value);
  pop.append(...(opt.extra ? [opt.extra] : []), line, presets);

  // ---- 显隐：悬停（按钮或面板）与键盘焦点是同一个“选中”。
  const { hide } = hoverPop(btn, pop, sync);
  btn.addEventListener('click', () => opt.click());
  // 滚轮：向上加、向下减，一格一档。
  btn.addEventListener(
    'wheel',
    (e) => {
      if (btn.disabled || !e.deltaY) return;
      e.preventDefault();
      opt.nudge(e.deltaY < 0 ? 1 : -1);
    },
    { passive: false },
  );
  arrows(btn, opt.nudge);
  // 重画按钮、滑杆、当前档位。
  function sync() {
    const v = opt.slider.get();
    opt.face(btn);
    const label = opt.label();
    btn.setAttribute('aria-label', label);
    range.setAttribute('aria-label', label);
    btn.title = label;
    if (range.ownerDocument.activeElement !== range) range.value = String(v);
    range.style.setProperty('--v', (v - opt.slider.min) / (opt.slider.max - opt.slider.min));
    value.textContent = opt.slider.text(v);
    for (const b of presets.children)
      b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.value) - v) < 1e-6));
    if (btn.disabled) hide();
  }
  return { button: btn, pop, sync, hide };
}

export function volumeDial(ctx, { cls = '', hud = null } = {}) {
  const M = () => ctx.media,
    { t } = ctx;
  const setIcon = (b, name) => b.querySelector('use').setAttribute('href', '#i-' + name);
  const setLabel = (b, text) => {
    if (b.title !== text) b.title = text;
    if (b.getAttribute('aria-label') !== text) b.setAttribute('aria-label', text);
  };
  const set = (v) => M()?.setVolume(v, hud),
    toggleMute = () => M()?.setMuted(!M().muted),
    nudge = (d) => M() && set(step(M().muted ? 0 : M().volume, d));
  const mute = make('button', 'cb-btn dial-mute');
  mute.type = 'button';
  mute.append(icon('volume-x'));
  mute.addEventListener('click', toggleMute);
  const level = () => (M() ? (M().muted ? 0 : Math.round(M().volume * 100)) : 100);
  const d = dial({
    id: 'volume',
    cls: ('cb-volume ' + cls).trim(),
    label: () => t('cbVolume') + ' ' + level() + '%',
    face: (b) => {
      if (!b.firstChild) b.append(icon('volume'));
      setIcon(b, M()?.volIcon() ?? 'volume');
      b.setAttribute('aria-pressed', String(!!M()?.muted));
    },
    click: toggleMute,
    nudge,
    slider: {
      min: 0,
      max: 100,
      step: 5,
      get: level,
      set: (v) => set(v / 100),
      text: (v) => v + '%',
    },
    presets: [25, 50, 75, 100].map((v) => ({ value: v, text: v + '%' })),
    extra: mute,
  });
  function sync() {
    d.sync();
    const m = M()?.muted;
    setIcon(mute, m ? 'volume-x' : 'volume'); // 图标表示当前状态：静音时带 ×；提示写点击后的动作
    setLabel(mute, t(m ? 'cbUnmute' : 'cbMute'));
    mute.setAttribute('aria-pressed', String(!!m));
  }
  sync();
  return { button: d.button, pop: d.pop, sync, hide: d.hide, nudge };
}
