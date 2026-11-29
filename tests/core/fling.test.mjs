import test from 'node:test';
import assert from 'node:assert/strict';
import { velocity, glide, stack, TAU, KNEE, REST, SPAN, START, MAX, resample, LAG_MAX } from '../../src/core/fling.mjs';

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

test('glide decays exponentially and does not depend on the frame rate', () => {
  const one = glide(2, 100);
  assert.ok(Math.abs(one.v - 2 * Math.exp(-100 / TAU)) < 1e-12);
  // 每帧 16ms 走 100ms，与一次走 100ms 的距离、剩余速度相同。
  let v = 2,
    d = 0;
  for (let i = 0; i < 6; i++) {
    const g = glide(v, 100 / 6);
    d += g.d;
    v = g.v;
  }
  assert.ok(Math.abs(d - one.d) < 1e-9 && Math.abs(v - one.v) < 1e-12);
  // 总距离约为 起步速度 × TAU。
  assert.ok(Math.abs(glide(2, 1e6).d - 2 * TAU) < 1e-6);
  assert.deepEqual(glide(-1, 0), { d: -0, v: -1 });
});

test('fast flings decay slower: the cap is 20 px/ms and the fastest one glides about 12000px', () => {
  assert.equal(MAX, 20);
  const far = glide(MAX, 1e7).d;
  assert.ok(far > 11000 && far < 13000, String(far));
  // 低速段与原来相同（纯指数衰减）；8 px/ms 与原来的上限滑行距离相近（原来约 2600px）。
  assert.ok(Math.abs(glide(KNEE, 1e7).d - KNEE * TAU) < 1e-6);
  assert.ok(Math.abs(glide(8, 1e7).d - 2600) < 200);
  // 高速时相对衰减更慢：同样 100ms，20 px/ms 剩下的比例高于 2 px/ms。
  assert.ok(glide(20, 100).v / 20 > glide(2, 100).v / 2);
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
  assert.equal(stack(15, 10), MAX);
  assert.equal(stack(-15, -10), -MAX);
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
