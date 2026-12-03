// Vite 插件：版本号单一来源（package.json 的 version）→ index.html 的 <title> 与 sw.js 的缓存名；
// 构建结束后按产物目录里的文件生成 sw.js 的预缓存清单；开发服务器下不启用 Service Worker（并注销旧注册，免得旧缓存盖住磁盘文件）。
// 按需块（lazyChunks）：只被动态 import() 到、且全部来自 Mediabunny 及其解码器（老音轨兜底，src/media/audioprobe.ts）的块，体积大（含 WASM），
// 不进预缓存清单，而是列进 sw.js 的 __MV_LAZY__，由 Service Worker 在首次用到时运行时缓存。
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Plugin } from 'vite';

// 按需块的模块来源：Mediabunny 核心与 @mediabunny/* 解码器，以及只被它们用到的 Vite / Rolldown 浏览器外部模块占位与运行时。
const LAZY_SOURCE =
  /[\\/]node_modules[\\/]@?mediabunny[\\/]|^\0(?:rolldown\/runtime|vite\/browser-external)|^__vite-browser-external/;
interface ChunkInfo {
  type: string;
  fileName: string;
  isEntry?: boolean;
  imports?: string[];
  moduleIds?: string[];
}
/**
 * 按需块（文件名相对产物目录）：不在入口的静态依赖闭包里，且全部模块来自 LAZY_SOURCE；
 * 没有模块的转发块（动态 import 的门面）在它引入的块都是按需块（或预缓存的共用块）时同样算。
 */
export function lazyChunks(bundle: Record<string, ChunkInfo>): string[] {
  const chunks = Object.values(bundle).filter((c) => c.type === 'chunk'),
    byFile = new Map(chunks.map((c) => [c.fileName, c])),
    eager = new Set<string>(),
    lazy = new Set<string>(),
    walk = (file: string): void => {
      if (eager.has(file)) return;
      eager.add(file);
      for (const f of byFile.get(file)?.imports ?? []) walk(f);
    };
  for (const c of chunks) if (c.isEntry) walk(c.fileName);
  for (const c of chunks)
    if (!eager.has(c.fileName) && c.moduleIds?.length && c.moduleIds.every((id) => LAZY_SOURCE.test(id)))
      lazy.add(c.fileName);
  for (let again = true; again;) {
    again = false;
    for (const c of chunks) {
      const imports = c.imports ?? [];
      if (eager.has(c.fileName) || lazy.has(c.fileName) || c.moduleIds?.length || !imports.length) continue;
      if (imports.some((f) => lazy.has(f)) && imports.every((f) => lazy.has(f) || eager.has(f))) {
        lazy.add(c.fileName);
        again = true;
      }
    }
  }
  return [...lazy].sort();
}

// 不进预缓存：sw.js 自己、v1 迁移桥 dist/（独立的 Service Worker 与作用域）、调试用的 .map。
const skip = (p: string) => p === 'sw.js' || p.startsWith('dist/') || p.endsWith('.map') || p.endsWith('.DS_Store');

export function mvPlugin(version: string): Plugin {
  let outDir = '',
    lazy: string[] = [];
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
    generateBundle(_options, bundle) {
      if (Object.values(bundle).some((c) => c.fileName === 'sw.js'))
        lazy = lazyChunks(bundle as unknown as Record<string, ChunkInfo>); // 只认主构建（Worker 的子构建没有 sw.js）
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
        .filter((p) => !skip(p) && !lazy.includes(p))
        .sort();
      if (!code.includes('__MV_PRECACHE__') || !code.includes('__MV_LAZY__'))
        throw Error('sw.js: __MV_PRECACHE__ / __MV_LAZY__ placeholder not found');
      await writeFile(
        file,
        code
          .replaceAll('__MV_PRECACHE__', JSON.stringify(files, null, 2))
          .replaceAll('__MV_LAZY__', JSON.stringify(lazy, null, 2)),
      );
    },
  };
}
