// 包指纹的身份（src/pack/fingerprint.ts）：packIdentity 取「摘要:大小」，samePack 只比它、不看文件名；pickPack 多个对上时取文件名相同的。
import test from 'node:test';
import assert from 'node:assert/strict';
import { packIdentity, packSize, pickPack, samePack } from '../../src/pack/fingerprint.ts';

const H = '0123456789abcdef01234567';

test('packIdentity：取摘要与大小，文件名里的冒号不影响；不是包指纹格式的原样返回', () => {
  assert.equal(packIdentity(H + ':1024:a.zip'), H + ':1024');
  assert.equal(packIdentity(H + ':1024:a:b.zip'), H + ':1024');
  assert.equal(packIdentity(H + ':1024'), H + ':1024');
  assert.equal(packIdentity('a'), 'a');
  assert.equal(packSize(H + ':1024:a.zip'), 1024);
  assert.equal(packSize('a'), null);
});

test('samePack：改了名仍是同一个包；摘要或大小不同不是；空的不算', () => {
  assert.equal(samePack(H + ':1024:a.zip', H + ':1024:b.zip'), true);
  assert.equal(samePack(H + ':1024:a.zip', H + ':1024'), true);
  assert.equal(samePack(H + ':1024:a.zip', H + ':1025:a.zip'), false);
  assert.equal(samePack(H + ':1024:a.zip', 'ff' + H.slice(2) + ':1024:a.zip'), false);
  assert.equal(samePack('', ''), false);
  assert.equal(samePack(undefined, H + ':1024:a.zip'), false);
});

test('pickPack：多个对上时取文件名相同的，否则取第一个', () => {
  const list = [H + ':1024:b.zip', H + ':1024:a.zip', H + ':9:a.zip'];
  assert.equal(
    pickPack(H + ':1024:a.zip', list, (x) => x),
    H + ':1024:a.zip',
  );
  assert.equal(
    pickPack(H + ':1024:c.zip', list, (x) => x),
    H + ':1024:b.zip',
  );
  assert.equal(
    pickPack(H + ':1:c.zip', list, (x) => x),
    undefined,
  );
});
