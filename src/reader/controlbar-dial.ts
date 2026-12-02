// 总控栏上悬停弹出的小面板：速率、音量（dial）。悬停 / 聚焦弹出、定位与收起见 ui/hoverpop.ts（「⋯」同样用它）。
// dial：按钮显示数字或图标，面板是滑杆 + 常用档位（音量另有静音）；在按钮上滚轮、按方向键直接逐档调整；点击按钮由调用方决定（速率回到 1.0，音量静音）。
// slider：滑杆 + 数值 + 常用档位这一组（dial 的小面板与媒体功能面板 media/mediapanel.ts 里直接可调的音量、播放速率共用），
// 滚轮、方向键逐档的绑定 nudgeOn 也共用。
// volumeModel：音量的读写（level / set / toggleMute / nudge），volumeDial 与媒体功能面板共用。
// volumeDial：音量按钮与它的小面板（统一音量 ctx.media，media/volume.ts），总控栏与播放器面板标题行（media/deckview.ts）是同一个组件：
// 图标随音量与静音，点击静音 / 取消，滚轮、方向键逐档 5%，面板里是静音（图标表示当前状态：静音时带 ×，有声音时不带；按下 = 静音中）、
// 滑杆与 25 / 50 / 75 / 100% 档位。hud 为提示浮层（hud.ts 的实例）时调音量的提示显示在那里。
// volumeDial(ctx, {cls, hud}) → {button, pop, sync()（音量、静音或语言变了时调用）, hide(), nudge(d)（逐档，d 为 ±1）}。
import type { Ctx } from '../types/ctx.ts';
import { extend } from '../core/lang.ts';
import { nudge as step } from '../core/model.ts';
import { make as rawMake, icon, setIcon, setLabel } from '../ui/dom.ts';
import { hoverPop } from '../ui/hoverpop.ts';

const make = rawMake as unknown as Ctx['make'];

export interface SliderSpec {
  min: number;
  max: number;
  step: number;
  get(): number;
  set(v: number): void;
  text(v: number): string;
}
export interface SliderPreset {
  value: number;
  text: string;
}
export interface SliderOptions {
  slider: SliderSpec;
  presets?: readonly SliderPreset[];
}
export interface SliderHandle {
  range: HTMLInputElement;
  value: HTMLOutputElement;
  presets: HTMLDivElement;
  sync(label?: string): void;
}
export interface DialOptions extends SliderOptions {
  id: string;
  cls?: string;
  label(): string;
  face(btn: HTMLButtonElement): void;
  click(): void;
  nudge(d: number): void;
  extra?: HTMLElement;
}
export interface DialHandle {
  button: HTMLButtonElement;
  pop: HTMLDivElement;
  sync(): void;
  hide(): void;
}
export interface VolumeModel {
  set(v: number): void;
  toggleMute(): void;
  nudge(d: number): void;
  level(): number;
  slider: SliderSpec;
  presets: SliderPreset[];
}
export interface VolumeDialHandle extends DialHandle {
  nudge(d: number): void;
}
interface VolumeMedia {
  readonly volume: number;
  readonly muted: boolean;
  setVolume(v: number, hud?: unknown): void;
  setMuted(on: boolean): void;
  volIcon(): string;
}

extend({
  cbVolume: ['Volume', '音量', '音量', '볼륨'],
  cbMute: ['Mute', '静音', 'ミュート', '음소거'],
  cbUnmute: ['Unmute', '取消静音', 'ミュート解除', '음소거 해제'],
});

const ARROWS: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 };

// 方向键逐档：上 / 右加，下 / 左减（不滚动正文）。
export function arrows(btn: HTMLElement, nudge: (d: number) => void): void {
  btn.addEventListener('keydown', (e) => {
    const d = ARROWS[e.key];
    if (d == null) return;
    e.preventDefault();
    e.stopPropagation();
    nudge(d);
  });
}

// 滑杆行：opt 为 {slider:{min,max,step,get(),set(v),text(v)}, presets:[{value,text}]}；
// 返回 {range, value, presets, sync(label)}：sync 重画滑杆、数值与档位（label 为滑杆的读屏名称；滑杆正被拖动 / 聚焦时不改它的值）。
export function slider(opt: SliderOptions): SliderHandle {
  const range = make('input', 'dial-range'),
    value = make('output', 'dial-value'),
    presets = make('div', 'dial-presets');
  range.type = 'range';
  Object.assign(range, { min: opt.slider.min, max: opt.slider.max, step: opt.slider.step });
  range.addEventListener('input', () => opt.slider.set(Number(range.value)));
  range.addEventListener('keydown', (e) => e.stopPropagation()); // 方向键只调这个滑杆，不翻屏
  for (const p of opt.presets ?? []) {
    const b = make('button', 'dial-preset', p.text);
    b.dataset.value = String(p.value);
    b.addEventListener('click', () => opt.slider.set(p.value));
    presets.append(b);
  }
  function sync(label?: string) {
    const v = opt.slider.get();
    if (label) range.setAttribute('aria-label', label);
    if (document.activeElement !== range) range.value = String(v);
    range.style.setProperty('--v', String((v - opt.slider.min) / (opt.slider.max - opt.slider.min)));
    value.textContent = opt.slider.text(v);
    for (const b of presets.children)
      b.setAttribute('aria-pressed', String(Math.abs(Number((b as HTMLElement).dataset.value) - v) < 1e-6));
  }
  return { range, value, presets, sync };
}
// 在元素上绑定滚轮（向上加、向下减，一格一档）：元素禁用时不响应。
export function wheelOn(el: HTMLElement & { disabled?: boolean }, nudge: (d: number) => void): void {
  el.addEventListener(
    'wheel',
    (e) => {
      if (el.disabled || !e.deltaY) return;
      e.preventDefault();
      nudge(e.deltaY < 0 ? 1 : -1);
    },
    { passive: false },
  );
}

// opt：{id, cls, label()（文案）, face(按钮)（画按钮上的数字或图标）, click(), nudge(d)（逐档，d 为 ±1）,
//   slider:{min,max,step,get(),set(v),text(v)}, presets:[{value,text}], extra?（面板最前面的元素，如静音按钮）}
export function dial(opt: DialOptions): DialHandle {
  const btn = make('button', 'cb-btn cb-dial keep-pop ' + (opt.cls ?? ''));
  btn.dataset.id = opt.id;
  const pop = make('div', 'cb-pop dial-pop'),
    s = slider(opt);
  pop.dataset.for = opt.id;
  const line = make('div', 'dial-line');
  line.append(s.range, s.value);
  pop.append(...(opt.extra ? [opt.extra] : []), line, s.presets);

  // ---- 显隐：悬停（按钮或面板）与键盘焦点是同一个“选中”。
  const { hide } = hoverPop(btn, pop, sync);
  btn.addEventListener('click', () => opt.click());
  wheelOn(btn, opt.nudge); // 滚轮：向上加、向下减，一格一档
  arrows(btn, opt.nudge);
  // 重画按钮、滑杆、当前档位。
  function sync() {
    opt.face(btn);
    const label = opt.label();
    btn.setAttribute('aria-label', label);
    btn.title = label;
    s.sync(label);
    if (btn.disabled) hide();
  }
  return { button: btn, pop, sync, hide };
}

// 音量的读写（统一音量 ctx.media）：level() 为 0–100（静音时 0）、set(0–1)、toggleMute()、nudge(±1) 逐档 5%、slider 为 slider() 的参数。
export function volumeModel(ctx: Ctx, hud: unknown = null): VolumeModel {
  const M = () => ctx.media as (Ctx['media'] & VolumeMedia) | undefined;
  const set = (v: number) => M()?.setVolume(v, hud),
    toggleMute = () => {
      const m = M();
      if (m) m.setMuted(!m.muted);
    },
    nudge = (d: number) => {
      const m = M();
      if (m) set(step(m.muted ? 0 : m.volume, d));
    },
    level = () => {
      const m = M();
      return m ? (m.muted ? 0 : Math.round(m.volume * 100)) : 100;
    };
  return {
    set,
    toggleMute,
    nudge,
    level,
    slider: { min: 0, max: 100, step: 5, get: level, set: (v) => set(v / 100), text: (v) => v + '%' },
    presets: [25, 50, 75, 100].map((v) => ({ value: v, text: v + '%' })),
  };
}

export function volumeDial(ctx: Ctx, { cls = '', hud = null }: { cls?: string; hud?: unknown } = {}): VolumeDialHandle {
  const M = () => ctx.media as (Ctx['media'] & VolumeMedia) | undefined,
    { t } = ctx;
  const { toggleMute, nudge, level, slider: sl, presets } = volumeModel(ctx, hud);
  const mute = make('button', 'cb-btn dial-mute');
  mute.append(icon('volume-x'));
  mute.addEventListener('click', toggleMute);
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
    slider: sl,
    presets,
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
