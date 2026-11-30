// 总控栏的纯逻辑（src/core/control.mjs）：模式归一化、速率的范围 / 档位 / 显示、循环的三态、各模式下的禁用规则（含自动播放在图片模式下不可用）、控制行的排布与窄窗口时的收起方案（两半边各自收起）。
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
  autoplayOk,
  ROW,
  COLLAPSE,
  ROW_SIZE,
  rowPlan,
  sideOf,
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
    for (const id of ['mode', 'play', 'single', 'loop', 'autoplay', 'prevBook', 'toStart', 'toEnd', 'nextBook', 'pin'])
      assert.ok(!disabledControls({ mode }).has(id), mode + ' ' + id);
});

test('自动播放：图片模式下不可用（按钮 aria-disabled，不在禁用集合里），混合 / 影音模式可用', () => {
  assert.equal(autoplayOk('comic'), false);
  assert.equal(autoplayOk('mixed'), true);
  assert.equal(autoplayOk('media'), true);
});

test('循环：单文件 / 本书（默认）/ 跨书三态（按这个顺序轮换），其余为本书循环', () => {
  assert.deepEqual(LOOPS, ['file', 'book', 'books']);
  for (const v of LOOPS) assert.equal(loopOf(v), v);
  for (const v of [null, undefined, '', 'none', true, 3]) assert.equal(loopOf(v), 'book');
});

test('控制行排布：自动滚动在正中，左半边是切书与书首 / 书尾 + 滚动速率、滚动模式，右半边是单文件模式、循环、自动播放 + 固定；没有折叠模式与媒体控件', () => {
  assert.equal(ROW.run, 'play');
  assert.deepEqual(ROW.left, ['prevBook', 'toStart', 'toEnd', 'nextBook']);
  assert.deepEqual(ROW.midLeft, ['scrollRate', 'mode']);
  assert.deepEqual(ROW.midRight, ['single', 'loop', 'autoplay']);
  assert.equal(ROW.pin, 'pin');
  const every = [ROW.run, ...ROW.left, ...ROW.midLeft, ...ROW.midRight, ROW.pin];
  assert.equal(new Set(every).size, every.length, 'Each control appears once');
  for (const gone of ['sections', 'mediaPrev', 'mediaNext', 'playRate', 'subs', 'volume', 'foldExit'])
    assert.ok(!every.includes(gone), gone + ' removed');
  for (const id of [...ROW.left, ...ROW.midLeft]) assert.equal(sideOf(id), 'left', id);
  for (const id of [...ROW.midRight, ROW.pin]) assert.equal(sideOf(id), 'right', id);
});

test('收起顺序：书首、书尾、单文件、循环、自动播放、滚动速率、滚动模式、上一本、下一本；自动滚动与固定从不收起', () => {
  assert.deepEqual(COLLAPSE, [
    'toStart',
    'toEnd',
    'single',
    'loop',
    'autoplay',
    'scrollRate',
    'mode',
    'prevBook',
    'nextBook',
  ]);
  const items = [...ROW.left, ...ROW.midLeft, ...ROW.midRight];
  assert.deepEqual([...COLLAPSE].sort(), [...items].sort(), 'Every button but the two fixed ones');
  assert.ok(!COLLAPSE.includes('play') && !COLLAPSE.includes('pin'));
});

// 一半边里 a、b 两组按钮（个数）需要的宽度（与 rowPlan 同一套尺寸：按钮 BTN、组内 GAP、两组之间至少 SPACE）。
const { BTN, ROUND, GAP, SPACE, CENTER } = ROW_SIZE;
const span = (n) => (n ? n * BTN + (n - 1) * GAP : 0);
const need = (a, b) => span(a) + span(b) + (a && b ? SPACE : 0);
// 一个收起方案下两半边各自需要的宽度。
function halves(plan) {
  const n = (ids) => ids.filter((id) => !plan.hidden.has(id)).length;
  return {
    left: need(n(ROW.left), n(ROW.midLeft)),
    right: need(n(ROW.midRight), (plan.more ? 1 : 0) + 1),
  };
}
const widthOf = (half) => 2 * half + ROUND + 2 * CENTER;

test('收起方案：宽度够时全显示；不够时按顺序收进「⋯」，「⋯」只在有按钮被收起时出现', () => {
  // 全部显示：左半边 6 个按钮（4 + 2）最宽，右半边 3 + 固定。
  const full = widthOf(need(4, 2));
  assert.equal(need(4, 2), 6 * BTN + 4 * GAP + SPACE);
  const all = rowPlan(full);
  assert.deepEqual([[...all.hidden], all.more], [[], false]);
  assert.deepEqual([...rowPlan(2000).hidden], []);
  // 少一点点：左半边放不下，先收书首；「⋯」随之出现并占右半边的位置，仍放得下
  const one = rowPlan(full - 1);
  assert.deepEqual([...one.hidden], ['toStart']);
  assert.equal(one.more, true);
  // 再窄：此时左半边（剩 5 个）与右半边（「⋯」+ 固定 + 3 个）一样宽，同时放不下：先收左半边的书尾，再收右半边的单文件
  assert.deepEqual([...rowPlan(widthOf(need(3, 2)) - 1).hidden], ['toStart', 'toEnd', 'single']);
  // 极窄：能收的都收了仍放不下就到此为止，自动滚动与固定仍在
  const tiny = rowPlan(0);
  assert.deepEqual([...tiny.hidden].sort(), [...COLLAPSE].sort());
  assert.ok(!tiny.hidden.has('play') && !tiny.hidden.has('pin'));
});

test('收起方案：哪半边放不下就收哪半边的按钮（按 COLLAPSE 的先后），两半边都放得下；越窄收得越多', () => {
  let last = new Set();
  for (let w = 700; w >= 0; w--) {
    const p = rowPlan(w),
      half = (w - ROUND - 2 * CENTER) / 2,
      { left, right } = halves(p);
    assert.equal(p.more, p.hidden.size > 0, w + ': ⋯ only when something is folded away');
    // 收起的按钮在 COLLAPSE 里的先后保持：某个按钮被收起，则同一半边里排在它前面的都已收起
    for (const id of p.hidden)
      for (const before of COLLAPSE.slice(0, COLLAPSE.indexOf(id)))
        if (sideOf(before) === sideOf(id)) assert.ok(p.hidden.has(before), w + ': ' + before + ' goes before ' + id);
    // 放得下：某一半边仍放不下时，它里面没有可收的按钮了
    for (const [side, need] of [
      ['left', left],
      ['right', right],
    ])
      if (need > half)
        assert.ok(
          COLLAPSE.every((id) => sideOf(id) !== side || p.hidden.has(id)),
          w + ': ' + side + ' is full',
        );
    // 越窄收得越多：宽一点时收起的，窄一点时仍然收起
    for (const id of last) assert.ok(p.hidden.has(id), w + ': ' + id + ' stays folded when narrower');
    last = p.hidden;
  }
});

test('收起方案：只在放不下的那半边收起（右半边够用时不动它）', () => {
  // 左半边 5 个按钮 + 右半边「⋯」、固定与 3 个按钮：宽度刚好放下右半边（不含「⋯」）、放不下左半边的全部
  const w = widthOf(need(4, 2)) - 1,
    p = rowPlan(w);
  assert.ok(sideOf([...p.hidden][0]) === 'left' && p.hidden.size === 1);
  for (const id of ROW.midRight) assert.ok(!p.hidden.has(id), id + ' stays');
});
