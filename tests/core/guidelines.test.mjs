import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile, readdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const docsDir = resolve(rootDir, 'HiBako_H/pwa/docs');

const LIMITS = {
  ruleDefault: 12 * 1024,
  ruleTileUi: 28 * 1024,
  context: 15 * 1024,
};

async function exists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function listMd(dir) {
  const names = await readdir(dir);
  return names.filter((n) => n.endsWith('.md')).sort();
}

async function listFiles(dir, extRe) {
  const entries = await readdir(dir, { recursive: true });
  return entries.map((p) => p.replaceAll('\\', '/')).filter((p) => extRe.test(p));
}

function stripCode(md) {
  return md.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
}

function extractLinks(md) {
  const clean = stripCode(md);
  const out = [];
  for (const m of clean.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const raw = m[1];
    if (/^(?:https?:|mailto:|#)/i.test(raw)) continue;
    const target = raw.split('#')[0];
    if (target) out.push(target);
  }
  return out;
}

test('开发文档健康检查（断链、禁止反向引用 temp、索引与角色声明、体积上限）', async (t) => {
  if (!(await exists(resolve(docsDir, 'README.md')))) {
    t.skip('没有私有开发文档 HiBako_H/pwa/docs');
    return;
  }

  const rulesDir = resolve(docsDir, 'rules');
  const contextDir = resolve(docsDir, 'context');
  const ruleFiles = await listMd(rulesDir);
  const contextFiles = await listMd(contextDir);
  const readmeText = await readFile(resolve(docsDir, 'README.md'), 'utf8');

  const formalDocs = [
    resolve(docsDir, 'README.md'),
    resolve(docsDir, 'setup.md'),
    ...ruleFiles.map((f) => resolve(rulesDir, f)),
    ...contextFiles.map((f) => resolve(contextDir, f)),
  ];

  // 1. 相对链接有效性
  const broken = [];
  for (const file of formalDocs) {
    const text = await readFile(file, 'utf8');
    for (const target of extractLinks(text)) {
      const resolved = resolve(dirname(file), target);
      if (!(await exists(resolved))) {
        broken.push(`${file.slice(rootDir.length + 1)} -> ${target}`);
      }
    }
  }
  assert.deepEqual(broken, [], '正式文档存在断链');

  // 2. 禁止正式文档、AGENTS.md、src/ 与 tests/ 反向引用 temp/ 或旧 guide/proposals/tracking 路径
  const badDocRefs = [];
  const tempLinkRe = /(?:^|\/)(?:temp|proposals|tracking)\//;
  const tempFileRe = /(?:temp\/(?:proposals|tracking)|(?<![\w-])(?:proposals|tracking))\/[\w.-]+\.md/;
  const docCheckTargets = [...formalDocs, resolve(rootDir, 'AGENTS.md')];
  for (const file of docCheckTargets) {
    const text = await readFile(file, 'utf8');
    for (const target of extractLinks(text)) {
      if (tempLinkRe.test(target)) {
        badDocRefs.push(`${file.slice(rootDir.length + 1)} 链接了临时区: ${target}`);
      }
    }
    const clean = stripCode(text);
    const hit = clean.match(tempFileRe);
    if (hit) {
      badDocRefs.push(`${file.slice(rootDir.length + 1)} 引用了临时文档: ${hit[0]}`);
    }
  }

  const staleCodeDocRe =
    /\{HiBako_H\}\/pwa\/docs\/(?:guide|temp|proposals|tracking)\/|(?<![\w-])guide\/(?:product|ui|engineering|process)\/|(?<![\w-])(?:temp\/(?:proposals|tracking)|proposals|tracking)\/[\w.-]+\.md/;
  const srcFiles = await listFiles(resolve(rootDir, 'src'), /\.(?:ts|css)$/);
  const testFiles = (await listFiles(resolve(rootDir, 'tests'), /\.mjs$/)).filter(
    (p) => p !== 'core/guidelines.test.mjs',
  );
  for (const [base, files] of [
    ['src', srcFiles],
    ['tests', testFiles],
  ]) {
    for (const rel of files) {
      const text = await readFile(resolve(rootDir, base, rel), 'utf8');
      const hit = text.match(staleCodeDocRe);
      if (hit) badDocRefs.push(`${base}/${rel} 含失效或临时文档引用: ${hit[0]}`);
    }
  }
  assert.deepEqual(badDocRefs, [], '发现指向 temp/ 或旧文档结构的反向引用');

  // 3. 索引完整性、任务路由表隔离与 context/ 非规则声明
  const missingInIndex = [];
  for (const f of ruleFiles) {
    if (!readmeText.includes(`(rules/${f})`)) missingInIndex.push(`rules/${f}`);
  }
  for (const f of contextFiles) {
    if (!readmeText.includes(`(context/${f})`)) missingInIndex.push(`context/${f}`);
  }
  assert.deepEqual(missingInIndex, [], 'rules/ 或 context/ 下存在未纳入 docs/README.md 的文档');

  const routeMatch = readmeText.match(/## 按任务读什么[\s\S]*?(?=\n## |$)/);
  assert.ok(routeMatch, 'docs/README.md 缺少「按任务读什么」章节');
  assert.ok(!routeMatch[0].includes('temp/'), '「按任务读什么」路由表不得引用 temp/');

  const missingBanner = [];
  for (const f of contextFiles) {
    const head = (await readFile(resolve(contextDir, f), 'utf8')).split(/\r?\n/).slice(0, 5).join('\n');
    if (!head.includes('非开发规则')) missingBanner.push(`context/${f}`);
  }
  assert.deepEqual(missingBanner, [], 'context/ 下文档文首必须声明「非开发规则」');

  // 4. 体积上限守卫
  const oversized = [];
  for (const f of ruleFiles) {
    const limit = f === 'tile-ui.md' ? LIMITS.ruleTileUi : LIMITS.ruleDefault;
    const { size } = await stat(resolve(rulesDir, f));
    if (size > limit) oversized.push(`rules/${f} (${size} B > ${limit} B)`);
  }
  for (const f of contextFiles) {
    const { size } = await stat(resolve(contextDir, f));
    if (size > LIMITS.context) oversized.push(`context/${f} (${size} B > ${LIMITS.context} B)`);
  }
  assert.deepEqual(oversized, [], '文档超过体积上限，请精简或拆分');
});
