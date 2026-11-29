// 画中画面板按钮行的「合并进度条」按钮与选项（只导出构造函数，由 pipview.mjs 装配进按钮行；数据与规则是 ctx.media.merge，见 merge.mjs）。
// - 按钮（纯图标）：关着时点击 = 打开合并并弹出选项；开着时为强调色（aria-pressed），点击 = 关闭。悬停 / 键盘聚焦时弹出选项（ui/hoverpop.mjs，
//   弹出层与按钮在同一个文档里）。提示与 aria-label 写明当前状态（「合并进度条：30 分钟」「…（强制切分）」）。
//   正在读时长时按钮右上角一个小进度（已知 / 总数，data-pending），选项里同时有一行说明。
// - 选项（选了立即生效，弹出层不收起）：目标时长的预设（10、20、30、60、90、120、180 分钟，当前的按下），「强制切分」开关（默认关）。
// - 装好即登记「画中画面板开着」（ctx.media.merge.watch：允许读时长），destroy 时注销。合并的状态变了（'media' 的 'merge'）、换了语言时自己重画。
// mergeButton(ctx, {root}) → {button, pop, refresh(), open(), hide(), destroy()}：root 为面板的根元素（弹出层放在它里面）；
// open() 弹出层是否开着（功能栏据此不收起）。
import { extend } from '../core/lang.mjs';
import { MINUTES } from '../core/stitch.mjs';
import { addIcons } from '../ui/icons.mjs';
import { hoverPop } from '../ui/hoverpop.mjs';

extend({
  pipMerge: ['Merged progress bar', '合并进度条', '連結シークバー', '진행 바 합치기'],
  pipMergeOn: [
    'Merged progress bar: {n} min',
    '合并进度条：{n} 分钟',
    '連結シークバー：{n} 分',
    '진행 바 합치기: {n}분',
  ],
  pipMergeLength: ['Target length (minutes)', '目标时长（分钟）', '目標の長さ（分）', '목표 길이(분)'],
  pipMergeMin: ['{n} min', '{n} 分钟', '{n} 分', '{n}분'],
  pipMergeForce: ['Cut strictly', '强制切分', '厳密に区切る', '엄격하게 자르기'],
  pipMergeForceTip: [
    'Cut every target length, long files too',
    '按目标时长严格切分，超长的文件也切开',
    '目標の長さごとに区切る（長いファイルも分割）',
    '목표 길이마다 자르기(긴 파일도 분할)',
  ],
  pipMergeReading: [
    'Reading lengths {k} / {n}',
    '正在读取时长 {k} / {n}',
    '長さを読み込み中 {k} / {n}',
    '길이 읽는 중 {k} / {n}',
  ],
});
addIcons({
  'merge-bar': '<path d="M3 7h4M10 7h4M17 7h4M3 17h18"/><path d="m9 10.5 3 3 3-3"/>',
  cut: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8 7.5 20 17M8 16.5 20 7"/>',
});
// 已装好的按钮：'media' / 'lang' 事件统一转给它们（每个 ctx 只登记一次监听，按钮随面板销毁而注销）。
const live = new Set(),
  hooked = new WeakSet();

export function mergeButton(ctx, { root }) {
  const { t, fmt, make, icon } = ctx;
  const M = () => ctx.media.merge;
  if (!hooked.has(ctx)) {
    hooked.add(ctx);
    ctx.on('media', (k) => k === 'merge' && live.forEach((x) => x.refresh()));
    ctx.on('lang', () => live.forEach((x) => x.refresh(true)));
  }
  const noSteal = (b) =>
    b.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') e.preventDefault();
    });
  const button = ctx.iconButton('merge-bar', t('pipMerge'), () => {
    const m = M();
    if (!m) return;
    if (m.on) {
      m.set({ on: false });
      h.hide();
    } else {
      m.set({ on: true });
      h.show();
    }
  });
  button.dataset.id = 'merge';
  noSteal(button);
  const pop = make('div', 'pip-pop pip-merge-pop'),
    head = make('div', 'pip-merge-head'),
    mins = make('div', 'pip-merge-mins'),
    force = make('button', 'pip-merge-force'),
    note = make('div', 'pip-merge-note');
  for (const n of MINUTES) {
    const b = make('button', 'pip-merge-min', String(n));
    b.type = 'button';
    b.dataset.min = String(n);
    b.addEventListener('click', () => M()?.set({ minutes: n }));
    noSteal(b);
    mins.append(b);
  }
  force.type = 'button';
  force.append(icon('cut'), make('span'));
  force.addEventListener('click', () => M()?.set({ force: !M()?.force }));
  noSteal(force);
  note.hidden = true;
  pop.append(head, mins, force, note);
  root.append(pop);
  const h = hoverPop(button, pop, () => refresh());
  const unwatch = M()?.watch?.() ?? (() => {});

  const label = (el, s) => {
    if (el.title !== s) el.title = s;
    if (el.getAttribute('aria-label') !== s) el.setAttribute('aria-label', s);
  };
  function refresh(lang = false) {
    const m = M(),
      on = !!m?.on,
      p = on ? m.pending : null;
    button.setAttribute('aria-pressed', String(on));
    label(
      button,
      on ? fmt('pipMergeOn', { n: m.minutes }) + (m.force ? ' · ' + t('pipMergeForce') : '') : t('pipMerge'),
    );
    const pend = p ? p.known + '/' + p.total : '';
    if ((button.dataset.pending ?? '') !== pend) {
      if (pend) button.dataset.pending = pend;
      else delete button.dataset.pending;
    }
    if (lang || !head.textContent) head.textContent = t('pipMergeLength');
    for (const b of mins.children) {
      b.setAttribute('aria-pressed', String(+b.dataset.min === (m?.minutes ?? 30)));
      label(b, fmt('pipMergeMin', { n: b.dataset.min }));
    }
    force.setAttribute('aria-pressed', String(!!m?.force));
    force.lastChild.textContent = t('pipMergeForce');
    label(force, t('pipMergeForceTip'));
    note.hidden = !p;
    if (p) note.textContent = fmt('pipMergeReading', { k: p.known, n: p.total });
  }
  const me = { refresh };
  live.add(me);
  refresh(true);
  return {
    button,
    pop,
    refresh: () => refresh(),
    open: () => h.open(),
    hide: () => h.hide(),
    destroy() {
      live.delete(me);
      unwatch();
      h.hide();
      pop.remove();
    },
  };
}
