// 老音轨兜底的控制流程（media/audiofix.ts）：依赖都用替身，重点是时序——探测 / 加载模块 / 打开输入期间用户暂停、定位、换源、卸载，
// 旧任务的结果一律丢弃（关掉自己打开的引擎），绝不接到已卸载的播放器上；普通视频一律不加载任何模块。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFix } from '../../src/media/audiofix.ts';

const defer = () => {
  const d = {};
  d.promise = new Promise((res, rej) => ((d.resolve = res), (d.reject = rej)));
  return d;
};
const tick = () => new Promise((r) => setTimeout(r, 0));
function fakeEl(o = {}) {
  const el = new EventTarget();
  Object.assign(
    el,
    { currentTime: 0, playbackRate: 1, paused: false, seeking: false, ended: false, readyState: 4, muted: false },
    o,
  );
  el.fire = (type) => el.dispatchEvent(new Event(type));
  return el;
}
function fakeEngine() {
  const e = {
    started: 0,
    stopped: 0,
    closed: 0,
    on: false,
    gains: [],
    a: null,
    start() {
      e.started++;
      e.on = true;
      e.a = { media: this.el.currentTime, ctx: 0, rate: this.el.playbackRate };
    },
    stop() {
      e.stopped++;
      e.on = false;
      e.a = null;
    },
    running: () => e.on,
    anchor: () => e.a,
    clock: () => 0,
    gain: (v) => e.gains.push(v),
    close() {
      e.closed++;
      e.on = false;
    },
  };
  return e;
}
function setup(o = {}) {
  const log = { probe: 0, prepare: [], open: 0, saved: 0, engines: [] },
    gate = { probe: null, prepare: null, open: null };
  let volume = 1,
    muted = false;
  const deps = {
    async probe(p) {
      log.probe++;
      return gate.probe ? gate.probe.promise : 'codec' in o ? o.codec : 'ac3';
    },
    async prepare(codec) {
      log.prepare.push(codec);
      if (gate.prepare) return gate.prepare.promise;
      return o.native ? null : {};
    },
    async open(p, prepared, hooks) {
      log.open++;
      if (gate.open) await gate.open.promise;
      const e = fakeEngine();
      e.el = p.el;
      e.hooks = hooks;
      log.engines.push(e);
      return e;
    },
    save: () => log.saved++,
    gain: () => (muted ? 0 : volume),
    muted: () => muted,
  };
  const fix = createFix(deps);
  const player = (name = 'a.mkv', el = fakeEl(), extra = {}) => ({
    el,
    kind: 'video',
    page: { name },
    res: { name, mime: '' },
    stamp: '1:2',
    ...extra,
  });
  return {
    fix,
    log,
    gate,
    player,
    setVolume: (v, m = false) => ((volume = v), (muted = m)),
  };
}

test('无音轨 / AAC / Opus：只探测一次，不加载任何模块、不静音、不建引擎；记下编码名，再次挂源直接用记录', async () => {
  for (const codec of ['none', 'aac', 'opus']) {
    const t = setup({ codec }),
      p = t.player();
    t.fix.meta(p);
    await tick();
    assert.equal(t.log.probe, 1, codec);
    assert.deepEqual(t.log.prepare, [], codec + ': no module loaded');
    assert.equal(t.log.open, 0);
    assert.equal(p.el.muted, false);
    assert.equal(p.page.ac, '1:2=' + codec);
    assert.equal(t.log.saved, 1);
    t.fix.meta(p); // 再次挂源：记录有效，不再探测
    await tick();
    assert.equal(t.log.probe, 1);
    assert.deepEqual(t.log.prepare, []);
    assert.equal(t.log.saved, 1);
  }
});
test('WebM、非常见容器、非视频：不探测', async () => {
  const t = setup();
  for (const p of [
    t.player('a.webm'),
    t.player('a.avi'),
    t.player('a.mkv', fakeEl(), { res: { name: 'a.mkv', mime: 'video/webm' } }),
    t.player('a.mkv', fakeEl(), { kind: 'audio' }),
    t.player('a.mkv', fakeEl(), { res: null }),
  ])
    t.fix.meta(p);
  await tick();
  assert.equal(t.log.probe, 0);
});
test('记录是兜底候选：不再探测，直接加载解码器；记录的 stamp 与文件不符（文件变了）则重新探测', async () => {
  const t = setup({ codec: 'aac' }),
    p = t.player();
  p.page.ac = '1:2=dts';
  t.fix.meta(p);
  await tick();
  assert.equal(t.log.probe, 0);
  assert.deepEqual(t.log.prepare, ['dts']);
  const q = t.player('b.mkv');
  q.page.ac = '9:9=dts';
  t.fix.meta(q);
  await tick();
  assert.equal(t.log.probe, 1, '文件变了重新探测');
  assert.equal(q.page.ac, '1:2=aac');
});
test('命中兜底：在播就接入，<video> 静音、引擎按视频当下的时间开始；暂停停声、继续再开始；卸载关引擎并恢复静音状态', async () => {
  const t = setup(),
    p = t.player('a.mkv', fakeEl({ currentTime: 7 }));
  t.fix.meta(p);
  await tick();
  const [e] = t.log.engines;
  assert.deepEqual(t.log.prepare, ['ac3']);
  assert.equal(e.started, 1);
  assert.equal(p.el.muted, true);
  assert.deepEqual(e.gains, [1]);
  p.el.paused = true;
  p.el.fire('pause');
  assert.equal(e.on, false);
  p.el.paused = false;
  p.el.currentTime = 12;
  p.el.fire('play');
  assert.equal(e.on, true);
  assert.equal(e.a.media, 12);
  p.el.seeking = true;
  p.el.fire('seeking');
  assert.equal(e.on, false, '定位中不出声');
  p.el.seeking = false;
  p.el.fire('seeked');
  assert.equal(e.on, true);
  p.el.playbackRate = 2;
  p.el.fire('ratechange');
  assert.equal(e.a.rate, 2, '变速重新对齐');
  p.el.muted = false;
  p.el.fire('volumechange');
  assert.equal(p.el.muted, true, '<video> 保持静音');
  t.fix.release(p);
  assert.equal(e.closed, 1);
  assert.equal(p.el.muted, false, '恢复静音状态');
  p.el.fire('play');
  assert.equal(e.started >= 1 && e.on, false, '卸载后不再响应');
});
test('统一音量与静音经增益同步到引擎；卸载时 <video> 恢复成统一静音状态', async () => {
  const t = setup(),
    p = t.player();
  t.fix.meta(p);
  await tick();
  const [e] = t.log.engines;
  t.setVolume(0.4);
  t.fix.volume();
  t.setVolume(0.4, true);
  t.fix.volume();
  assert.deepEqual(e.gains.slice(-2), [0.4, 0]);
  t.fix.release(p);
  assert.equal(p.el.muted, true, '统一静音时卸载后 <video> 保持静音');
});
test('本机能直接解（prepare 返回 null）：不开引擎，不静音', async () => {
  const t = setup({ native: true }),
    p = t.player();
  t.fix.meta(p);
  await tick();
  assert.equal(t.log.open, 0);
  assert.equal(p.el.muted, false);
});
test('探测期间卸载 / 换源：结果丢弃，不加载模块、不写页记录', async () => {
  const t = setup();
  t.gate.probe = defer();
  const p = t.player();
  t.fix.meta(p);
  await tick();
  t.fix.release(p);
  t.gate.probe.resolve('ac3');
  await tick();
  assert.deepEqual(t.log.prepare, []);
  assert.equal(p.page.ac, undefined);
  assert.equal(t.log.saved, 0);
  // 换源：meta 再次到来视为新一轮，旧一轮的结果同样丢弃
  const t2 = setup();
  t2.gate.probe = defer();
  const q = t2.player();
  t2.fix.meta(q);
  await tick();
  const first = t2.gate.probe;
  t2.gate.probe = null;
  t2.fix.meta(q);
  await tick();
  first.resolve('dts');
  await tick();
  assert.deepEqual(t2.log.prepare, ['ac3'], '只有新一轮在加载');
  assert.equal(t2.log.engines.length, 1);
});
test('加载模块期间卸载：丢弃，不打开输入', async () => {
  const t = setup();
  t.gate.prepare = defer();
  const p = t.player();
  t.fix.meta(p);
  await tick();
  assert.deepEqual(t.log.prepare, ['ac3']);
  t.fix.release(p);
  t.gate.prepare.resolve({});
  await tick();
  assert.equal(t.log.open, 0);
});
test('打开输入期间卸载：引擎建好后立即关掉，不接到已卸载的播放器上', async () => {
  const t = setup();
  t.gate.open = defer();
  const p = t.player();
  t.fix.meta(p);
  await tick();
  t.fix.release(p);
  t.gate.open.resolve();
  await tick();
  const [e] = t.log.engines;
  assert.equal(e.closed, 1);
  assert.equal(e.started, 0);
  assert.equal(p.el.muted, false);
  p.el.fire('play');
  assert.equal(e.started, 0, '没有挂监听');
});
test('加载期间视频暂停 / 定位：就绪后按当下的状态接入（暂停不出声，继续后从新位置出声），不阻塞起播', async () => {
  const t = setup();
  t.gate.prepare = defer();
  const p = t.player('a.mkv', fakeEl({ currentTime: 1 }));
  t.fix.meta(p);
  await tick();
  p.el.paused = true;
  p.el.currentTime = 40;
  t.gate.prepare.resolve({});
  await tick();
  const [e] = t.log.engines;
  assert.equal(e.started, 0, '暂停着：不出声');
  assert.equal(p.el.muted, false, '也不静音：没接管就不动 <video>');
  p.el.paused = false;
  p.el.fire('play');
  assert.equal(e.started, 1);
  assert.equal(e.a.media, 40, '从当前位置接入');
  const t2 = setup();
  t2.gate.open = defer();
  const q = t2.player('a.mkv', fakeEl({ seeking: true }));
  t2.fix.meta(q);
  await tick();
  t2.gate.open.resolve();
  await tick();
  assert.equal(t2.log.engines[0].started, 0, '定位中不出声');
  q.el.seeking = false;
  q.el.fire('seeked');
  assert.equal(t2.log.engines[0].started, 1);
});
test('<video> 自己解出了声音（webkitAudioDecodedByteCount 增长）：撤掉兜底、取消静音，之后不再接入', async () => {
  const t = setup(),
    p = t.player();
  t.fix.meta(p);
  await tick();
  const [e] = t.log.engines;
  assert.equal(p.el.muted, true);
  p.el.webkitAudioDecodedByteCount = 4096;
  p.el.fire('timeupdate');
  assert.equal(e.closed, 1);
  assert.equal(p.el.muted, false);
  t.fix.meta(p); // 同一页再挂源：本次会话不再兜底
  await tick();
  assert.equal(t.log.engines.length, 1);
});
test('失败静默退回：探测读不出（本次会话不重试，也不记录）、打开失败、引擎中途报错（取消静音）', async () => {
  const t = setup({ codec: null }),
    p = t.player();
  t.fix.meta(p);
  await tick();
  t.fix.meta(p);
  await tick();
  assert.equal(t.log.probe, 1, '读不出的不反复试');
  assert.equal(p.page.ac, undefined);
  const t2 = setup(),
    q = t2.player();
  q.page.ac = '1:2=ac3';
  t2.fix.meta(q);
  await tick();
  const [e] = t2.log.engines;
  assert.equal(q.el.muted, true);
  e.hooks.fail(new Error('decode'));
  assert.equal(e.closed, 1);
  assert.equal(q.el.muted, false);
  const t3 = setup();
  t3.gate.prepare = defer();
  const r = t3.player();
  t3.fix.meta(r);
  await tick();
  t3.gate.prepare.reject(new Error('offline'));
  await tick();
  assert.equal(t3.log.open, 0);
  assert.equal(r.el.muted, false);
});
