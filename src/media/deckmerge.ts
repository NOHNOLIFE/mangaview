// 播放器面板按钮行的「合并进度条」按钮与选项（只导出构造函数，由 deckview.ts 装配进按钮行；数据与规则是 ctx.media.merge，见 merge.ts）。
// - 按钮（纯图标）：关着时点击 = 打开合并并弹出选项；开着时为强调色（aria-pressed），点击 = 关闭。悬停 / 键盘聚焦时弹出选项（ui/hoverpop.ts，
//   弹出层放在面板根元素里）。提示与 aria-label 写明当前状态（「合并进度条：30 分钟」「…（强制切分）」）。
//   正在读时长时按钮右上角一个小进度（已知 / 总数，data-pending），选项里同时有一行说明。
// - 选项（选了立即生效，弹出层不收起）：目标时长的预设（10、20、30、60、90、120、180 分钟，当前的按下），「强制切分」开关（默认关）。
// - 装好即登记「播放器面板开着」（ctx.media.merge.watch：允许读时长），destroy 时注销；媒体功能面板传 watch: false，不登记
//   （读时长只在播放器面板开着时进行）。合并的状态变了、换了语言时由面板（deckview.ts、mediapanel.ts）调用 refresh 重画。
// 样式在 deckmerge.css（index.html 静态链接）。
// mergeButton(ctx, {root, watch?, cls?}) → {button, pop, refresh(lang), open(), hide(), destroy()}：root 为面板的根元素（弹出层放在它里面）；
// cls 是按钮另带的类名（默认 icon-btn 的，宿主给自己的）；open() 弹出层是否开着（功能栏据此不收起）。
import { extend } from '../core/lang.ts';
import { MINUTES } from '../core/stitch.ts';
import type { MergeMinutes } from '../core/stitch.ts';
import { setLabel, keepFocus } from '../ui/dom.ts';
import { hoverPop } from '../ui/hoverpop.ts';
import type { Ctx } from '../types/ctx.ts';

extend({
  deckMerge: ['Merged progress bar', '合并进度条', '連結シークバー', '진행 바 합치기'],
  deckMergeOn: [
    'Merged progress bar: {n} min',
    '合并进度条：{n} 分钟',
    '連結シークバー：{n} 分',
    '진행 바 합치기: {n}분',
  ],
  deckMergeLength: ['Target length (minutes)', '目标时长（分钟）', '目標の長さ（分）', '목표 길이(분)'],
  deckMergeMin: ['{n} min', '{n} 分钟', '{n} 分', '{n}분'],
  deckMergeForce: ['Cut strictly', '强制切分', '厳密に区切る', '엄격하게 자르기'],
  deckMergeForceTip: [
    'Cut every target length, long files too',
    '按目标时长严格切分，超长的文件也切开',
    '目標の長さごとに区切る（長いファイルも分割）',
    '목표 길이마다 자르기(긴 파일도 분할)',
  ],
  deckMergeReading: [
    'Reading lengths {k} / {n}',
    '正在读取时长 {k} / {n}',
    '長さを読み込み中 {k} / {n}',
    '길이 읽는 중 {k} / {n}',
  ],
});

export interface MergeButtonOptions {
  root: HTMLElement;
  watch?: boolean;
  cls?: string;
}
export interface MergeButtonHandle {
  button: HTMLButtonElement;
  pop: HTMLDivElement;
  refresh(lang?: boolean): void;
  open(): boolean;
  hide(): void;
  destroy(): void;
}

export function mergeButton(ctx: Ctx, { root, watch = true, cls = '' }: MergeButtonOptions): MergeButtonHandle {
  const { t, fmt, make, icon } = ctx;
  const M = () => ctx.media.merge;
  const toggle = (): void => {
    const m = M();
    if (m.on) {
      m.set({ on: false });
      h.hide();
    } else {
      m.set({ on: true });
      h.show();
    }
  };
  const button = ctx.iconButton('merge-bar', t('deckMerge'), toggle, cls);
  button.dataset.id = 'merge';
  keepFocus(button);
  const pop = make('div', 'deck-pop deck-merge-pop'),
    head = make('div', 'deck-merge-head'),
    mins = make('div', 'deck-merge-mins'),
    force = make('button', 'deck-merge-force'),
    forceLabel = make('span'),
    note = make('div', 'deck-merge-note');
  const minBtns: Array<{ b: HTMLButtonElement; n: MergeMinutes }> = [];
  for (const n of MINUTES) {
    const b = make('button', 'deck-merge-min', String(n));
    b.dataset.min = String(n);
    b.addEventListener('click', () => M().set({ minutes: n }));
    mins.append(keepFocus(b));
    minBtns.push({ b, n });
  }
  force.append(icon('cut'), forceLabel);
  force.addEventListener('click', () => M().set({ force: !M().force }));
  keepFocus(force);
  note.hidden = true;
  pop.append(head, mins, force, note);
  root.append(pop);
  const h = hoverPop(button, pop, () => refresh());
  const unwatch = watch ? M().watch() : () => {};

  function refresh(lang = false): void {
    const m = M(),
      on = m.on,
      p = on ? m.pending : null;
    button.setAttribute('aria-pressed', String(on));
    setLabel(
      button,
      on ? fmt('deckMergeOn', { n: m.minutes }) + (m.force ? ' · ' + t('deckMergeForce') : '') : t('deckMerge'),
    );
    const pend = p ? p.known + '/' + p.total : '';
    if ((button.dataset.pending ?? '') !== pend) {
      if (pend) button.dataset.pending = pend;
      else delete button.dataset.pending;
    }
    if (lang || !head.textContent) head.textContent = t('deckMergeLength');
    for (const { b, n } of minBtns) {
      b.setAttribute('aria-pressed', String(n === m.minutes));
      setLabel(b, fmt('deckMergeMin', { n }));
    }
    force.setAttribute('aria-pressed', String(m.force));
    forceLabel.textContent = t('deckMergeForce');
    setLabel(force, t('deckMergeForceTip'));
    note.hidden = !p;
    if (p) note.textContent = fmt('deckMergeReading', { k: p.known, n: p.total });
  }
  refresh(true);
  return {
    button,
    pop,
    refresh,
    open: (): boolean => h.open(),
    hide: (): void => h.hide(),
    destroy() {
      unwatch();
      h.hide();
      pop.remove();
    },
  };
}
