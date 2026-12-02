// Vite 插件：版本号单一来源（package.json 的 version）→ index.html 的 <title> 与 sw.js 的缓存名；
// 构建结束后按产物目录里的文件生成 sw.js 的预缓存清单；开发服务器下不启用 Service Worker（并注销旧注册，免得旧缓存盖住磁盘文件）。
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Plugin } from 'vite';

// 不进预缓存：sw.js 自己、v1 迁移桥 dist/（独立的 Service Worker 与作用域）、调试用的 .map。
const skip = (p: string) => p === 'sw.js' || p.startsWith('dist/') || p.endsWith('.map') || p.endsWith('.DS_Store');

export function mvPlugin(version: string): Plugin {
  let outDir = '';
  return {
    name: 'mv',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        html = html.replaceAll('__MV_VERSION__', version);
        if (!ctx.server) return html;
        const off =
          'navigator.serviceWorker?.getRegistrations().then(r=>r.forEach(x=>x.unregister()));caches?.keys().then(k=>k.forEach(x=>caches.delete(x)));';
        return html.replace('</head>', '<script>' + off + '</script></head>');
      },
    },
    async closeBundle() {
      const file = join(outDir, 'sw.js');
      let code: string;
      try {
        code = await readFile(file, 'utf8');
      } catch {
        return; // 这次构建没有产出 sw.js（如 Worker 的子构建）
      }
      const files = (await readdir(outDir, { recursive: true, withFileTypes: true }))
        .filter((e) => e.isFile())
        .map((e) =>
          join(e.parentPath, e.name)
            .slice(outDir.length + 1)
            .replaceAll('\\', '/'),
        )
        .filter((p) => !skip(p))
        .sort();
      if (!code.includes('__MV_PRECACHE__')) throw Error('sw.js: __MV_PRECACHE__ placeholder not found');
      await writeFile(file, code.replaceAll('__MV_PRECACHE__', JSON.stringify(files, null, 2)));
    },
  };
}
