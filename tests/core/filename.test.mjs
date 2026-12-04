// 导出名与书名的合法性（core/filename.ts）：各系统的规则、全角映射、控制字符、windows 的末尾点与保留名、截断（不拆代理对）、去重；
// 以及 Web 宿主的 platform()（userAgentData.platform → 规则）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { NAME_MAX, checkName, fixName, liveFix, rulesFor, uniqueName } from '../../src/core/filename.ts';
import { createWebHost, platformOf } from '../../src/platform/web/webHost.ts';

test('rulesFor：mac → mac；linux / chromeos / android → linux；其余（含 unknown）按 windows', () => {
  assert.equal(rulesFor('windows'), 'windows');
  assert.equal(rulesFor('mac'), 'mac');
  for (const p of ['linux', 'chromeos', 'android']) assert.equal(rulesFor(p), 'linux');
  assert.equal(rulesFor('unknown'), 'windows');
  assert.equal(rulesFor(undefined), 'windows');
});

test('Web 宿主的 platform()：读 navigator.userAgentData.platform，取不到为 unknown', () => {
  assert.equal(platformOf('Windows'), 'windows');
  assert.equal(platformOf('macOS'), 'mac');
  assert.equal(platformOf('Linux'), 'linux');
  assert.equal(platformOf('Chrome OS'), 'chromeos');
  assert.equal(platformOf('ChromeOS'), 'chromeos');
  assert.equal(platformOf('Android'), 'android');
  assert.equal(platformOf('Unknown'), 'unknown');
  assert.equal(platformOf(''), 'unknown');
  assert.equal(platformOf(undefined), 'unknown');
  const sys = createWebHost().system,
    had = Object.getOwnPropertyDescriptor(navigator, 'userAgentData');
  try {
    Object.defineProperty(navigator, 'userAgentData', { value: undefined, configurable: true });
    assert.equal(sys.platform(), 'unknown', '没有 userAgentData 时不从 userAgent 猜');
    Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'macOS' }, configurable: true });
    assert.equal(sys.platform(), 'mac');
  } finally {
    if (had) Object.defineProperty(navigator, 'userAgentData', had);
    else delete navigator.userAgentData;
  }
});

test('判定：先去首尾空白；各规则只禁自己的字符', () => {
  assert.deepEqual(checkName('  作品 A  ', 'windows'), { name: '作品 A', ok: true });
  assert.equal(checkName('a:b', 'windows').ok, false);
  assert.equal(checkName('a:b', 'mac').ok, false);
  assert.equal(checkName('a:b', 'linux').ok, true);
  assert.equal(checkName('a?b', 'mac').ok, true);
  assert.equal(checkName('a/b', 'linux').ok, false);
  assert.equal(checkName('a\x01b', 'linux').ok, false, '控制字符一律不合法');
  assert.equal(checkName('', 'linux').ok, false);
  assert.equal(checkName('   ', 'windows').ok, false);
  assert.equal(checkName('x.', 'windows').ok, false);
  assert.equal(checkName('x.', 'mac').ok, true);
  assert.equal(checkName('..', 'linux').ok, false);
  assert.equal(checkName('a'.repeat(NAME_MAX), 'linux').ok, true);
  assert.equal(checkName('a'.repeat(NAME_MAX + 1), 'linux').ok, false);
});

test('改写：不允许的字符换全角（只换当前规则不允许的）、控制字符删掉，marks 指出改动的字符', () => {
  assert.deepEqual(fixName('a\\b/c:d*e?f"g<h>i|j', 'windows'), {
    name: 'a＼b／c：d＊e？f＂g＜h＞i｜j',
    ok: false,
    marks: [
      [1, 2],
      [3, 4],
      [5, 6],
      [7, 8],
      [9, 10],
      [11, 12],
      [13, 14],
      [15, 16],
      [17, 18],
    ],
  });
  assert.deepEqual(fixName('a:b/c?', 'mac'), {
    name: 'a：b／c?',
    ok: false,
    marks: [
      [1, 2],
      [3, 4],
    ],
  });
  assert.deepEqual(fixName('a:b/c?', 'linux'), { name: 'a:b／c?', ok: false, marks: [[3, 4]] });
  assert.deepEqual(fixName('??x', 'windows').marks, [[0, 2]], '相邻的改动合成一段');
  assert.deepEqual(fixName('a\tb\x7fc', 'linux'), { name: 'abc', ok: false, marks: [] }, '删掉的字符不在结果里');
  assert.deepEqual(fixName('  好名字 ', 'windows'), { name: '好名字', ok: true, marks: [] }, '只去空白不算改写');
});

test('改写：windows 的末尾点删掉、保留名（不分大小写、带扩展名也算）后加「_」', () => {
  assert.equal(fixName('Vol. 1...', 'windows').name, 'Vol. 1');
  assert.equal(fixName('a . .', 'windows').name, 'a', '删掉末尾的点后露出的空格也删');
  assert.equal(fixName('a.', 'mac').name, 'a.');
  assert.deepEqual(fixName('con', 'windows'), { name: 'con_', ok: false, marks: [[3, 4]] });
  assert.equal(fixName('COM1.cbz', 'windows').name, 'COM1_.cbz');
  assert.equal(fixName('lpt9.tar.gz', 'windows').name, 'lpt9_.tar.gz');
  assert.equal(fixName('NUL.', 'windows').name, 'NUL_', '末尾的点删掉后才看出是保留名');
  assert.equal(fixName('CONSOLE', 'windows').name, 'CONSOLE');
  assert.equal(fixName('COM0', 'windows').name, 'COM0');
  assert.equal(fixName('CON', 'linux').name, 'CON');
  assert.equal(fixName('...', 'windows').name, '_');
  assert.equal(fixName('\x01', 'linux').name, '_');
  assert.equal(fixName('..', 'linux').name, '.._');
});

test('改写：过长截到 NAME_MAX，不拆开代理对；结果再判定一定合法', () => {
  assert.equal(fixName('x'.repeat(300), 'linux').name.length, NAME_MAX);
  const emoji = 'a'.repeat(NAME_MAX - 1) + '😀b';
  const r = fixName(emoji, 'windows');
  assert.equal(r.name, 'a'.repeat(NAME_MAX - 1), '截断处正好在代理对中间：整个字符去掉');
  assert.equal(r.ok, false);
  assert.equal(
    fixName('b'.repeat(NAME_MAX - 1) + '.x', 'windows').name,
    'b'.repeat(NAME_MAX - 1),
    '截断后末尾是点再删',
  );
  assert.equal(fixName('CON.' + 'y'.repeat(NAME_MAX), 'windows').name.length, NAME_MAX, '加「_」后仍不超长');
  for (const rules of ['windows', 'mac', 'linux'])
    for (const s of ['a:b', ' CON.txt ', 'x'.repeat(250) + '.', '\x00', '..', 'a|b?', 'prn.' + 'z'.repeat(300)])
      assert.equal(checkName(fixName(s, rules).name, rules).ok, true, rules + ' ' + JSON.stringify(s));
});

test('liveFix：只换全角、删控制字符；不去空白、不截断、不管末尾点与保留名；逐字符映射（光标位置可按前缀算）', () => {
  assert.equal(liveFix(' a?b. ', 'windows'), ' a？b. ');
  assert.equal(liveFix('CON', 'windows'), 'CON');
  assert.equal(liveFix('a?b', 'mac'), 'a?b');
  assert.equal(liveFix('a:\x07b', 'mac'), 'a：b');
  assert.equal(liveFix('x'.repeat(300), 'linux').length, 300);
  const s = 'ab?:\x01c/d',
    caret = 5;
  assert.equal(liveFix(s, 'windows'), liveFix(s.slice(0, caret), 'windows') + liveFix(s.slice(caret), 'windows'));
  assert.equal(liveFix(s.slice(0, caret), 'windows').length, 4);
});

test('uniqueName：重名时依次加「 (2)」「 (3)」…，加在扩展名之前', () => {
  const taken = new Set(['作品.cbz', '作品 (2).cbz', 'A']);
  assert.equal(
    uniqueName('作品', (n) => taken.has(n), '.cbz'),
    '作品 (3).cbz',
  );
  assert.equal(
    uniqueName('新书', (n) => taken.has(n), '.cbz'),
    '新书.cbz',
  );
  assert.equal(
    uniqueName('A', (n) => taken.has(n)),
    'A (2)',
  );
  const seen = [];
  uniqueName('B', (n) => (seen.push(n), seen.length < 3));
  assert.deepEqual(seen, ['B', 'B (2)', 'B (3)']);
});
