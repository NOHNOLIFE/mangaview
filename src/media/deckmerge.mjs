// 画中画面板按钮行的「合并进度条」按钮与选项（只导出构造函数，由 deckview.mjs 装配进按钮行；数据与规则是 ctx.media.merge，见 merge.mjs）。
// - 按钮（纯图标）：关着时点击 = 打开合并并弹出选项；开着时为强调色（aria-pressed），点击 = 关闭。悬停 / 键盘聚焦时弹出选项（ui/hoverpop.mjs，
//   弹出层与按钮在同一个文档里）。提示与 aria-label 写明当前状态（「合并进度条：30 分钟」「…（强制切分）」）。
//   正在读时长时按钮右上角一个小进度（已知 / 总数，data-pending），选项里同时有一行说明。
// - 选项（选了立即生效，弹出层不收起）：目标时长的预设（10、20、30、60、90、120、180 分钟，当前的按下），「强制切分」开关（默认关）。
// - 装好即登记「画中画面板开着」（ctx.media.merge.watch：允许读时长），destroy 时注销；主窗口的媒体功能面板传 watch: false，不登记
//   （读时长只在画中画面板开着时进行）。合并的状态变了、换了语言时由面板（deckview.mjs、mediapanel.mjs）调用 refresh 重画。
// 样式在 deckmerge.css（主文档的 index.html 与画中画的 STYLES 都带上）。
// mergeButton(ctx, {root, watch?, cls?}) → {button, pop, refresh(lang), open(), hide(), destroy()}：root 为面板的根元素（弹出层放在它里面）；
// cls 是按钮另带的类名（默认 icon-btn 的，宿主给自己的）；open() 弹出层是否开着（功能栏据此不收起）。
import { extend } from '../core/lang.mjs';
import { MINUTES } from '../core/stitch.mjs';
import { setLabel, keepFocus } from '../ui/dom.mjs';
import { hoverPop } from '../ui/hoverpop.mjs';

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
export function mergeButton(ctx, { root, watch = true, cls = '' }) {
  const { t, fmt, make, icon } = ctx;
  const M = () => ctx.media.merge;
  const toggle = () => {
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
    note = make('div', 'deck-merge-note');
  for (const n of MINUTES) {
    const b = make('button', 'deck-merge-min', String(n));
    b.dataset.min = String(n);
    b.addEventListener('click', () => M().set({ minutes: n }));
    mins.append(keepFocus(b));
  }
  force.append(icon('cut'), make('span'));
  force.addEventListener('click', () => M().set({ force: !M().force }));
  keepFocus(force);
  note.hidden = true;
  pop.append(head, mins, force, note);
  root.append(pop);
  const h = hoverPop(button, pop, () => refresh());
  const unwatch = watch ? M().watch() : () => {};

  function refresh(lang = false) {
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
    for (const b of mins.children) {
      b.setAttribute('aria-pressed', String(+b.dataset.min === m.minutes));
      setLabel(b, fmt('deckMergeMin', { n: b.dataset.min }));
    }
    force.setAttribute('aria-pressed', String(m.force));
    force.lastChild.textContent = t('deckMergeForce');
    setLabel(force, t('deckMergeForceTip'));
    note.hidden = !p;
    if (p) note.textContent = fmt('deckMergeReading', { k: p.known, n: p.total });
  }
  refresh(true);
  return {
    button,
    pop,
    refresh,
    open: () => h.open(),
    hide: () => h.hide(),
    destroy() {
      unwatch();
      h.hide();
      pop.remove();
    },
  };
}
