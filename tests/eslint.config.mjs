// 可选的静态检查（项目本身没有依赖，按需用 npx 运行）：
//   npx eslint@9 -c tests/eslint.config.mjs src sw.js
// 查没有定义的名字（漏了 import、改名后没跟上）、没用到的 import 和变量。没有构建步骤，这类错误否则要到浏览器里走到那一行才暴露；
// 合并多个分支之后、大范围改名之后跑一次。src/ 只用下面列出的浏览器全局，新增时在这里登记。
const globals = `AbortController AudioContext Blob BroadcastChannel CSS DOMException Element FileReader FileSystemHandle
  HTMLMediaElement IDBKeyRange Image IntersectionObserver MutationObserver OffscreenCanvas Request ResizeObserver TextDecoder
  URL URLSearchParams Worker addEventListener atob caches cancelAnimationFrame clearInterval clearTimeout console
  createImageBitmap crypto document fetch getComputedStyle history indexedDB innerHeight innerWidth localStorage location
  matchMedia navigator performance queueMicrotask requestAnimationFrame requestIdleCallback self sessionStorage setInterval
  setTimeout showDirectoryPicker showOpenFilePicker showSaveFilePicker window globalThis`;

export default [
  {
    files: ['src/**/*.mjs', 'sw.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: Object.fromEntries(globals.split(/\s+/).map((name) => [name, 'readonly'])),
    },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      'no-dupe-keys': 'error',
      'no-redeclare': 'error',
      'no-const-assign': 'error',
      'no-import-assign': 'error',
      'no-unreachable': 'error',
    },
  },
];
