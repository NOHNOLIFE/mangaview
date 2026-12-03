import { readFileSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vite';
import { mvPlugin } from './scripts/mv-plugin.ts';

// 版本号只在 package.json 里改（index.html 的 <title> 与 sw.js 的缓存名构建时注入）。
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// mode=test（npm run build:test，测试入口 tests/run.mjs 用）：不压缩、一个源文件对应一个产物文件且仍叫 src/….ts，
// 浏览器测试里的 import('./src/core/store.ts') 因此和应用拿到的是同一个模块实例；正式构建（npm run build）压缩并分块。
// mode=test 时每个 src 模块都当作入口：保留全部导出（测试页里会直接 import 各模块、调用应用没有用到的导出），不被摇树掉。
const allModules = () =>
  Object.fromEntries(
    readdirSync('src', { recursive: true, encoding: 'utf8' })
      .map((p) => 'src/' + p.replaceAll('\\', '/'))
      .filter((p) => p.endsWith('.ts') && !p.endsWith('.d.ts') && p !== 'src/sw.ts')
      .map((p) => [p.slice(0, -3), p]),
  );

export default defineConfig(({ mode }) => {
  const test = mode === 'test';
  return {
    base: './',
    publicDir: 'public',
    plugins: [mvPlugin(version)],
    define: { __MV_VERSION__: JSON.stringify(version) },
    // 开发服务器（4175）与本地版（vite preview，4173）分开：开发服务器会注销同源的 Service Worker 并清缓存，同源就会毁掉本地版的离线缓存；
    // 4173 是 local_run.bat 一贯使用的地址，已装好的本地版 PWA 与它的数据都在这个源下，不要改。
    server: { host: '127.0.0.1', port: 4175, strictPort: true, open: !process.env.MV_NO_BROWSER },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true, open: !process.env.MV_NO_BROWSER },
    worker: { format: 'es' },
    build: {
      outDir: 'build',
      emptyOutDir: true,
      minify: !test,
      rolldownOptions: {
        ...(test ? { preserveEntrySignatures: 'strict' } : {}),
        input: { index: 'index.html', sw: 'src/sw.ts', ...(test ? allModules() : {}) },
        output: {
          entryFileNames: (chunk) =>
            chunk.name === 'sw' || chunk.facadeModuleId?.endsWith('/src/sw.ts')
              ? 'sw.js'
              : test
                ? '[name].ts'
                : 'assets/[name]-[hash].js',
          ...(test ? { preserveModules: true, preserveModulesRoot: '.' } : {}),
        },
      },
    },
  };
});
