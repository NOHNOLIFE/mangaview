/// <reference types="vite/client" />

// 构建时注入（vite.config.ts 的 define，值来自 package.json 的 version）。
declare const __MV_VERSION__: string;
