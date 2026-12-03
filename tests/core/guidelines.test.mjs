// 开发文档 file-map（私有仓库，{HiBako_H}/pwa/docs/guide/engineering/file-map.md）的文件列表：目录为一级条目，其下每个文件一行、按文件名字母序，
// 正好是 src/ 下的全部文件（多了、少了都失败）。私有文档不在时（公开仓库的克隆、git worktree）跳过。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

test('file-map 的文件列表与 src/ 下的文件一致，每个目录下按文件名字母序', async (t) => {
  const root = new URL('../../', import.meta.url);
  let doc;
  try {
    doc = await readFile(new URL('HiBako_H/pwa/docs/guide/engineering/file-map.md', root), 'utf8');
  } catch {
    t.skip('没有私有开发文档 HiBako_H/pwa/docs');
    return;
  }
  const lines = doc.split(/\r?\n/);
  const listed = [],
    dirs = [];
  let dir = null,
    names = [];
  const flush = () => {
    if (dir) assert.deepEqual(names, [...names].sort(), dir + ' 下按文件名字母序');
  };
  for (const line of lines) {
    const d = line.match(/^- `(src\/(?:[\w-]+\/)*)`：/);
    if (d) {
      flush();
      dir = d[1];
      dirs.push(dir);
      names = [];
      continue;
    }
    const f = line.match(/^ {2}- `([^`]+)`：/);
    if (f) {
      assert.ok(dir, '文件条目在目录条目之下：' + line);
      names.push(f[1]);
      listed.push(dir + f[1]);
    } else if (/^\S/.test(line)) {
      flush();
      dir = null;
    }
  }
  flush();
  assert.deepEqual(dirs, [...dirs].sort(), '目录按字母序');
  const files = (await readdir(new URL('src/', root), { recursive: true }))
    .map((p) => 'src/' + p.replaceAll('\\', '/'))
    .filter((p) => /\.\w+$/.test(p));
  assert.deepEqual([...listed].sort(), [...files].sort(), '新增、移动或删除 src/ 下的文件后同步 file-map 的文件列表');
});
