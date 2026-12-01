import test from 'node:test';
import assert from 'node:assert/strict';
import {
  entry,
  listRows,
  pinResize,
  pinMode,
  pinParts,
  PINS,
  deckRect,
  backRect,
  fitRect,
  screenArea,
  maximized,
  sameRect,
  FRAME,
  FRAME_MIN,
  sideWidth,
  docks,
  sideRoom,
  SIDE,
  SIDE_MIN,
  SIDE_MAX,
  lastState,
  usableRect,
  restoreRect,
} from '../../src/core/deck.mjs';

test('入口：已在播放器模式再按即退出；否则视频、音频成为当前曲目并进入，图片或没有文件只进入', () => {
  assert.equal(entry({ on: false, kind: 'video' }), 'play');
  assert.equal(entry({ on: false, kind: 'audio' }), 'play');
  assert.equal(entry({ on: true, kind: 'video' }), 'exit', 'Again: exit');
  assert.equal(entry({ on: true, kind: 'image' }), 'exit');
  assert.equal(entry({ on: false, kind: 'image' }), 'enter', 'An image only enters');
  assert.equal(entry({ on: false }), 'enter', 'No file');
  assert.equal(entry({ on: true }), 'exit');
  assert.equal(entry(), 'enter');
});

test('播放列表的行：跨多本书时每段连续的同一本书前有一行书名小标题，只有一本书时没有', () => {
  const it = (book, name) => ({ book, name });
  const one = [it('A', 1), it('A', 2)];
  assert.deepEqual(
    listRows(one),
    {
      rows: [
        { item: one[0], i: 0 },
        { item: one[1], i: 1 },
      ],
      at: [0, 1],
    },
    'One book',
  );
  const mix = [it('A', 1), it('A', 2), it('B', 1), it('A', 3)];
  const r = listRows(mix);
  assert.deepEqual(
    r.rows.map((x) => (x.head ? 'h:' + x.head : x.i)),
    ['h:A', 0, 1, 'h:B', 2, 'h:A', 3],
    'A heading before every run of one book',
  );
  assert.deepEqual(r.at, [1, 2, 4, 6]);
  assert.deepEqual(listRows([]), { rows: [], at: [] });
  // 没有折叠行：每一项都有自己的一行。
  assert.deepEqual(
    listRows([it('A', 1), it('A', 2), it('A', 3), it('B', 1)]).rows.map((x) => (x.head ? 'h:' + x.head : x.i)),
    ['h:A', 0, 1, 2, 'h:B', 3],
    'Every item has its own row',
  );
});

test('「固定」三段：底部固定（默认）→ 底部和播放列表固定 → 全部隐藏，循环切换', () => {
  assert.deepEqual(PINS, ['bar', 'all', 'none']);
  for (const v of [null, undefined, 'x', 0, {}, true, false])
    assert.equal(pinMode(v), 'bar', 'Default for ' + String(v));
  assert.equal(pinMode('none'), 'none');
  assert.equal(pinMode('all'), 'all');
  assert.deepEqual(pinParts('bar'), { dock: true, list: false });
  assert.deepEqual(pinParts('all'), { dock: true, list: true });
  assert.deepEqual(pinParts('none'), { dock: false, list: false });
});

test('切换固定时窗口尺寸的变化：任意两段之间内容区保持不变，列表只在会停靠时计入宽度', () => {
  const o = { side: 220, dock: 112, stageMin: 200 };
  assert.deepEqual(
    pinResize({ from: 'none', to: 'all', width: 480, ...o }),
    { dw: 220, dh: 112 },
    'All hidden → both pinned',
  );
  assert.deepEqual(
    pinResize({ from: 'all', to: 'none', width: 700, ...o }),
    { dw: -220, dh: -112 },
    'Both pinned → all hidden gives it back',
  );
  assert.deepEqual(
    pinResize({ from: 'bar', to: 'all', width: 480, ...o }),
    { dw: 220, dh: 0 },
    'Controls pinned → the list docks too: only the width grows',
  );
  assert.deepEqual(
    pinResize({ from: 'none', to: 'bar', width: 480, ...o }),
    { dw: 0, dh: 112 },
    'All hidden → controls pinned: only the height grows',
  );
  assert.deepEqual(pinResize({ from: 'bar', to: 'none', width: 480, ...o }), { dw: 0, dh: -112 });
  assert.deepEqual(pinResize({ from: 'all', to: 'bar', width: 700, ...o }), { dw: -220, dh: 0 });
  assert.deepEqual(pinResize({ from: 'bar', to: 'bar', width: 480, ...o }), { dw: 0, dh: 0 });
  assert.deepEqual(
    pinResize({ from: 'none', to: 'all', width: 150, side: 220, dock: 76, stageMin: 200 }),
    { dw: 0, dh: 76 },
    'Still too narrow to dock: the list floats, the width stays',
  );
  assert.deepEqual(
    pinResize({ from: 'all', to: 'none', width: 360, ...o }),
    { dw: 0, dh: -112 },
    'The list was floating: only the height changes',
  );
  assert.equal(
    pinResize({ from: 'bar', to: 'all', width: 200, side: 220, dock: 0, stageMin: 200 }).dw,
    220,
    'Exactly wide enough',
  );
  assert.equal(pinResize({ from: 'bar', to: 'all', width: 480 }).dw, SIDE, 'Defaults');
  assert.deepEqual(
    pinResize({ from: 'none', to: 'all', width: 300, side: 320, dock: 100 }),
    { dw: 320, dh: 100 },
    'A wider list counts with its own width',
  );
  assert.equal(
    pinResize({ from: 'all', to: 'bar', width: 500, side: 320, dock: 100 }).dw,
    0,
    'Too narrow for a wide list',
  );
});

test('窗口外框：没有记录时 480×540，进入、退出时中心不动，夹在可用区域内，退出时还原进入前的大小', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 },
    cur = { x: 100, y: 80, width: 1280, height: 800 },
    first = { x: 500, y: 210, width: 480, height: 540 };
  assert.deepEqual(FRAME, { width: 480, height: 540 });
  assert.deepEqual(deckRect(null, cur, area), first, 'Nothing saved: default size, same centre');
  for (const bad of ['x', 5, {}, { width: 'a', height: 300 }])
    assert.deepEqual(deckRect(bad, cur, area), first, 'Bad: ' + JSON.stringify(bad));
  assert.deepEqual(
    deckRect({ x: 20, y: 30, width: 600, height: 400 }, cur, area),
    { x: 440, y: 280, width: 600, height: 400 },
    'Only the saved size is used',
  );
  assert.deepEqual(
    deckRect(null, { x: 1800, y: 1000, width: 800, height: 600 }, area),
    { x: 1440, y: 500, width: 480, height: 540 },
    'Kept inside the screen',
  );
  assert.deepEqual(deckRect({ width: 5000, height: 3000 }, cur, area), { ...area }, 'Never larger than the screen');
  assert.deepEqual(
    deckRect({ width: 10, height: 10 }, cur, area),
    { x: 640, y: 405, ...FRAME_MIN },
    'Not below the minimum',
  );
  assert.deepEqual(
    deckRect(null, { x: 2000, y: 5, width: 880, height: 640 }, { x: 1920, y: 0, width: 1280, height: 720 }),
    { x: 2200, y: 55, width: 480, height: 540 },
    'A second screen to the right',
  );
  assert.deepEqual(deckRect(null, cur), first, 'No screen information');
  assert.deepEqual(fitRect({ x: 1.4, y: 2.6, width: 300.4, height: 200.5 }), { x: 1, y: 3, width: 300, height: 201 });
  const odd = { x: 101, y: 81, width: 1281, height: 801 };
  assert.deepEqual(backRect(odd, deckRect(null, odd, area), area), odd, 'A round trip does not drift');
  assert.deepEqual(
    backRect(cur, { x: 900, y: 300, width: 480, height: 540 }, area),
    { x: 500, y: 170, width: 1280, height: 800 },
    'The player was moved: centred on where it is now',
  );
  assert.equal(backRect(null, first, area), null);
  assert.equal(backRect({ x: 1, y: 2, width: 0, height: 5 }, first, area), null, 'A broken record');
  assert.equal(backRect('x', first), null);
  assert.deepEqual(screenArea({ availWidth: 1920, availHeight: 1040, availLeft: -1920, availTop: 0 }), {
    x: -1920,
    y: 0,
    width: 1920,
    height: 1040,
  });
  assert.deepEqual(screenArea({ availWidth: 800, availHeight: 600 }), { x: 0, y: 0, width: 800, height: 600 });
  assert.equal(screenArea({}), null);
  assert.equal(screenArea(null), null);
  assert.ok(
    maximized({ x: 0, y: 0, width: 1920, height: 1040 }, area) &&
      maximized({ x: -8, y: -8, width: 1916, height: 1036 }, area),
  );
  assert.ok(!maximized(cur, area) && !maximized(cur, null));
  assert.ok(sameRect(cur, { ...cur }) && !sameRect(cur, { ...cur, x: 1 }) && !sameRect(null, cur));
});

test('列表宽度：夹在上下限之内，内容区留够宽度才停靠，拖动的上限', () => {
  assert.equal(sideWidth(undefined), SIDE);
  assert.equal(sideWidth('x'), SIDE);
  assert.equal(sideWidth(null), SIDE);
  assert.equal(sideWidth(10), SIDE_MIN);
  assert.equal(sideWidth(9999), SIDE_MAX);
  assert.equal(sideWidth(250.6), 251);
  assert.equal(sideWidth('300'), 300);
  assert.ok(docks(420, 220));
  assert.ok(!docks(419, 220));
  assert.ok(docks(520, 320) && !docks(500, 320));
  assert.equal(docks(SIDE + 200), true, 'Defaults');
  assert.equal(sideRoom(500, true), 300, 'Docked: the content keeps its minimum');
  assert.equal(sideRoom(900, true), SIDE_MAX);
  assert.equal(sideRoom(300, true), SIDE_MIN, 'Never below the minimum');
  assert.equal(sideRoom(300, false), 300, 'Floating: up to the panel width');
});

test('关掉时的样子：记录读回来、最小化的外框不记、浏览器没恢复好时才改窗口', () => {
  const frame = { x: 100, y: 80, width: 480, height: 540 },
    area = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.equal(lastState(null), null);
  assert.equal(lastState('deck'), null);
  assert.deepEqual(lastState({ before: null, frame: { ...frame, extra: 1 } }), { before: null, frame });
  assert.deepEqual(lastState({ before: frame, frame: { x: 1 } }), { before: frame, frame: null });
  assert.equal(usableRect(frame), true);
  assert.equal(usableRect({ x: -32000, y: -32000, width: 160, height: 28 }), false, 'minimized on Windows');
  assert.equal(usableRect({ x: -1920, y: 10, width: 480, height: 540 }), true, 'a screen on the left');
  assert.equal(restoreRect(null, frame, area), null);
  assert.equal(restoreRect(frame, { ...frame, x: 101 }, area), null, 'already restored by the browser');
  assert.deepEqual(restoreRect(frame, { x: 0, y: 0, width: 1200, height: 800 }, area), frame);
  assert.deepEqual(restoreRect({ ...frame, x: 5000 }, { ...frame, width: 900 }, area), { ...frame, x: 1440 });
});
