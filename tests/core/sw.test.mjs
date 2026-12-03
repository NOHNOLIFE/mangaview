// Service Worker 与版本号：源码 src/sw.ts，构建时由 scripts/mv-plugin.ts 注入版本号与预缓存清单并输出为 build/sw.js（见 vite.config.ts）。
// 预缓存清单不再手写，这里检查的是 sw.ts 的行为约定、版本号的单一来源与插件的清单规则；构建产物本身由 tests/update.browser.mjs 在浏览器里验证。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module'; // 实验性：只在这个测试里用，下面把它的警告拦掉
import { Script } from 'node:vm';

const { emitWarning } = process;
process.emitWarning = (w, ...rest) =>
  /stripTypeScriptTypes/.test(String(w)) ? undefined : emitWarning.call(process, w, ...rest);
const read = (p) => readFile(new URL('../../' + p, import.meta.url), 'utf8');
const sw = await read('src/sw.ts');

test('版本号只有一个来源：package.json；index.html 的标题与 sw.ts 的缓存名都用占位符，构建时注入', async () => {
  const pkg = JSON.parse(await read('package.json')),
    html = await read('index.html');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.ok(html.includes('<title>MangaView v__MV_VERSION__</title>'), 'index.html 的标题带 __MV_VERSION__ 占位符');
  assert.match(sw, /cacheName\s*=\s*prefix\s*\+\s*__MV_VERSION__/);
  assert.doesNotMatch(sw, /cacheName\s*=\s*prefix\s*\+\s*['"]/, '缓存名里不写死版本号');
  const plugin = await read('scripts/mv-plugin.ts'),
    config = await read('vite.config.ts');
  assert.ok(plugin.includes('__MV_VERSION__') && config.includes('define: { __MV_VERSION__'), '注入点');
});
test('sw.ts 的缓存名格式、不自动 skipWaiting、收到消息才接管、清理旧缓存', () => {
  assert.match(sw, /prefix\s*=\s*'mangaview-shell:'\s*\+\s*self\.registration\.scope\s*\+\s*':'/);
  const calls = sw.match(/skipWaiting\(\)/g) ?? [];
  assert.equal(calls.length, 1, 'skipWaiting 只在消息处理里调用一次');
  assert.match(sw, /addEventListener\('message'[\s\S]*?e\.data === 'skipWaiting'[\s\S]*?self\.skipWaiting\(\)/);
  assert.match(sw, /key\.startsWith\(prefix\) && key !== cacheName\) await caches\.delete\(key\)/);
  assert.match(sw, /__MV_PRECACHE__/, '预缓存清单由构建注入');
  assert.doesNotMatch(sw, /4173|fromDisk/, '没有本地运行的特例（开发服务器下不注册 Service Worker）');
});
test('sw.ts 只转发压缩包的流式地址（__pack/）：先问发起请求的窗口、再逐个窗口问，都不认识回 404；取消即通知窗口', () => {
  assert.match(sw, /packBase\s*=\s*self\.registration\.scope\s*\+\s*'__pack\/'/);
  assert.match(
    sw,
    /url\.href\.startsWith\(packBase\)[\s\S]*?e\.respondWith\(packResponse\(/,
    '__pack/ 在壳文件之前拦下',
  );
  assert.match(sw, /self\.clients\.get\(e\.clientId\)[\s\S]*?self\.clients\.matchAll\(\{ type: 'window' \}\)/);
  assert.match(sw, /new Response\(null, \{ status: 404 \}\)/);
  assert.match(sw, /new MessageChannel\(\)/);
  assert.match(sw, /cancel:[\s\S]*?postMessage\('cancel'\)/);
  assert.doesNotMatch(sw, /caches\.open\([^)]*\)[^;]*__pack/, '流式响应不进缓存');
});
test('注入占位符后的 sw.ts 能通过语法解析（写坏了浏览器注册不上，页面只是悄悄失去离线缓存）', () => {
  const js = stripTypeScriptTypes(sw)
    .replace(/^export \{\};.*$/m, '')
    .replaceAll('__MV_VERSION__', '"0.0.0"')
    .replaceAll('__MV_PRECACHE__', '["index.html"]')
    .replaceAll('__MV_LAZY__', '["assets/lazy.js"]');
  assert.doesNotThrow(() => new Script(js));
});
