import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY,
  clean,
  same,
  tagsOf,
  marksOf,
  pagesOf,
  kindsOf,
  rateValue,
  ratingOf,
  rateText,
  rateColor,
  starFill,
  starValue,
  rateKey,
  parts,
  filtering,
  compileFilter,
  normTag,
} from '../../src/shelf/criteria.mjs';

test('筛选条件：旧数据或损坏的数据归一化，页数取非负整数，标签去重去空，类型只留已知的', () => {
  assert.deepEqual(clean(null), EMPTY);
  assert.deepEqual(clean('x'), EMPTY);
  assert.deepEqual(
    clean({ q: 5, min: '3.7', max: -1, tags: [' a ', 'A', '', 7, 'b'], marked: 1, kinds: ['audio', 'pdf', 'image'] }),
    { q: '', min: '3', max: '', rmin: '', rmax: '', tags: ['a', 'b'], marked: true, kinds: ['image', 'audio'] },
  );
});

test('筛选条件比较：忽略关键词首尾空白、标签顺序与大小写', () => {
  const f = (o) => clean({ ...EMPTY, ...o });
  assert.ok(same(f({ q: ' x ', tags: ['A', 'b'] }), f({ q: 'x', tags: ['B', 'a'] })));
  assert.ok(!same(f({ min: '1' }), f({})));
  assert.ok(!same(f({ kinds: ['video'] }), f({})));
  assert.ok(!same(f({ rmin: '6' }), f({})));
  assert.ok(!same(f({ rmax: '6' }), f({ rmax: '6.5' })));
  assert.ok(same(f({ rmin: '6.0' }), f({ rmin: 6 })));
});

test('评分条件：0.5 步进、夹在 1–10，空、非正数、无效为不限；旧预设（没有评分条件）归一化为不限', () => {
  const r = (rmin, rmax) => {
    const x = clean({ rmin, rmax });
    return [x.rmin, x.rmax];
  };
  assert.deepEqual(r('7.3', '8.8'), ['7.5', '9']);
  assert.deepEqual(r('0.3', '12'), ['1', '10']);
  assert.deepEqual(r('', 'x'), ['', '']);
  assert.deepEqual(r('0', '-2'), ['', '']);
  assert.deepEqual(r(true, null), ['', '']);
  assert.deepEqual(r(6, 9.5), ['6', '9.5']);
  const old = clean({ q: 'a', min: '2', tags: ['t'] });
  assert.equal(old.rmin, '');
  assert.equal(old.rmax, '');
  assert.ok(same(old, clean({ ...old, rmin: '', rmax: '' })));
});

test('书的评分：取值按 0.5 取整、1–10，没有或无效即未评分；显示整数不带小数', () => {
  assert.equal(ratingOf({}), null);
  assert.equal(ratingOf({ rating: 'x' }), null);
  assert.equal(ratingOf({ rating: 0 }), null);
  assert.equal(ratingOf({ rating: 7.4 }), 7.5);
  assert.equal(ratingOf({ rating: 0.6 }), 1);
  assert.equal(ratingOf({ rating: 11 }), 10);
  assert.equal(rateValue('8'), 8);
  assert.equal(rateText(7), '7');
  assert.equal(rateText(7.5), '7.5');
  assert.equal(rateText(null), '');
});

test('评分配色：5 分为分界，越低越冷（青 → 蓝），越高越暖（黄 → 橙 → 红）', () => {
  const hue = (v) => +/^hsl\((\d+)/.exec(rateColor(v))[1];
  assert.equal(rateColor(null), '');
  // 冷色：1 分最蓝（色相最大），到 5 分是青色；分数越低色相越大。
  for (let v = 1; v < 5; v += 0.5) assert.ok(hue(v) > hue(v + 0.5), 'colder below ' + v);
  assert.ok(hue(1) >= 220 && hue(1) <= 240, 'blue at 1');
  assert.ok(hue(5) >= 175 && hue(5) <= 195, 'cyan at 5');
  // 暖色：5.5 分是黄色，到 10 分是红色；分数越高色相越小。
  for (let v = 5.5; v < 10; v += 0.5) assert.ok(hue(v) > hue(v + 0.5), 'warmer above ' + v);
  assert.ok(hue(5.5) >= 45 && hue(5.5) <= 60, 'yellow at 5.5');
  assert.ok(hue(8) > 15 && hue(8) < 45, 'orange around 8');
  assert.equal(hue(10), 0, 'red at 10');
});

test('评分的星：每颗左右两半各 0.5 分，最低 1 分；键盘每次 0.5，未评分从 1 分起', () => {
  assert.deepEqual(
    Array.from({ length: 10 }, (_, i) => starFill(7.5, i + 1)),
    [1, 1, 1, 1, 1, 1, 1, 0.5, 0, 0],
  );
  assert.deepEqual(
    Array.from({ length: 10 }, (_, i) => starFill(null, i + 1)),
    Array(10).fill(0),
  );
  assert.equal(starValue(1, true), 1, 'the left half of the first star is still 1');
  assert.equal(starValue(1, false), 1);
  assert.equal(starValue(4, true), 3.5);
  assert.equal(starValue(10, false), 10);
  assert.equal(rateKey(null, 'ArrowRight'), 1);
  assert.equal(rateKey(null, 'ArrowLeft'), 1);
  assert.equal(rateKey(7, 'ArrowRight'), 7.5);
  assert.equal(rateKey(7, 'ArrowLeft'), 6.5);
  assert.equal(rateKey(10, 'ArrowRight'), 10);
  assert.equal(rateKey(1, 'ArrowLeft'), 1);
  assert.equal(rateKey(4, 'Home'), 1);
  assert.equal(rateKey(4, 'End'), 10);
  assert.equal(rateKey(4, 'a'), null);
});

test('书的书签数、页数、页类型：页类型随页表变化重新计算', () => {
  assert.equal(marksOf({ bookmarks: [{}, {}] }), 2);
  assert.equal(pagesOf({ pages: [{}, {}, {}] }), 3);
  assert.deepEqual(tagsOf({ tags: ['a'] }), ['a']);
  const b = { pages: [{ name: '1.jpg' }, { name: 'a.mp4' }] };
  assert.deepEqual([...kindsOf(b)].sort(), ['image', 'video']);
  b.pages.push({ name: 'b.mp3' });
  assert.deepEqual([...kindsOf(b)].sort(), ['audio', 'image', 'video']);
});

test('生效的条件项：每个标签一项，页数、评分、书签、类型各一项；关键词不算在内', () => {
  const f = (o) => clean({ ...EMPTY, ...o });
  assert.deepEqual(parts(f({})), []);
  assert.deepEqual(parts(f({ q: 'x' })), []);
  assert.deepEqual(
    parts(f({ tags: ['a', 'b'], max: '9', rmin: '5', marked: true, kinds: ['video'] })).map((p) => p.type),
    ['tag', 'tag', 'pages', 'rate', 'marked', 'kinds'],
  );
  assert.equal(filtering(f({})), false);
  assert.equal(filtering(f({ q: '  ' })), false);
  assert.equal(filtering(f({ q: 'x' })), true);
  assert.equal(filtering(f({ rmax: '3' })), true);
});

test('按条件匹配书：关键词分词全部包含，#标签前缀，页数、评分、类型、标签、书签', () => {
  const title = (b) => b.name ?? b.title;
  const book = (o) => ({ title: 'T', pages: [{ name: '1.jpg' }], tags: [], bookmarks: [], ...o });
  const test = (f, b) => compileFilter(clean({ ...EMPTY, ...f }))(b, title);
  const b = book({ title: 'Dir', name: 'Blue River', path: 'a/b', tags: ['Action', '冒险'], bookmarks: [{}] });
  assert.equal(test({}, b), true);
  assert.equal(test({ q: 'river blue' }, b), true, 'every word, any order, case-insensitive');
  assert.equal(test({ q: 'river red' }, b), false);
  assert.equal(test({ q: 'dir a/b' }, b), true, 'folder name and path count');
  assert.equal(test({ q: '#act' }, b), true, 'a #word matches the start of a tag');
  assert.equal(test({ q: '#ction' }, b), false);
  assert.equal(test({ q: '#冒 blue' }, b), true);
  assert.equal(test({ tags: ['action'] }, b), true, 'selected tags are exact, ignoring case');
  assert.equal(test({ tags: ['act'] }, b), false);
  assert.equal(test({ tags: ['action', 'nope'] }, b), false, 'all selected tags are needed');
  assert.equal(test({ marked: true }, b), true);
  assert.equal(test({ marked: true }, book({})), false);
  const many = book({ pages: Array.from({ length: 30 }, (_, i) => ({ name: i + '.jpg' })) });
  assert.equal(test({ min: '10', max: '30' }, many), true);
  assert.equal(test({ min: '31' }, many), false);
  assert.equal(test({ max: '29' }, many), false);
  assert.equal(test({ rmin: '6' }, many), false, 'unrated books fail any rating range');
  assert.equal(test({ rmin: '6', rmax: '8' }, { ...many, rating: 7 }), true);
  assert.equal(test({ rmin: '6', rmax: '8' }, { ...many, rating: 9 }), false);
  const av = book({ pages: [{ name: '1.jpg' }, { name: 'a.mp3' }] });
  assert.equal(test({ kinds: ['audio'] }, av), true, 'any of the chosen kinds');
  assert.equal(test({ kinds: ['video', 'audio'] }, book({})), false);
  const merged = book({
    sources: [
      { title: 'Vol 1', path: 'x/v1' },
      { title: 'Vol 2', path: 'x/v2' },
    ],
  });
  assert.equal(test({ q: 'vol 2' }, merged), true, 'each volume of a merged work is searchable');
  assert.equal(test({ q: 'vol 2' }, book({ sources: [{ title: 'Vol 2' }] })), false, 'a single source adds nothing');
  // 搜索文本按书缓存：改了显示名后下一次匹配用新名称。
  const named = book({ name: 'Old' });
  assert.equal(test({ q: 'old' }, named), true);
  named.name = 'Fresh';
  assert.equal(test({ q: 'old' }, named), false);
  assert.equal(test({ q: 'fresh' }, named), true);
});

test('标签归一化按字符串记忆，结果与 norm 一致', () => {
  assert.equal(normTag('Ａction'), normTag('action'));
  assert.equal(normTag('Ａction'), 'action');
});
