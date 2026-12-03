// 跨组约定的把关（多代理开发用，见 {HiBako_H}/pwa/docs/guide/process/agent-workflow.md）：一个命令跑完「引用检查 + 类型检查 + lint + 核心测试 + 冒烟」。
//   node tests/check.mjs <基础提交> ["<浏览器路径>"] [--at=<提交或分支>]
// - 子代理交付前：基础提交 = 自己的起点提交；统筹每合并一个分支之后：基础提交 = 派发时的提交。
// - 不给浏览器路径时不跑冒烟（只跑核心测试）；给了 --at 时只做引用检查，对象是那个提交（不必检出，如合并前先查一个分支）。
// 引用检查：文件归属拆得开，跨文件的约定拆不开——一组删掉或改名的东西，别的文件（别组的代码、测试）可能还在用，各自的测试都通过、合起来才坏。
// 这里比较基础提交与现在，列出「基础提交里有、现在没有了，却还有人在用」的三类名字：
//   1. 文案 key：登记处（core/lang.ts 的 strings、各模块的 extend({…})）里删掉的 key，src/ 里仍以字符串字面量出现
//      （经变量、表格传给 t() 的 key，tests/core/lang.test.mjs 认不出来，页面一启动就抛错）；
//   2. 类名与 ID：样式表的选择器、index.html 的 id / class 里出现过、现在 src/ 里哪儿都没有了，tests/ 里仍按 .名字 / #名字 查找；
//   3. 属性值：tests/ 里 [data-xxx="值"] 选择器的值，基础提交的 src/ 里有这个字面量、现在没有了。
// 有发现时列出名字与还在用它的文件，退出码为 1。查不出来的（排版方式、颜色、组件行为的改变）靠流程：改之前在全仓库搜使用方。
import { spawnSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const want = (p) => p === 'index.html' || /^src\/.*\.(?:mjs|ts|css)$/.test(p) || /^tests\/[^/]+\.mjs$/.test(p);
const git = (args, input) => {
  const r = spawnSync('git', args, { cwd: root, input, maxBuffer: 1 << 30 });
  if (r.status !== 0) throw Error('git ' + args.join(' ') + ': ' + r.stderr);
  return r.stdout;
};
// 某个提交里的文件 → {路径: 文本}。
function at(ref) {
  const names = git(['ls-tree', '-r', '--name-only', ref, '--', 'src', 'tests', 'index.html'])
    .toString()
    .split('\n')
    .filter(want);
  const out = git(['cat-file', '--batch'], names.map((n) => ref + ':' + n).join('\n') + '\n'),
    files = {};
  let pos = 0;
  for (const name of names) {
    const nl = out.indexOf(10, pos),
      size = +out.toString('utf8', pos, nl).split(' ')[2];
    files[name] = out.toString('utf8', nl + 1, nl + 1 + size).replaceAll('\r\n', '\n');
    pos = nl + 1 + size + 1;
  }
  return files;
}
// 工作区里的文件。
async function disk() {
  const files = {};
  const names = [
    'index.html',
    ...(await readdir(root + 'src', { recursive: true })).map((p) => 'src/' + p.replaceAll('\\', '/')),
    ...(await readdir(root + 'tests')).map((p) => 'tests/' + p),
  ].filter(want);
  for (const n of names) files[n] = (await readFile(root + n, 'utf8')).replaceAll('\r\n', '\n');
  return files;
}
const isSrc = (p) => p.startsWith('src/') || p === 'index.html',
  isTest = (p) => p.startsWith('tests/');
const bare = (text) => text.replace(/^\s*\/\/.*$/gm, ''); // 注释里提到的不算
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 文案 key 的登记处（写法同 tests/core/lang.test.mjs）。
function keys(files) {
  const out = new Set();
  for (const [p, text] of Object.entries(files))
    if (/\.(?:mjs|ts)$/.test(p) && isSrc(p))
      for (const m of text.matchAll(/^(?:extend\(|const strings = )(\{\n[\s\S]*?\n\})\)?;$/gm))
        for (const k of Object.keys(new Function('return ' + m[1])())) out.add(k);
  return out;
}
// 样式表选择器、index.html 的 id / class 里的名字（'.名字' / '#名字'）。
function names(files) {
  const out = new Set();
  for (const [p, text] of Object.entries(files)) {
    if (p.endsWith('.css')) {
      const sel = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{[^{}]*\}/g, ';'); // 去掉声明，只留选择器
      for (const m of sel.matchAll(/[.#][A-Za-z_][\w-]*/g)) out.add(m[0]);
    } else if (p === 'index.html') {
      for (const m of text.matchAll(/\bid="([\w-]+)"/g)) out.add('#' + m[1]);
      for (const m of text.matchAll(/\bclass="([^"]+)"/g)) for (const c of m[1].split(/\s+/)) if (c) out.add('.' + c);
    }
  }
  return out;
}
// 比较两份文件，返回发现：[{kind, name, users: [路径…]}]。
export function stale(base, now) {
  const found = [];
  const users = (files, ok, re) =>
    Object.entries(files)
      .filter(([p, text]) => ok(p) && re.test(/\.(?:mjs|ts)$/.test(p) ? bare(text) : text))
      .map(([p]) => p);
  const src = (files) =>
    Object.entries(files)
      .filter(([p]) => isSrc(p))
      .map(([p, text]) => (/\.(?:mjs|ts)$/.test(p) ? bare(text) : text))
      .join('\n');
  const nowSrc = src(now),
    baseSrc = src(base);
  // 1. 文案 key
  const nowKeys = keys(now);
  for (const k of keys(base)) {
    if (nowKeys.has(k)) continue;
    const u = users(now, isSrc, new RegExp('[\'"`]' + esc(k) + '[\'"`]'));
    if (u.length) found.push({ kind: '文案 key', name: k, users: u });
  }
  // 2. 类名与 ID
  const nowNames = names(now);
  for (const n of names(base)) {
    if (nowNames.has(n)) continue;
    const word = esc(n.slice(1));
    if (new RegExp('(?<![\\w-])' + word + '(?![\\w-])').test(nowSrc)) continue; // 代码里还有这个名字（只是没有样式了）
    const u = users(now, isTest, new RegExp(esc(n[0]) + word + '(?![\\w-])'));
    if (u.length) found.push({ kind: n[0] === '#' ? 'ID' : '类名', name: n, users: u });
  }
  // 3. 属性值
  const seen = new Map(); // 'data-id=值' → [测试文件…]
  for (const [p, text] of Object.entries(now))
    if (isTest(p))
      for (const m of bare(text).matchAll(/\[(data-[\w-]+)[~^$*|]?=\\?["']?([A-Za-z][\w-]*)/g)) {
        const id = m[1] + '=' + m[2];
        if (!seen.has(id)) seen.set(id, new Set());
        seen.get(id).add(p);
      }
  for (const [id, files] of seen) {
    const lit = new RegExp('[\'"`]' + esc(id.slice(id.indexOf('=') + 1)) + '[\'"`]');
    if (lit.test(baseSrc) && !lit.test(nowSrc)) found.push({ kind: '属性值', name: '[' + id + ']', users: [...files] });
  }
  return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2),
    ref = args.find((a) => a.startsWith('--at='))?.slice(5),
    [base, chrome] = args.filter((a) => !a.startsWith('--'));
  if (!base) {
    console.error('用法：node tests/check.mjs <基础提交> ["<浏览器路径>"] [--at=<提交或分支>]');
    process.exit(2);
  }
  let failed = false;
  const found = stale(at(base), ref ? at(ref) : await disk());
  if (found.length) {
    failed = true;
    console.log(
      'FAILED  引用检查：' + base + ' 里有、现在没有了，却还在用（恢复它、改掉使用方，或把这些文件划进这次的改动）',
    );
    for (const f of found) console.log('        ' + f.kind + ' ' + f.name + ' → ' + f.users.join('、'));
  } else console.log('ok      引用检查（相对 ' + base + (ref ? '，对象 ' + ref : '') + '）');
  if (!ref) {
    const run = (label, cmd) => {
      const r = spawnSync(cmd, { cwd: root, shell: true, encoding: 'utf8', maxBuffer: 1 << 28 });
      if (r.status === 0) return console.log('ok      ' + label);
      failed = true;
      console.log('FAILED  ' + label + '\n' + (r.stdout + r.stderr).trim().split('\n').slice(-25).join('\n'));
    };
    run('typecheck', 'npm run typecheck');
    run('lint', 'npm run lint');
    if (chrome) run('核心测试 + 冒烟', 'node tests/run.mjs "' + chrome + '" smoke');
    else run('核心测试', 'node tests/run.mjs');
  }
  process.exit(failed ? 1 : 0);
}
