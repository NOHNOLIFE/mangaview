import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scopeOf,
  SCOPES,
  toggleType,
  typesOf,
  typeOk,
  markedOf,
  passes,
  filtering,
  markKind,
  rangeText,
  mediaOf,
  append,
  nearestOk,
  afterEnd,
  stepTo,
  afterRemove,
  favoritesOf,
  favoriteItems,
  favoriteRuns,
  favoriteCount,
  defaultName,
  remapFavorites,
  runOf,
  runsOf,
  moveItem,
  moveRun,
  groupBooks,
  sortWithin,
  reorderShown,
  timeOrder,
} from '../../src/core/playlist.ts';

test('播放列表的偏好：循环范围（默认列表，不认识的值读作列表）、过滤（类型全不选即不限、只含书签）', () => {
  assert.equal(scopeOf('file'), 'file');
  assert.equal(scopeOf('list'), 'list');
  assert.equal(scopeOf('books'), 'books');
  for (const v of [null, undefined, 'none', 'book', true, 3]) assert.equal(scopeOf(v), 'list', String(v));
  assert.deepEqual(typesOf(['video', 'audio', 'image', 'video']), ['audio', 'video'], 'Known kinds only, fixed order');
  assert.deepEqual(typesOf('audio'), []);
  assert.deepEqual(typesOf(null), []);
  assert.equal(typeOk([], 'audio'), true, 'None chosen: no limit');
  assert.equal(typeOk(['video'], 'audio'), false);
  assert.equal(typeOk(['video'], 'video'), true);
  assert.equal(markedOf(true), true);
  for (const v of [null, 'true', 1, false]) assert.equal(markedOf(v), false, String(v));
  assert.equal(passes({}, 'audio'), true);
  assert.equal(passes({ types: ['video'] }, 'audio', 3), false);
  assert.equal(passes({ marked: true }, 'audio', 0), false, 'Bookmarked only: needs at least one bookmark');
  assert.equal(passes({ marked: true, types: ['audio'] }, 'audio', 1), true);
  assert.equal(filtering({ types: [], marked: false }), false);
  assert.equal(filtering({ types: ['audio'], marked: false }), true);
  assert.equal(filtering({ types: [], marked: true }), true);
});

test('每项的书签情况：没有 / 有书签', () => {
  assert.equal(markKind(undefined), 'none');
  assert.equal(markKind({ n: 0 }), 'none');
  assert.equal(markKind({ n: 2 }), 'mark');
  assert.equal(markKind({ n: 1, start: true, end: true }), 'mark', 'No separate kind for the retired section marks');
});

test('rangeText: the time range after the file name in the play list', () => {
  assert.equal(rangeText({ name: 'a.mp4', d: 300 }), '', 'No range');
  assert.equal(rangeText({ name: 'a.mp4', a: 80, b: 225, d: 300 }), '1:20–3:45');
  assert.equal(rangeText({ name: 'a.mp4', b: 65, d: 300 }), '0:00–1:05', 'No a: from 0:00');
  assert.equal(rangeText({ name: 'a.mp4', a: 80, d: 300 }), '1:20–5:00', 'No b with a known duration: to the end');
  assert.equal(rangeText({ name: 'a.mp4', a: 80 }), '1:20–', 'No b and no duration: the start only');
  assert.equal(rangeText({ name: 'a.mp4', a: 0, b: 300, d: 300 }), '', 'The whole file is no range');
});

test('列表的内容：一本书可播放的视频、音频，按页序；追加时不重复', () => {
  const kinds = ['image', 'video', 'audio', 'image', 'audio', 'video'];
  assert.deepEqual(mediaOf(kinds), [1, 2, 4, 5]);
  assert.deepEqual(
    mediaOf(kinds, (i) => i === 4),
    [1, 2, 5],
    'Unplayable ones are left out',
  );
  assert.deepEqual(mediaOf(['image']), []);
  const key = (x) => x.b + '/' + x.n;
  const list = [
    { b: 'A', n: 1 },
    { b: 'A', n: 2 },
  ];
  const r = append(
    list,
    [
      { b: 'A', n: 2 },
      { b: 'B', n: 1 },
      { b: 'B', n: 1 },
      { b: 'B', n: 3 },
    ],
    key,
  );
  assert.deepEqual(r.list.map(key), ['A/1', 'A/2', 'B/1', 'B/3'], 'Appended at the end in order, without duplicates');
  assert.equal(r.added, 2);
  assert.deepEqual(list.length, 2, 'The original list is not changed');
  assert.equal(append(list, [{ b: 'A', n: 1 }], key).added, 0, 'Everything already there');
});

test('在列表里找可接续的项：跳过被过滤的，位置可以在两项之间', () => {
  const ok = [true, false, true, false, true];
  assert.equal(nearestOk(ok, 0, 1), 2);
  assert.equal(nearestOk(ok, 2, -1), 0);
  assert.equal(nearestOk(ok, 4, 1), null);
  assert.equal(nearestOk(ok, 0, -1), null);
  assert.equal(nearestOk(ok, 1.5, 1), 2, 'Between items 1 and 2');
  assert.equal(nearestOk(ok, 1.5, -1), 0);
  assert.equal(nearestOk(ok, -1, 1), 0, 'From the start');
  assert.equal(nearestOk(ok, ok.length, -1), 4, 'From the end');
});

test('播完之后：单文件重播、列表循环、跨书进入下一本；跳过被过滤的项', () => {
  const ok = [true, true, false, true];
  assert.deepEqual(afterEnd({ scope: 'file', ok, cur: 1 }), { type: 'replay' });
  assert.deepEqual(afterEnd({ scope: 'list', ok, cur: 1 }), { type: 'next', next: 3 }, 'Skips the filtered item');
  assert.deepEqual(afterEnd({ scope: 'list', ok, cur: 3 }), { type: 'next', next: 0 }, 'List loop: back to the first');
  assert.deepEqual(
    afterEnd({ scope: 'list', ok, cur: 2 }),
    { type: 'next', next: 3 },
    'A filtered item played by hand',
  );
  assert.deepEqual(afterEnd({ scope: 'list', ok: [false, true], cur: 1 }), { type: 'replay' }, 'Only itself');
  assert.deepEqual(afterEnd({ scope: 'list', ok: [false, false], cur: 0 }), { type: 'stop' }, 'Nothing to play');
  assert.deepEqual(afterEnd({ scope: 'books', ok, cur: 1 }), { type: 'next', next: 3 });
  assert.deepEqual(afterEnd({ scope: 'books', ok, cur: 3 }), { type: 'onward' }, 'Across books: on to the next book');
  assert.deepEqual(afterEnd({ scope: 'books', ok: [], cur: -0.5 }), { type: 'onward' });
  assert.deepEqual(
    afterEnd({ scope: 'list', ok, cur: 1.5 }),
    { type: 'next', next: 3 },
    'Not in the list: what follows it',
  );
});

test('上一个 / 下一个：按列表顺序跳过被过滤的项；两端在单文件、列表范围首尾相接，跨书范围进入上一本 / 下一本', () => {
  const ok = [true, false, true, true, false];
  assert.deepEqual(stepTo({ ok, cur: 0, d: 1 }), { type: 'item', i: 2 });
  assert.deepEqual(stepTo({ ok, cur: 2, d: -1 }), { type: 'item', i: 0 });
  assert.deepEqual(stepTo({ ok, cur: 3, d: 1 }), { type: 'item', i: 0 }, 'Wraps around at the end');
  assert.deepEqual(stepTo({ ok, cur: 0, d: -1 }), { type: 'item', i: 3 }, 'Wraps around at the start');
  assert.deepEqual(stepTo({ scope: 'file', ok, cur: 3, d: 1 }), { type: 'item', i: 0 });
  assert.deepEqual(stepTo({ scope: 'books', ok, cur: 3, d: 1 }), { type: 'book' }, 'Across books: the next book');
  assert.deepEqual(stepTo({ scope: 'books', ok, cur: 0, d: -1 }), { type: 'book' }, 'Across books: the previous book');
  assert.deepEqual(stepTo({ scope: 'books', ok, cur: 2, d: 1 }), { type: 'item', i: 3 });
  assert.deepEqual(stepTo({ ok, cur: 1, d: 1 }), { type: 'item', i: 2 }, 'From a filtered item');
  assert.equal(stepTo({ ok: [false, true], cur: 1, d: 1 }), null, 'Only itself');
  assert.equal(stepTo({ ok: [], cur: 0, d: 1 }), null);
});

test('移除当前曲目之后：后面最近的可接续项，后面没有时从头找，都没有为 null', () => {
  // 移除之后的列表：原来的第 2 项被移除。
  assert.equal(afterRemove([true, false, false, true], 2), 3);
  assert.equal(afterRemove([true, false, false], 2), 0, 'Nothing after it: from the start');
  assert.equal(afterRemove([false, false], 1), null, 'Nothing to go on with');
  assert.equal(afterRemove([], 0), null);
});

test('收藏列表：读入时只留格式正确的（旧的逐项格式不再认）；紧凑的段与项互相转换；默认名与已有的重名时加序号', () => {
  assert.deepEqual(favoritesOf(null), []);
  assert.deepEqual(favoritesOf('x'), []);
  assert.deepEqual(
    favoritesOf([
      {
        id: 'a',
        name: 'A',
        runs: [
          { book: 'b1', pages: ['01.wav', '', 3] },
          { book: '', pages: ['x'] },
          null,
          { book: 'b2' },
          { book: 'b3', pages: [] },
        ],
      },
      { id: '', name: 'B', runs: [] },
      { id: 'c', name: 3, runs: [] },
      { id: 'd', name: 'D' },
      { id: 'old', name: 'Old', items: [{ book: 'b1', page: '01.wav' }] },
      null,
      { id: 'e', name: '', runs: [], extra: 1 },
    ]),
    [
      { id: 'a', name: 'A', runs: [{ book: 'b1', pages: ['01.wav'] }] },
      { id: 'e', name: '', runs: [] },
    ],
  );
  const items = [
    { book: 'x', page: '1' },
    { book: 'x', page: '2' },
    { book: 'y', page: '1' },
    { book: 'x', page: '3' },
  ];
  const runs = favoriteRuns(items);
  assert.deepEqual(runs, [
    { book: 'x', pages: ['1', '2'] },
    { book: 'y', pages: ['1'] },
    { book: 'x', pages: ['3'] },
  ]);
  assert.deepEqual(favoriteItems({ runs }), items, 'Runs expand back to the same items in order');
  assert.equal(favoriteCount({ runs }), 4);
  assert.deepEqual(favoriteRuns([]), []);
  assert.equal(defaultName('Alpha', []), 'Alpha');
  assert.equal(defaultName('Alpha', ['Alpha']), 'Alpha (2)');
  assert.equal(defaultName('Alpha', ['Alpha', 'Alpha (2)', 'Beta']), 'Alpha (3)');
});

test('循环范围的读法（不认识的值读作列表），类型开关逐个切换、结果按固定顺序', () => {
  assert.equal(scopeOf('junk'), 'list', 'An unknown value reads as the list');
  assert.deepEqual(SCOPES, ['file', 'list', 'books']);
  assert.deepEqual(toggleType([], 'video'), ['video']);
  assert.deepEqual(toggleType(['video'], 'audio'), ['audio', 'video']);
  assert.deepEqual(toggleType(['audio', 'video'], 'audio'), ['video']);
  assert.deepEqual(toggleType(['video'], 'video'), [], 'Neither: no limit');
  assert.deepEqual(toggleType(null, 'audio'), ['audio']);
});

// 项写成 {book, n}，书是首字母；文字形式「书+序号」：a1 a2 b1 …
const L = (s) => s.split(' ').map((x) => ({ book: x[0], n: x.slice(1) }));
const J = (a) => a.map((x) => x.book + x.n).join(' ');
test('整理顺序：一段的范围，置顶 / 置底只在它所在的一段之内，整本书的一段移到列表两端', () => {
  const list = L('a1 a2 a3 b1 b2 a4');
  assert.deepEqual(runOf(list, 1), [0, 3]);
  assert.deepEqual(runOf(list, 5), [5, 6]);
  assert.equal(runOf(list, 6), null);
  assert.deepEqual(runsOf(list), [
    [0, 3],
    [3, 5],
    [5, 6],
  ]);
  assert.deepEqual(runsOf([]), []);
  assert.equal(J(moveItem(list, 2, 'top')), 'a3 a1 a2 b1 b2 a4');
  assert.equal(J(moveItem(list, 0, 'bottom')), 'a2 a3 a1 b1 b2 a4');
  assert.equal(J(moveItem(list, 3, 'bottom')), 'a1 a2 a3 b2 b1 a4');
  assert.equal(moveItem(list, 0, 'top'), list, 'Already at the top: unchanged');
  assert.equal(moveItem(list, 5, 'bottom'), list, 'A one-item run cannot move');
  assert.equal(J(moveRun(list, 4, 'top')), 'b1 b2 a1 a2 a3 a4');
  assert.equal(J(moveRun(list, 1, 'bottom')), 'b1 b2 a4 a1 a2 a3');
  assert.equal(moveRun(list, 2, 'top'), list);
  assert.equal(moveRun(list, 5, 'bottom'), list);
});
test('整理书籍顺序：同一本书的项归并成连续的一段，段内先后不变；整理文件顺序：只在每本书原来占的位置之间重排', () => {
  const list = L('b2 a3 b1 c1 a1'),
    byBook = (x, y) => (x < y ? -1 : x > y ? 1 : 0),
    byItem = (x, y) => byBook(x.book + x.n, y.book + y.n);
  assert.equal(J(groupBooks(list, byBook)), 'a3 a1 b2 b1 c1');
  assert.equal(J(groupBooks(list, (x, y) => byBook(y, x))), 'c1 b2 b1 a3 a1');
  assert.equal(J(groupBooks(list, () => 0)), 'b2 b1 a3 a1 c1', 'Ties keep the first appearance');
  const grouped = L('a1 a2 b1');
  assert.equal(groupBooks(grouped, byBook), grouped, 'Unchanged: the same array');
  assert.equal(J(sortWithin(list, byItem)), 'b1 a1 b2 c1 a3', 'Each book keeps its places');
  assert.equal(J(sortWithin(list, (x, y) => byItem(y, x))), 'b2 a3 b1 c1 a1');
  assert.equal(sortWithin(grouped, byItem), grouped);
});
test('只重排显示出来的项：不显示的跟在原来它前面的项之后', () => {
  const list = L('x0 a1 x1 a2 b1 x2'),
    shown = (x) => x.book !== 'x',
    rev = (vis) => [...vis].reverse();
  assert.equal(J(reorderShown(list, shown, rev)), 'x0 b1 x2 a2 a1 x1');
  assert.equal(
    reorderShown(list, shown, (v) => v),
    list,
  );
  assert.equal(
    reorderShown(list, shown, (v) => [...v]),
    list,
    'The same order counts as unchanged',
  );
  assert.equal(J(reorderShown(L('a1 a2'), shown, rev)), 'a2 a1');
});

test('按时间整理：时间未知的排在最后，正序从旧到新、反序从新到旧，相同或都未知时按 tie', () => {
  const xs = [{ n: 'b', t: 2 }, { n: 'a', t: NaN }, { n: 'c', t: 1 }, { n: 'd', t: 2 }, { n: 'e' }];
  const tie = (a, b) => a.n.localeCompare(b.n);
  assert.deepEqual(
    [...xs].sort(timeOrder((x) => x.t, false, tie)).map((x) => x.n),
    ['c', 'b', 'd', 'a', 'e'],
  );
  assert.deepEqual(
    [...xs].sort(timeOrder((x) => x.t, true, tie)).map((x) => x.n),
    ['b', 'd', 'c', 'a', 'e'],
  );
});

test('remapFavorites: a deleted book leaves every favorite, renamed pages follow, emptied favorites stay', () => {
  const list = [
    {
      id: 'f1',
      name: 'mix',
      runs: [
        { book: 'A', pages: ['a1', 'a2'] },
        { book: 'B', pages: ['b1'] },
        { book: 'A', pages: ['a3'] },
      ],
    },
    { id: 'f2', name: 'only A', runs: [{ book: 'A', pages: ['a1'] }] },
    { id: 'f3', name: 'only B', runs: [{ book: 'B', pages: ['b1', 'b2'] }], updatedAt: 5 },
  ];
  assert.equal(
    remapFavorites(list, () => undefined),
    null,
    'Nothing to do: null',
  );
  assert.equal(
    remapFavorites(list, (b) => (b === 'C' ? null : undefined)),
    null,
    'A book not in any favorite: null',
  );
  assert.deepEqual(
    remapFavorites(list, (b) => (b === 'B' ? null : undefined)),
    [
      { id: 'f1', name: 'mix', runs: [{ book: 'A', pages: ['a1', 'a2', 'a3'] }] },
      { id: 'f2', name: 'only A', runs: [{ book: 'A', pages: ['a1'] }] },
      { id: 'f3', name: 'only B', runs: [], updatedAt: 5 },
    ],
    'Deleting B: its items go, the runs of A around them merge, the favorite left empty stays (empty)',
  );
  const same = remapFavorites(list, (b) => (b === 'A' ? null : undefined));
  assert.deepEqual(same[0], { id: 'f1', name: 'mix', runs: [{ book: 'B', pages: ['b1'] }] }, 'Deleting A');
  assert.deepEqual(
    same.map((f) => f.id),
    ['f1', 'f2', 'f3'],
  );
  assert.deepEqual(same[1].runs, [], 'A favorite left empty stays');
  assert.equal(same[2], list[2], 'Untouched favorites are kept as they are');
  assert.deepEqual(
    remapFavorites(list, (b) =>
      b === 'A'
        ? new Map([
            ['a1', 'x/a1'],
            ['a2', null],
            ['a3', 'x/a1'],
          ])
        : undefined,
    ),
    [
      {
        id: 'f1',
        name: 'mix',
        runs: [
          { book: 'A', pages: ['x/a1'] },
          { book: 'B', pages: ['b1'] },
        ],
      },
      { id: 'f2', name: 'only A', runs: [{ book: 'A', pages: ['x/a1'] }] },
      list[2],
    ],
    'Renaming: mapped to null goes, duplicates after renaming keep the first',
  );
  assert.deepEqual(
    remapFavorites(list, (b) => (b === 'B' ? new Map([['b9', 'zz']]) : undefined)),
    null,
    'Names missing from the map stay',
  );
});
