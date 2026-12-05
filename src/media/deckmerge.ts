// 合并进度条按钮与选项弹出层；watch=true 时在挂载期间允许后台读取时长。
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
