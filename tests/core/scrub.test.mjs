// 横向拖动快进 / 快退的纯逻辑（src/core/scrub.mjs）：方向判定、拖过全宽对应的秒数、起步的 2 秒与距离阈值、整秒偏移与回差、目标时间。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DECIDE,
  RATIO,
  FIRST,
  HOLD,
  SPAN_MIN,
  SPAN_MAX,
  direction,
  span,
  offset,
  target,
} from '../../src/core/scrub.mjs';

test('方向：没超过阈值不判定；明显横向才是定位，斜向、竖向是滚动', () => {
  assert.equal(RATIO, 2);
  assert.equal(direction(0, 0), null);
  assert.equal(direction(DECIDE, 0), null, 'at the threshold: not yet');
  assert.equal(direction(-DECIDE, DECIDE), null);
  assert.equal(direction(DECIDE + 1, 0), 'seek');
  assert.equal(direction(-(DECIDE + 1), 2), 'seek');
  assert.equal(direction(20, 10), 'seek', 'exactly twice as wide as tall');
  assert.equal(direction(20, 11), 'scroll');
  assert.equal(direction(10, -10), 'scroll', 'diagonal scrolls');
  assert.equal(direction(0, DECIDE + 1), 'scroll');
  assert.equal(direction(3, -40), 'scroll');
  assert.equal(direction(5, 1, 4), 'seek', 'custom threshold');
});

test('拖过全宽：时长的四分之一，限制在 30 秒到 5 分钟，不超过时长', () => {
  assert.deepEqual([SPAN_MIN, SPAN_MAX], [30, 300]);
  assert.equal(span(0), 0);
  assert.equal(span(null), 0);
  assert.equal(span(10), 10, 'short media: at most its duration');
  assert.equal(span(60), 30, 'at least 30 s');
  assert.equal(span(400), 100);
  assert.equal(span(1200), 300);
  assert.equal(span(7200), 300, 'at most 5 minutes');
});

test('起步：锁定后立即是 ±2 秒，距离阈值以内保持 2 秒', () => {
  assert.deepEqual([FIRST, HOLD], [2, 60]);
  assert.ok(HOLD > DECIDE, 'the threshold lies beyond the direction decision');
  assert.equal(offset(DECIDE + 1, 800, 400), 2, 'right after the lock');
  assert.equal(offset(-(DECIDE + 1), 800, 400), -2);
  assert.equal(offset(30, 800, 400), 2);
  assert.equal(offset(HOLD, 800, 400), 2, 'at the threshold');
  assert.equal(offset(-HOLD, 800, 400), -2);
  assert.equal(offset(HOLD, 800, 7200), 2, 'long media too');
  assert.equal(offset(HOLD, 300, 8), 2, 'short media and a narrow picture too');
  // 拖回起点：沿用上一次的方向，不变成 0
  assert.equal(offset(0, 800, 400, -2), -2);
  assert.equal(offset(0, 800, 400, 2), 2);
  assert.equal(offset(0, 800, 400), 2);
  // 时长或宽度未知时为 0
  assert.equal(offset(50, 0, 400), 0);
  assert.equal(offset(50, 800, 0), 0);
  assert.equal(offset(50, 800, null), 0);
});

test('超过阈值：从 2 秒起连续增加，超出部分按拖过全宽对应的秒数换算、取整秒', () => {
  // 时长 400 秒：拖过全宽 800 像素对应 100 秒，每像素 0.125 秒
  assert.equal(offset(HOLD + 4, 800, 400), 3); // 2.5 → 3
  assert.equal(offset(HOLD + 3, 800, 400), 2); // 2.375 → 2
  assert.equal(offset(HOLD + 800, 800, 400), 102);
  assert.equal(offset(-(HOLD + 400), 800, 400), -52);
  assert.equal(offset(HOLD + 100, 800, 400), 15); // 14.5 → 15
  // 连续：越过阈值时不跳变
  let last = 2;
  for (let dx = HOLD; dx <= HOLD + 800; dx += 2) {
    const off = offset(dx, 800, 400);
    assert.ok(off - last <= 1 && off >= last, 'step at ' + dx + ': ' + last + ' → ' + off);
    last = off;
  }
});

test('回差：指针在两个整秒的分界附近抖动时数字不来回跳，离开足够远才变', () => {
  const w = 1000,
    d = 4000; // span 300 s：超出阈值的部分每像素 0.3 秒
  const at = (px) => HOLD + px;
  let off = offset(at(5), w, d); // 3.5 → 4
  assert.equal(off, 4);
  for (const px of [6, 5, 7, 5, 6]) {
    off = offset(at(px), w, d, off); // 3.5 – 4.1：都在 4 ± 0.75 以内
    assert.equal(off, 4, 'jitter at ' + px);
  }
  off = offset(at(4), w, d, off); // 3.2：离 4 超过 0.75 → 3
  assert.equal(off, 3);
  off = offset(at(5), w, d, off); // 3.5：没有回差会变成 4，离 3 不到 0.75，仍为 3
  assert.equal(off, 3);
  off = offset(at(10), w, d, off); // 5
  assert.equal(off, 5);
  // 换方向立即生效
  assert.equal(offset(-at(10), w, d, off), -5);
  // 结果只取决于这次的位移与上一次的值：同样的输入同样的输出
  assert.equal(offset(at(100), w, d, null), offset(at(100), w, d, null));
});

test('目标时间：起点加偏移，夹在 0 到时长之间', () => {
  assert.equal(target(10, 5, 60), 15);
  assert.equal(target(10, -30, 60), 0);
  assert.equal(target(50, 30, 60), 60);
  assert.equal(target(12.5, 3, 60), 15.5);
  assert.equal(target(1, -2, 60), 0, 'the first 2 s near the start');
});
