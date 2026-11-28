import test from 'node:test';
import assert from 'node:assert/strict';
import { translate } from '../../src/core/lang.mjs';
import { KEYS, ZONES, ROWS, MOUSE, MORE, CATS, twins, pieces, plain } from '../../src/panels/help.mjs';

test('键鼠操作图示：功能键都在显示的键盘局部内，文案四语齐全；长按 / Shift 的标记与说明一致；Delete 是删除这本书的记录（不删原文件）', () => {
  const shown = new Set();
  for (const z of ZONES)
    for (const r of z.rows) {
      if (!r) continue;
      let x = 0;
      for (const [id, w] of ROWS[r]) {
        if (id && Math.min(x + w, z.to) - Math.max(x, z.from) >= 0.25) shown.add(id);
        x += w;
      }
    }
  for (const id of Object.keys(KEYS)) assert.ok(shown.has(id), id + ' 在图示范围内');
  const keys = new Set();
  for (const f of Object.values(KEYS)) keys.add(f.tip);
  for (const m of [...MOUSE.buttons, ...MOUSE.areas]) {
    keys.add(m.label);
    if (m.tip) keys.add(m.tip);
  }
  for (const [, k] of MORE) keys.add(k);
  for (const k of keys) for (const lang of ['en', 'zh', 'ja', 'ko']) assert.ok(translate(k, lang), k + ' ' + lang);
  // 有长按功能的键，说明里恰好一个“长按”强调片段；受 Shift 影响的键，说明里有 Shift 片段；其余键都没有。
  for (const [id, f] of Object.entries(KEYS))
    for (const lang of ['en', 'zh', 'ja', 'ko']) {
      const p = pieces(translate(f.tip, lang));
      assert.equal(p.filter((x) => x[0] === 'hold').length, f.hold ? 1 : 0, id + ' ' + lang + ' hold');
      assert.equal(
        p.some((x) => x[0] === 'shift'),
        !!f.shift,
        id + ' ' + lang + ' Shift',
      );
      assert.equal(p.map((x) => x[1]).join(''), plain(translate(f.tip, lang)), id + ' ' + lang + ' pieces');
    }
  assert.deepEqual(pieces('上一屏，*长按*上一本'), [
    ['', '上一屏，'],
    ['hold', '长按'],
    ['', '上一本'],
  ]);
  const want = {
    en: /Delete this book's record.*files kept/,
    zh: /删除本书记录.*不删原文件/,
    ja: /記録を削除.*元のファイルは残す/,
    ko: /기록 삭제.*원본 파일 유지/,
  };
  for (const [lang, re] of Object.entries(want)) {
    assert.match(translate(KEYS.Delete.tip, lang), re, lang);
    assert.doesNotMatch(translate('hkMoreShelf', lang), /Delete: remove|Delete 移除|Delete で外す|Delete 제거/, lang);
  }
});

test('键位图的功能类别：每个功能键（Shift 键本身除外）都有登记过的类别，类别不超过 6 个且都用上，名称四语齐全；左右手上等价的键类别相同', () => {
  const ids = CATS.map((c) => c.id);
  assert.ok(CATS.length >= 3 && CATS.length <= 6, 'category count');
  assert.equal(new Set(ids).size, ids.length);
  for (const c of CATS)
    for (const lang of ['en', 'zh', 'ja', 'ko']) assert.ok(translate(c.name, lang), c.name + ' ' + lang);
  for (const [id, f] of Object.entries(KEYS)) {
    if (f.mod) assert.equal(f.cat, undefined, id + ' (Shift) has the Shift colour, no category');
    else assert.ok(ids.includes(f.cat), id + ' has a category');
  }
  assert.deepEqual(
    [
      ...new Set(
        Object.values(KEYS)
          .map((f) => f.cat)
          .filter(Boolean),
      ),
    ].sort(),
    [...ids].sort(),
    'every category used',
  );
  // 左右手上等价的键：同一个功能、类别相同，一个在左手区、一个在右手区。
  const side = (id) => {
    const out = new Set();
    for (const z of ZONES)
      for (const r of z.rows) {
        if (!r) continue;
        let x = 0;
        for (const [k, w] of ROWS[r]) {
          if (k === id && Math.min(x + w, z.to) - Math.max(x, z.from) >= 0.25) out.add(z.id);
          x += w;
        }
      }
    return out;
  };
  const pairs = {
    W: 'ArrowUp',
    S: 'ArrowDown',
    A: 'ArrowLeft',
    D: 'ArrowRight',
    F: 'Enter',
    C: '[',
    V: ']',
    Q: ';',
    E: "'",
    ShiftLeft: 'ShiftRight',
  };
  for (const [l, r] of Object.entries(pairs)) {
    assert.deepEqual(twins(l), [r], l + ' pairs with ' + r);
    assert.deepEqual(twins(r), [l], r + ' pairs with ' + l);
    assert.equal(KEYS[l].cat, KEYS[r].cat, l + ' / ' + r + ' same category');
    assert.ok(side(l).has('left') && side(r).has('right'), l + ' left, ' + r + ' right');
  }
  for (const id of Object.keys(KEYS))
    if (!(id in pairs) && !Object.values(pairs).includes(id)) assert.deepEqual(twins(id), [], id);
  // 类别的大致归属
  const cat = (id) => KEYS[id].cat;
  assert.deepEqual(['W', 'A', 'Home', 'PageDown'].map(cat), ['nav', 'nav', 'nav', 'nav']);
  assert.deepEqual(['Space', 'Q', 'Z'].map(cat), ['media', 'media', 'media']);
  assert.deepEqual(['F', 'F2'].map(cat), ['mark', 'mark']);
  assert.deepEqual(['Esc', 'B', 'T', 'C', 'V'].map(cat), ['view', 'view', 'view', 'view', 'view']);
  assert.equal(cat('Delete'), 'del');
});

test("Shift+Q / E / ; / ' 是播放列表的上一个 / 下一个媒体：键位图标出 Shift，说明四语都写上", () => {
  for (const id of ['Q', 'E', ';', "'"]) assert.equal(KEYS[id].shift, true, id);
  const want = { en: /previous media/, zh: /Shift 上一个媒体/, ja: /前のメディア/, ko: /이전 미디어/ };
  for (const [lang, re] of Object.entries(want)) {
    assert.match(translate(KEYS.Q.tip, lang), re, lang);
    assert.match(translate(KEYS.Q.tip, lang), /Shift/);
    assert.match(translate(KEYS.E.tip, lang), /Shift/);
    assert.match(translate('hkTipShift', lang), /Q E ; '/, lang + ": Shift lists Q E ; '");
  }
});
