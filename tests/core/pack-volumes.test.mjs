// 分卷识别（src/pack/volumes.ts，纯函数）：认出单卷、按字节切的分卷、ZIP 跨卷包，按卷序排列，列出缺的卷。
import test from 'node:test';
import assert from 'node:assert/strict';
import { packVolumes, isPackName, packTitle, spanMissing } from '../../src/pack/volumes.ts';

test('单卷与非压缩包', () => {
  assert.deepEqual(packVolumes(['a.zip', 'b.CBZ', 'c.jpg', 'd.rar']), [
    { name: 'a.zip', title: 'a', kind: 'single', parts: ['a.zip'], missing: [] },
    { name: 'b.CBZ', title: 'b', kind: 'single', parts: ['b.CBZ'], missing: [] },
  ]);
  assert.ok(isPackName('x.zip.001') && isPackName('x.z01') && isPackName('X.CBZ'));
  assert.ok(!isPackName('x.jpg') && !isPackName('x.zipx'));
  assert.equal(packTitle('Book 1.zip.003'), 'Book 1');
});

test('按字节切的分卷：按卷号排序，列出中间缺的卷', () => {
  assert.deepEqual(packVolumes(['Book.zip.003', 'Book.zip.001', 'Book.zip.002']), [
    {
      name: 'Book.zip',
      title: 'Book',
      kind: 'split',
      parts: ['Book.zip.001', 'Book.zip.002', 'Book.zip.003'],
      missing: [],
    },
  ]);
  assert.deepEqual(packVolumes(['Book.zip.004', 'Book.zip.002'])[0].missing, ['Book.zip.001', 'Book.zip.003']);
});

test('ZIP 跨卷包：.z01… 在前、.zip 最后；缺 .zip 或中间的卷', () => {
  assert.deepEqual(packVolumes(['M.zip', 'M.z02', 'other.zip', 'M.z01']), [
    { name: 'M.zip', title: 'M', kind: 'span', parts: ['M.z01', 'M.z02', 'M.zip'], missing: [] },
    { name: 'other.zip', title: 'other', kind: 'single', parts: ['other.zip'], missing: [] },
  ]);
  assert.deepEqual(packVolumes(['M.z01', 'M.z03']), [
    { name: 'M.zip', title: 'M', kind: 'span', parts: ['M.z01', 'M.z03'], missing: ['M.z02', 'M.zip'] },
  ]);
  assert.deepEqual(packVolumes(['m.Z01', 'M.ZIP'])[0].parts, ['m.Z01', 'M.ZIP'], '不分大小写');
});

test('跨卷包按文件尾记录的卷数列出缺的 .zNN（不分大小写）', () => {
  assert.deepEqual(spanMissing('M.zip', ['M.z01', 'M.zip'], 4), ['M.z02', 'M.z03']);
  assert.deepEqual(spanMissing('M.zip', ['m.Z01', 'M.z02', 'M.zip'], 3), []);
  assert.deepEqual(spanMissing('B.cbz', ['B.cbz'], 2), ['B.z01']);
});
