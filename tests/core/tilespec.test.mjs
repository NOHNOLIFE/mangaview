import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TIERS,
  EDGES,
  HYST,
  GEOM,
  ITEMS,
  SLOTS,
  tierOf,
  itemsAt,
  slotOf,
  visibleAt,
  rankOf,
  nameOf,
  checkAll,
  contrast,
  parseColor,
  over,
} from '../../src/core/tilespec.mjs';

test('tierOf：按宽度分 s / m / l，阈值 100 与 150', () => {
  assert.deepEqual(
    [75, 99, 100, 149, 150, 400].map((w) => tierOf(w)),
    ['s', 's', 'm', 'm', 'l', 'l'],
  );
  assert.equal(tierOf(0), 's');
  assert.equal(tierOf(NaN, 'l'), 'l', '宽度不可用时保持上一档');
});

test('tierOf：迟滞 ±4px，拖宽 / 拖窄经过阈值不来回切换', () => {
  // 升档要超过阈值 + 迟滞；降档要低于阈值 - 迟滞；之间保持原档。
  assert.equal(tierOf(100, 's'), 's');
  assert.equal(tierOf(100 + HYST - 1, 's'), 's');
  assert.equal(tierOf(100 + HYST, 's'), 'm');
  assert.equal(tierOf(100, 'm'), 'm');
  assert.equal(tierOf(100 - HYST, 'm'), 'm');
  assert.equal(tierOf(100 - HYST - 1, 'm'), 's');
  assert.equal(tierOf(150 + HYST - 1, 'm'), 'm');
  assert.equal(tierOf(150 + HYST, 'm'), 'l');
  assert.equal(tierOf(150 - HYST, 'l'), 'l');
  assert.equal(tierOf(150 - HYST - 1, 'l'), 'm');
  // 一次跨两档也成立。
  assert.equal(tierOf(300, 's'), 'l');
  assert.equal(tierOf(40, 'l'), 's');
  // 在阈值附近来回抖动 ±3px：档位不变。
  let tier = tierOf(98);
  const seen = new Set();
  for (const w of [98, 101, 99, 103, 97, 102, 96, 103]) seen.add((tier = tierOf(w, tier)));
  assert.deepEqual([...seen], ['s']);
  assert.equal(EDGES.m, 100);
  assert.equal(EDGES.l, 150);
});

test('信息项矩阵：每个信息项只有一个槽位，槽位都是已定义的槽位', () => {
  for (const it of Object.values(ITEMS)) {
    assert.ok(SLOTS.includes(it.slot), it.id);
    assert.equal(slotOf(it.id), it.slot);
    assert.ok(it.kinds.length);
  }
  assert.equal(slotOf('count'), 'bl');
  assert.equal(slotOf('virt'), 'br');
  assert.equal(slotOf('pick'), 'tl');
  assert.equal(slotOf('actions'), 'tr');
  assert.equal(slotOf('warn'), 'tr');
  assert.equal(slotOf('progress'), 'pg');
  assert.equal(slotOf('front'), 'el');
  assert.equal(slotOf('fname'), 'nm');
});

test('降级只删不换：S ⊂ M ⊂ L，小档显示的信息项在大档里同样显示（显示方式不降级）', () => {
  for (const it of Object.values(ITEMS)) {
    const [s, m, l] = TIERS.map((t) => rankOf(visibleAt(it.id, t)));
    assert.ok(s <= m && m <= l, it.id + ' s ' + s + ' m ' + m + ' l ' + l);
  }
  for (const kind of ['book', 'page', 'mark', 'fold']) {
    const ids = TIERS.map((t) => itemsAt(kind, t).map((i) => i.id));
    assert.ok(
      ids[0].every((id) => ids[1].includes(id)),
      kind + ' s ⊂ m',
    );
    assert.ok(
      ids[1].every((id) => ids[2].includes(id)),
      kind + ' m ⊂ l',
    );
    // 槽位不随档位变。
    for (const t of TIERS) for (const i of itemsAt(kind, t)) assert.equal(i.slot, slotOf(i.id));
  }
});

test('各实体的静止态预算：除画面外至多 BL / BR / 名称条或异常标记三样', () => {
  const resting = (kind, tier) =>
    itemsAt(kind, tier)
      .filter((i) => i.show === 'on' && !['bk', 'pick', 'progress', 'front', 'warn'].includes(i.id))
      .map((i) => i.slot);
  for (const kind of ['book', 'page', 'mark', 'fold'])
    for (const t of TIERS) assert.ok(new Set(resting(kind, t)).size <= 3, kind + t);
  // S 档没有名称条。
  for (const kind of ['book', 'page', 'mark', 'fold']) assert.ok(!itemsAt(kind, 's').some((i) => i.slot === 'nm'));
  // 常显的名称条在 M 档才有：媒体文件名、已改名的书签。
  assert.deepEqual(
    itemsAt('mark', 'm')
      .filter((i) => i.slot === 'nm')
      .map((i) => i.id),
    ['fname', 'markname'],
  );
});

test('各档尺寸随档位只增不减，名称条 S 档不建', () => {
  const [s, m, l] = TIERS.map((t) => GEOM[t]);
  for (const k of ['m', 'chip', 'icon', 'tick', 'btn', 'btnMax', 'barFont']) assert.ok(s[k] <= m[k] && m[k] <= l[k], k);
  assert.equal(s.bar, 0);
  assert.ok(m.bar > 0 && l.bar >= m.bar && l.bar2 > l.bar);
});

test('名称条的文字规则', () => {
  const v = (info, tier) => nameOf(info, tier);
  // 书：只有 L 档的悬停条；副名 = 页数 · 进度，异常说明取代它（--warn）。
  assert.equal(v({ kind: 'book', title: 'T' }, 'm'), null);
  assert.deepEqual(v({ kind: 'book', title: 'T', pages: '12 页', progress: '42%' }, 'l'), {
    id: 'title',
    main: 'T',
    mid: false,
    icon: null,
    sub: '12 页 · 42%',
    tone: null,
    when: 'hot',
    rows: 2,
  });
  assert.equal(v({ kind: 'book', title: 'T', pages: '12 页', warn: '过期书籍' }, 'l').sub, '过期书籍');
  assert.equal(v({ kind: 'book', title: 'T', pages: '12 页', warn: '过期书籍' }, 'l').tone, 'warn');
  assert.equal(v({ kind: 'book', title: 'T' }, 'l').rows, 1, '没有副名就一行');
  assert.equal(v({ kind: 'book', title: 'T', textCover: true }, 'l'), null, '文字封面不建名称条');
  // 图片页：只有 L 档悬停时，文件名省略中间。
  assert.equal(v({ kind: 'page', av: 'image', file: 'a.jpg' }, 'm'), null);
  assert.deepEqual(v({ kind: 'page', av: 'image', file: 'a.jpg' }, 'l'), {
    id: 'fnameImg',
    main: 'a.jpg',
    mid: true,
    icon: null,
    sub: null,
    tone: null,
    when: 'hot',
    rows: 1,
  });
  // 视频、音频页：M 档起常驻。
  assert.equal(v({ kind: 'page', av: 'video', file: 'v.webm' }, 's'), null);
  assert.equal(v({ kind: 'page', av: 'video', file: 'v.webm' }, 'm').when, 'on');
  assert.equal(v({ kind: 'page', av: 'audio', file: 'a.wav' }, 'l').mid, true);
  // 书签：已改名只放书签名（带书签图标）；未改名的媒体书签放文件名；未改名的图片书签没有条；默认名不显示。
  const named = v({ kind: 'mark', av: 'audio', named: true, name: '副歌', file: 'a.wav' }, 'm');
  assert.deepEqual([named.main, named.icon, named.mid, named.when], ['副歌', 'bookmark', false, 'on']);
  assert.deepEqual(v({ kind: 'mark', av: 'video', named: false, name: '书签1', file: 'v.webm' }, 'm').main, 'v.webm');
  assert.equal(v({ kind: 'mark', av: 'image', named: false, name: '书签1' }, 'l'), null);
  assert.equal(v({ kind: 'mark', av: 'image', named: true, name: '开场' }, 'l').main, '开场');
  assert.equal(v({ kind: 'mark', av: 'image', named: true, name: '开场' }, 's'), null);
  // 折叠块：L 档常显「已折叠」。
  assert.equal(v({ kind: 'fold', caption: '已折叠' }, 'm'), null);
  assert.equal(v({ kind: 'fold', caption: '已折叠' }, 'l').main, '已折叠');
});

test('颜色解析与叠加', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor('rgba(10,10,12,.84)'), { r: 10, g: 10, b: 12, a: 0.84 });
  const c = over('rgba(0,0,0,.5)', '#ffffff');
  assert.ok(Math.abs(c.r - 127.5) < 1e-9 && c.a === 1);
  assert.ok(contrast('#ffffff', '#000000') > 20.9 && contrast('#ffffff', '#000000') < 21.1);
});

test('token 的对比度全部达标（按白页最坏情况）', () => {
  for (const r of checkAll()) assert.ok(r.ok, r.name + ': ' + r.ratio.toFixed(2) + ' < ' + r.min);
  // 强调色环直接放在白页上达不到 3:1，所以环必须带内侧深线（RING.cur.deep）。
  assert.ok(contrast('#ff7a59', '#ffffff') < 3);
});
