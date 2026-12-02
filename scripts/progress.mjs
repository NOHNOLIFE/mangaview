// 迁移进度：统计 src/ 下仍带 // @ts-nocheck 的 .ts 文件（逐文件补类型后去掉它），总数与按目录的明细。
//   node scripts/progress.mjs          输出汇总与每个目录的 未完成 / 总数
//   node scripts/progress.mjs --list   另外逐个列出仍带 @ts-nocheck 的文件
import { readFile, readdir } from 'node:fs/promises';

const root = new URL('../src/', import.meta.url);
const files = (await readdir(root, { recursive: true }))
  .map((p) => p.replaceAll('\\', '/'))
  .filter((p) => p.endsWith('.ts') && !p.endsWith('.d.ts'))
  .sort();
const dirs = new Map(),
  pending = [];
for (const p of files) {
  const text = await readFile(new URL(p, root), 'utf8');
  const nocheck = /^\s*\/\/\s*@ts-nocheck\b/m.test(text.split(/\r?\n/, 5).join('\n'));
  const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.';
  const d = dirs.get(dir) ?? { nocheck: 0, total: 0 };
  d.total++;
  if (nocheck) (d.nocheck++, pending.push('src/' + p));
  dirs.set(dir, d);
}
const total = files.length;
console.log(
  '@ts-nocheck: ' + pending.length + ' / ' + total + ' src/*.ts files (typed: ' + (total - pending.length) + ')',
);
for (const [dir, d] of [...dirs].sort((a, b) => a[0].localeCompare(b[0])))
  console.log(
    '  ' +
      (dir === '.' ? 'src/' : 'src/' + dir + '/').padEnd(16) +
      String(d.nocheck).padStart(4) +
      ' / ' +
      String(d.total).padEnd(4) +
      (d.nocheck ? '' : ' done'),
  );
if (process.argv.includes('--list')) for (const p of pending) console.log(p);
