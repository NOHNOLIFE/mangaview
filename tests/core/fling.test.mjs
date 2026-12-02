import test from 'node:test';
import assert from 'node:assert/strict';
import {
  velocity,
  glide,
  stack,
  TAU,
  KNEE,
  FRICTION,
  REST,
  SPAN,
  START,
  MAX,
  resample,
  LAG_MAX,
} from '../../src/core/fling.mjs';

test('velocity uses only the last moments before release', () => {
  // 先慢后快：只按最后 SPAN 毫秒算。
  const s = [];
  for (let t = 0; t <= 300; t += 10) s.push({ t, x: 0, y: t < 200 ? t * 0.1 : 20 + (t - 200) * 2 });
  const v = velocity(s, 300);
  assert.ok(Math.abs(v.y - 2) < 0.05, JSON.stringify(v));
  assert.equal(v.x, 0);
});

test('a pause before release gives no inertia', () => {
  const s = [
    { t: 0, x: 0, y: 0 },
    { t: 16, x: 0, y: 40 },
  ];
  assert.deepEqual(velocity(s, 16 + REST + 1), { x: 0, y: 0 });
  assert.ok(velocity(s, 20).y > 2);
});

test('a single sample or no movement gives no speed', () => {
  assert.deepEqual(velocity([], 0), { x: 0, y: 0 });
  assert.deepEqual(velocity([{ t: 5, x: 1, y: 1 }], 5), { x: 0, y: 0 });
});

test('very short windows reach back one sample, speed is capped', () => {
  const s = [
    { t: 0, x: 0, y: 0 },
    { t: SPAN - 5, x: 0, y: 100 },
    { t: SPAN + 1, x: 0, y: 110 },
  ];
  const v = velocity(s, SPAN + 1);
  assert.ok(Math.abs(v.y - 110 / (SPAN + 1)) < 1e-9, JSON.stringify(v));
  assert.equal(
    velocity(
      [
        { t: 0, x: 0, y: 0 },
        { t: 10, x: -1000, y: 0 },
      ],
      10,
    ).x,
    -MAX,
  );
});

// 一直滑到停：返回 { 时间, 距离 }（按 1 ms 一步走，直到速度为 0）。
const slide = (v0) => {
  let v = v0,
    d = 0,
    t = 0;
  while (v > 0 && t < 1e5) {
    const g = glide(v, 1);
    d += g.d;
    v = g.v;
    t++;
  }
  return { t, d };
};

test('glide does not depend on the frame rate, stops for good, and the sign follows the direction', () => {
  // 每帧 16ms 走 100ms，与一次走 100ms 的距离、剩余速度相同。
  const one = glide(2, 100);
  let v = 2,
    d = 0;
  for (let i = 0; i < 6; i++) {
    const g = glide(v, 100 / 6);
    d += g.d;
    v = g.v;
  }
  assert.ok(Math.abs(d - one.d) < 1e-9 && Math.abs(v - one.v) < 1e-12);
  assert.deepEqual(glide(-1, 0), { d: -0, v: -1 });
  // 速度减到 0 就停：再久也不动，没有慢速的尾巴；方向对称。
  const end = glide(1, 1e7);
  assert.equal(end.v, 0);
  assert.deepEqual(glide(-1, 1e7), { d: -end.d, v: -0 });
  assert.equal(glide(0.5, 1e9).d, glide(0.5, 1e5).d);
});

test('light swipes stop fast, harder ones glide longer: the stop time follows the speed (log), distances stay in step', () => {
  const c = FRICTION * TAU,
    stopAt = (v) => TAU * Math.log(1 + v / c),
    far = (v) => TAU * (v - c * Math.log(1 + v / c));
  for (const v of [START, 0.3, 1, 3, KNEE]) {
    const s = slide(v);
    assert.ok(Math.abs(s.t - stopAt(v)) < 2, 'stop time at ' + v + ': ' + s.t);
    assert.ok(Math.abs(s.d - far(v)) < far(v) * 0.01 + 0.5, 'distance at ' + v + ': ' + s.d);
  }
  // 轻轻一滑（起步速度刚过 START、0.3 px/ms）很快停下，不再有近一秒的慢尾巴；中速也比纯指数衰减（到 0.02 约 1.3 s）短得多。
  assert.ok(slide(START).t < 200, String(slide(START).t));
  assert.ok(slide(0.3).t < 250 && slide(0.3).d < 40, JSON.stringify(slide(0.3)));
  assert.ok(slide(1).t < 500, String(slide(1).t));
  // 速度越大停得越晚、滑得越远。
  let prev = { t: 0, d: 0 };
  for (const v of [0.2, 0.5, 1, 2, 4, KNEE, 10, 20, MAX]) {
    const s = slide(v);
    assert.ok(s.t > prev.t && s.d > prev.d, v + ': ' + JSON.stringify([prev, s]));
    prev = s;
  }
});

test('fast flings decay slower: the cap is 32 px/ms and the fastest one glides about 27000px', () => {
  assert.equal(MAX, 32);
  const far = glide(MAX, 1e7).d;
  assert.ok(far > 24000 && far < 28000, String(far));
  // 高速时相对衰减更慢：同样 100ms，MAX 剩下的比例高于 2 px/ms。
  assert.ok(glide(MAX, 100).v / MAX > glide(2, 100).v / 2);
  // 减速度在 KNEE 处连续：刚过 KNEE 与刚低于 KNEE 的 1ms 速度损失几乎相同。
  const above = KNEE + 1e-6 - glide(KNEE + 1e-6, 1).v,
    below = KNEE - 1e-6 - glide(KNEE - 1e-6, 1).v;
  assert.ok(Math.abs(above - below) < 1e-4, [above, below].join());
  // 跨过 KNEE 的一段也与帧率无关；方向对称。
  const one = glide(15, 2000);
  let v = 15,
    d = 0;
  for (let i = 0; i < 120; i++) {
    const g = glide(v, 2000 / 120);
    d += g.d;
    v = g.v;
  }
  assert.ok(Math.abs(d - one.d) < 1e-6 && Math.abs(v - one.v) < 1e-9, [d, one.d, v, one.v].join());
  assert.deepEqual(glide(-15, 300), { d: -glide(15, 300).d, v: -glide(15, 300).v });
});

test('flinging again in the same direction while still gliding adds up, capped', () => {
  assert.equal(stack(3, 4), 7);
  assert.equal(stack(-3, -4), -7);
  assert.equal(stack(25, 10), MAX);
  assert.equal(stack(-25, -10), -MAX);
  // 反方向、没有滑行、新的一甩太慢（不滑行）：只按新速度
  assert.equal(stack(3, -4), -4);
  assert.equal(stack(0, 4), 4);
  assert.equal(stack(3, START / 2), START / 2);
});

test('resampling the pointer path to the frame time: even steps at any report rate, the last position once it stops', () => {
  // 125Hz 的鼠标匀速移动（每 8ms 一个采样、每毫秒 0.3 像素），60Hz 的帧：每帧收到 2 或 3 个采样
  const path = [];
  for (let t = 0; t <= 400; t += 8) path.push({ t, x: 0, y: 500 - t * 0.3 });
  const naive = [],
    even = [];
  let last = null,
    prev = null;
  for (let f = 1; f <= 20; f++) {
    const time = f * (1000 / 60) + 3, // 帧开始时已收到的采样
      seen = path.filter((s) => s.t <= time),
      p = resample(seen, time),
      raw = seen.at(-1);
    if (prev) {
      naive.push(+(last.y - raw.y).toFixed(3));
      even.push(+(prev.y - p.y).toFixed(3));
    }
    last = raw;
    prev = p;
  }
  assert.ok(new Set(naive).size > 1, 'Taking the latest sample gives uneven steps: ' + naive);
  assert.ok(
    even.every((d) => Math.abs(d - 5) < 1e-6),
    'Resampled steps are even (5 px a frame): ' + even,
  );
  // 指针停下：追到最后的位置，总位移不变
  const end = path.at(-1);
  assert.deepEqual(resample(path, end.t + 8), end, 'One sample interval later: the last position');
  assert.deepEqual(resample(path, end.t + 500), end);
  // 滞后不超过 LAG_MAX：采样稀疏（慢慢拖）时也只往前看这么多
  const slow = [
    { t: 0, x: 0, y: 0 },
    { t: 40, x: 0, y: 1 },
    { t: 80, x: 0, y: 2 },
  ];
  assert.deepEqual(resample(slow, 80 + LAG_MAX), slow[2]);
  const mid = resample(slow, 80);
  assert.ok(mid.y > 1 && mid.y < 2, 'Between the last two samples: ' + mid.y);
  // 回报率高的鼠标：几乎不滞后
  const quick = [];
  for (let t = 0; t <= 50; t++) quick.push({ t, x: t, y: 0 });
  assert.ok(Math.abs(resample(quick, 50).x - 49) < 1e-9, 'One millisecond behind at 1000Hz');
  // 只有一个采样、时间相同的采样
  assert.deepEqual(resample([{ t: 5, x: 1, y: 2 }], 30), { t: 5, x: 1, y: 2 });
  assert.deepEqual(
    resample(
      [
        { t: 5, x: 1, y: 2 },
        { t: 5, x: 3, y: 4 },
      ],
      5,
    ),
    { t: 5, x: 3, y: 4 },
  );
});
