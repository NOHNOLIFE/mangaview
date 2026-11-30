// 总控栏的纯逻辑（src/core/control.mjs）：模式归一化、速率的范围 / 档位 / 显示、循环的三态、各模式下的禁用规则、控制行的排布与窄窗口时的收起方案。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODES,
  modeOf,
  RATES,
  rateOf,
  stepRate,
  rateText,
  rateLabel,
  RATE_STEP,
  disabledControls,
  ROW,
  COLLAPSE,
  ROW_SIZE,
  rowPlan,
  LOOPS,
  loopOf,
} from '../../src/core/control.mjs';

test('模式：三种，默认（及读到坏值时）为混合', () => {
  assert.deepEqual(MODES, ['comic', 'mixed', 'media']);
  for (const m of MODES) assert.equal(modeOf(m), m);
  for (const v of [null, undefined, '', 'video', 3, {}]) assert.equal(modeOf(v), 'mixed');
});

test('速率：滚动 0.2–4.0、播放 0.5–3.0，坏值为 1，按 0.1 取整并夹在范围内（旧值读入时同样）', () => {
  assert.equal(RATE_STEP, 0.1);
  assert.equal(rateOf(null, 'scroll'), 1);
  assert.equal(rateOf('abc', 'play'), 1);
  assert.equal(rateOf(0, 'scroll'), 1);
  assert.equal(rateOf(-2, 'play'), 1);
  assert.equal(rateOf(0.1, 'scroll'), 0.2);
  assert.equal(rateOf(9, 'scroll'), 4);
  assert.equal(rateOf(0.3, 'play'), 0.5);
  assert.equal(rateOf(5, 'play'), 3);
  assert.equal(rateOf('1.5', 'scroll'), 1.5);
  // 旧版本按 0.05 一档存下的值：取整到 0.1
  assert.equal(rateOf(0.25, 'scroll'), 0.3);
  assert.equal(rateOf(1.25, 'play'), 1.3);
  assert.equal(rateOf(1.75, 'play'), 1.8);
  assert.equal(rateOf(1.2345, 'play'), 1.2);
  for (const k of ['scroll', 'play']) {
    const r = RATES[k];
    assert.ok(r.presets.includes(1), k + ' presets include 1.0');
    assert.ok(
      r.presets.every((x, i) => (i === 0 || x > r.presets[i - 1]) && x >= r.min && x <= r.max),
      k + ' presets ascend within the range',
    );
    for (const x of r.presets) assert.equal(rateOf(x, k), x, k + ' preset ' + x + ' is on the 0.1 grid');
  }
  assert.deepEqual([RATES.scroll.min, RATES.scroll.max, RATES.play.min, RATES.play.max], [0.2, 4, 0.5, 3]);
});

test('逐档调整：每次 0.1，两端不变；不在 0.1 档上的旧值先取整', () => {
  assert.equal(stepRate(1, 1, 'scroll'), 1.1);
  assert.equal(stepRate(1, -1, 'scroll'), 0.9);
  assert.equal(stepRate(4, 1, 'scroll'), 4);
  assert.equal(stepRate(0.2, -1, 'scroll'), 0.2);
  assert.equal(stepRate(0.3, -1, 'scroll'), 0.2);
  assert.equal(stepRate(3, 1, 'play'), 3);
  assert.equal(stepRate(0.5, -1, 'play'), 0.5);
  assert.equal(stepRate(1.25, 1, 'play'), 1.4);
  // 连续逐档不累积浮点误差
  let v = 0.2;
  for (let i = 0; i < 38; i++) v = stepRate(v, 1, 'scroll');
  assert.equal(v, 4);
  for (let i = 0; i < 15; i++) v = stepRate(v, -1, 'play'); // 4 读作播放速率时夹到 3
  assert.equal(v, 1.5);
});

test('速率的显示：一位小数、不带单位；提示与面板里带「×」', () => {
  assert.equal(rateText(1), '1.0');
  assert.equal(rateText(0.5), '0.5');
  assert.equal(rateText(4), '4.0');
  assert.equal(rateText(1.3), '1.3');
  assert.equal(rateText(0.30000000000000004), '0.3');
  assert.equal(rateLabel(1.5), '1.5×');
  for (const k of ['scroll', 'play'])
    for (let v = RATES[k].min; v <= RATES[k].max + 1e-9; v = stepRate(v, 1, k) + (v === RATES[k].max ? 1 : 0))
      assert.equal(rateText(v).length, 3, k + ' ' + v + ': the same width for every value');
});

test('禁用规则：只有影音模式下的滚动速率；自动滚动与其余按钮任何模式都可用', () => {
  const off = (mode) => [...disabledControls({ mode })];
  assert.deepEqual(off('comic'), []);
  assert.deepEqual(off('mixed'), []);
  assert.deepEqual(off('media'), ['scrollRate']);
  for (const mode of ['comic', 'mixed', 'media'])
    for (const id of ['mode', 'sections', 'play', 'single', 'loop', 'prevBook', 'toStart', 'toEnd', 'nextBook', 'pin'])
      assert.ok(!disabledControls({ mode }).has(id), mode + ' ' + id);
});

test('循环：单文件 / 本书（默认）/ 跨书三态（按这个顺序轮换），其余为本书循环', () => {
  assert.deepEqual(LOOPS, ['file', 'book', 'books']);
  for (const v of LOOPS) assert.equal(loopOf(v), v);
  for (const v of [null, undefined, '', 'none', true, 3]) assert.equal(loopOf(v), 'book');
});

test('控制行排布：最左自动滚动，右边两组按钮、固定在最右；没有媒体控件', () => {
  assert.equal(ROW.run, 'play');
  assert.deepEqual(ROW.groups, [
    ['scrollRate', 'mode', 'sections', 'single', 'loop'],
    ['prevBook', 'toStart', 'toEnd', 'nextBook'],
  ]);
  assert.equal(ROW.pin, 'pin');
  const every = [ROW.run, ...ROW.groups.flat(), ROW.pin];
  assert.equal(new Set(every).size, every.length, 'Each control appears once');
  for (const gone of ['mediaPrev', 'mediaNext', 'playRate', 'subs', 'volume', 'foldExit'])
    assert.ok(!every.includes(gone), gone + ' removed');
});

test('收起顺序：书首、书尾、单文件、循环、滚动速率、折叠模式、滚动模式、上一本、下一本；自动滚动与固定从不收起', () => {
  assert.deepEqual(COLLAPSE, [
    'toStart',
    'toEnd',
    'single',
    'loop',
    'scrollRate',
    'sections',
    'mode',
    'prevBook',
    'nextBook',
  ]);
  const items = ROW.groups.flat();
  assert.deepEqual([...COLLAPSE].sort(), [...items].sort(), 'Every button but the two fixed ones');
  assert.ok(!COLLAPSE.includes('play') && !COLLAPSE.includes('pin'));
});

test('收起方案：宽度够时全显示；不够时按顺序收进「⋯」，「⋯」只在有按钮被收起时出现', () => {
  const { BTN, ROUND, SEP, GAP, SPACE } = ROW_SIZE;
  // 全部显示所需的宽度：圆形按钮 + 空 + 10 个按钮（含固定）+ 两道分隔线，之间的间距
  const full = ROUND + SPACE + 10 * BTN + 2 * SEP + (10 + 2 - 1) * GAP;
  const all = rowPlan(full);
  assert.deepEqual([[...all.hidden], all.more, all.seps], [[], false, [true, true]]);
  assert.deepEqual([...rowPlan(2000).hidden], []);
  // 少一点点：先收书首（连同「⋯」占位，还要再收一个才放得下）
  const one = rowPlan(full - 1);
  assert.deepEqual([...one.hidden], ['toStart', 'toEnd'], 'Two go: the ⋯ button takes one slot');
  assert.equal(one.more, true);
  // 收起的顺序是 COLLAPSE 的前缀，越窄收得越多
  let last = 0;
  for (let w = full; w >= 0; w -= 5) {
    const p = rowPlan(w);
    assert.deepEqual([...p.hidden], COLLAPSE.slice(0, p.hidden.size), 'A prefix of the order at ' + w);
    assert.ok(p.hidden.size >= last, 'Narrower hides more');
    last = p.hidden.size;
    assert.equal(p.more, p.hidden.size > 0);
  }
  // 极窄：能收的都收了仍放不下就到此为止，自动滚动与固定仍在
  const tiny = rowPlan(0);
  assert.deepEqual([...tiny.hidden].sort(), [...COLLAPSE].sort());
  assert.ok(!tiny.hidden.has('play') && !tiny.hidden.has('pin'));
});

test('收起方案：一组全被收起时它旁边的分隔线不显示', () => {
  const { BTN, ROUND, SEP, GAP, SPACE } = ROW_SIZE;
  const seps = (hiddenCount) => {
    // 刚好放下「剩下的按钮 + ⋯ + 固定」所需的宽度
    const shown = 10 - hiddenCount + 1;
    return rowPlan(ROUND + SPACE + shown * BTN + 2 * SEP + (shown + 2 - 1) * GAP).seps;
  };
  // 第二组（上一本 … 下一本）只剩两端的按钮时两道分隔线都在
  assert.deepEqual(seps(2), [true, true]);
  // 第一组（滚动速率 … 循环）收到一个不剩时，它与第二组之间的分隔线不显示，最后一道仍在
  const g1Gone = rowPlan(ROUND + SPACE + 4 * BTN + 2 * SEP + (4 + 2 - 1) * GAP); // ⋯、固定、上一本、下一本
  assert.deepEqual([...g1Gone.hidden], COLLAPSE.slice(0, 7));
  assert.deepEqual(g1Gone.seps, [false, true]);
  // 只剩「⋯」与固定时两道分隔线都不显示
  const none = rowPlan(0);
  assert.deepEqual(none.seps, [false, false]);
});
