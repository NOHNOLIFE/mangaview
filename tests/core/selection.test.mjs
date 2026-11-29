// 当前曲目（选中媒体）与阅读焦点的规则（src/core/selection.mjs）：成为当前曲目、保持、取消，阅读焦点、空格，以及当前文件与书签作用的对象。
import test from 'node:test';
import assert from 'node:assert/strict';
import { PICKS, selectAfter, focusAt, spaceAction, fileTarget, markTarget } from '../../src/core/selection.mjs';

const a = { id: 'a' },
  b = { id: 'b' };

test('点击画面 / 播放键、开始播放、上一个 / 下一个媒体切到：成为当前曲目；书签跳转不算', () => {
  assert.deepEqual([...PICKS].sort(), ['play', 'press', 'switch']);
  assert.equal(selectAfter(a, { type: 'goto', player: b }), a, 'A bookmark jump keeps the track');
  assert.equal(selectAfter(null, { type: 'goto', player: b }), null);
  for (const type of PICKS) {
    assert.equal(selectAfter(null, { type, player: a }), a, type);
    assert.equal(selectAfter(a, { type, player: b }), b, type + '：选中别的媒体即取消原来的（一个窗口最多一个）');
  }
});

test('暂停后仍是当前曲目；未知事件不变', () => {
  assert.equal(selectAfter(a, { type: 'pause', player: a }), a);
  assert.equal(selectAfter(a, { type: 'whatever' }), a);
  assert.equal(selectAfter(null, { type: 'pause', player: a }), null);
});

test('后台播放：离开视窗、切书都不取消', () => {
  assert.equal(selectAfter(a, { type: 'view', inView: true, full: false }), a);
  assert.equal(selectAfter(a, { type: 'view', inView: false, full: false }), a);
  assert.equal(selectAfter(a, { type: 'book' }), a);
  assert.equal(selectAfter(null, { type: 'view', inView: false }), null);
  assert.equal(selectAfter(null, { type: 'book' }), null);
});

test('自动播放开始、用户尚未接手的：中线离开视窗（全屏中的除外）或切书即取消', () => {
  assert.equal(selectAfter(a, { type: 'view', auto: true, inView: true, full: false }), a);
  assert.equal(selectAfter(a, { type: 'view', auto: true, inView: false, full: false }), null);
  assert.equal(selectAfter(a, { type: 'view', auto: true, inView: false, full: true }), a);
  assert.equal(selectAfter(a, { type: 'book', auto: true }), null);
});

test('「停止」、播放器被释放或打不开时取消；释放的是别的播放器时不变', () => {
  assert.equal(selectAfter(a, { type: 'stop' }), null);
  assert.equal(selectAfter(a, { type: 'gone', player: a }), null);
  assert.equal(selectAfter(a, { type: 'gone', player: b }), a);
});

test('当前文件：有当前曲目时就是它（播放或暂停、在不在视窗里、在不在本书都一样），没有时是阅读焦点所在的页', () => {
  const page = { name: '01.jpg' };
  assert.equal(
    fileTarget(a, page),
    a,
    'A track, playing or paused, in view or not, in this book or another: the track',
  );
  assert.equal(fileTarget(a, null), a, 'No centre page: still the track');
  assert.equal(fileTarget(null, page), page, 'No track: the centre page');
  assert.equal(fileTarget(undefined, page), page);
  assert.equal(fileTarget(null, null), null);
  assert.equal(fileTarget(undefined, undefined), null);
});

test('书签作用的对象：当前曲目在本书且中线在视窗内时是它，否则阅读焦点所在的页', () => {
  const center = { name: '01.jpg' };
  assert.equal(markTarget(a, { inBook: true, inView: true }, center), a);
  assert.equal(markTarget(a, { inBook: true, inView: false }, center), center, 'Scrolled away: the centre page');
  assert.equal(markTarget(a, { inBook: false, inView: false }, center), center, 'In another book: the centre page');
  assert.equal(markTarget(null, {}, center), center);
  assert.equal(markTarget(a, { inBook: true, inView: false }), null);
});

test('阅读焦点：落焦后视窗没有动就保持落焦的页，动过即为视窗中线所在的页', () => {
  const land = { i: 0, top: 0, fix: 120 };
  assert.deepEqual(focusAt(null, { top: 500, fixed: 120 }, 4), { i: 4, land: null }, 'No landing: the centre page');
  assert.deepEqual(
    focusAt(land, { top: 0, fixed: 120 }, 1),
    { i: 0, land },
    'At the book head: the landed media, not the centre',
  );
  assert.deepEqual(focusAt(land, { top: 0.4, fixed: 120 }, 1), { i: 0, land }, 'Sub-pixel difference: still in place');
  assert.deepEqual(focusAt(land, { top: 30, fixed: 120 }, 1), { i: 1, land: null }, 'Scrolled: the centre page');
  assert.deepEqual(
    focusAt(land, { top: 120, fixed: 120 }, 2),
    { i: 2, land: null },
    'Old correction value: counts as moved',
  );
});

test('阅读焦点：正文重排把位置校正过去不算动，之后以校正后的位置为准', () => {
  const land = { i: 3, top: 900, fix: 0 };
  const r = focusAt(land, { top: 940, fixed: 940 }, 3);
  assert.deepEqual(r, { i: 3, land: { i: 3, top: 940, fix: 940 } });
  assert.deepEqual(focusAt(r.land, { top: 940, fixed: 940 }, 4), { i: 3, land: r.land });
  assert.equal(focusAt(r.land, { top: 1000, fixed: 940 }, 4).i, 4, 'Moved after the correction');
});

test('空格：运行中 / Shift 切换自动滚动，焦点能播放即播它，否则当前曲目，否则开始自动滚动', () => {
  assert.equal(spaceAction({ shift: true, playable: true, track: true }), 'toggle');
  assert.equal(spaceAction({ running: true, playable: true, track: true }), 'toggle');
  assert.equal(spaceAction({ playable: true, track: true }), 'focus', 'The focus wins over the track');
  assert.equal(spaceAction({ playable: true }), 'focus');
  assert.equal(spaceAction({ track: true }), 'track', 'Focus on an image / unplayable media: the track');
  assert.equal(spaceAction({}), 'start');
  assert.equal(spaceAction(), 'start');
});

test('a landing made before the slide holds until the slide is over', () => {
  const land = { i: 5, top: 900, fix: 0, until: 1000 };
  assert.deepEqual(focusAt(land, { top: 200, fixed: 0, now: 400 }, 2), { i: 5, land }, 'On the way: the target page');
  assert.deepEqual(focusAt(land, { top: 900, fixed: 0, now: 2000 }, 2), { i: 5, land }, 'Arrived: still in place');
  assert.deepEqual(
    focusAt(land, { top: 200, fixed: 0, now: 2000 }, 2),
    { i: 2, land: null },
    'Never arrived in time: the centre page',
  );
});

test('the reading focus skips folded pages: on a fold row it is the nearest unfolded page after it (else before it)', () => {
  // 第 1–2 页、第 4–5 页各折成一行（共 6 页）。
  const fold = {
    runs: [
      [1, 3],
      [4, 6],
    ],
    n: 6,
  };
  assert.deepEqual(focusAt(null, { top: 0 }, 1, fold), { i: 3, land: null }, 'The centre on a row: the page after it');
  assert.deepEqual(focusAt(null, { top: 0 }, 4, fold), { i: 3, land: null }, 'A row at the end: the page before it');
  assert.deepEqual(focusAt(null, { top: 0 }, 0, fold), { i: 0, land: null }, 'An unfolded page stays');
  const land = { i: 2, top: 300, fix: 0 };
  assert.deepEqual(
    focusAt(land, { top: 300, fixed: 0 }, 1, fold),
    { i: 3, land },
    'A landing on a folded page: its row too',
  );
  assert.deepEqual(
    focusAt(null, { top: 0 }, 0, { runs: [[0, 3]], n: 3 }),
    { i: 0, land: null },
    'Everything folded: the first page of the row',
  );
  assert.deepEqual(focusAt(null, { top: 0 }, 2, null), { i: 2, land: null }, 'No folding');
});
