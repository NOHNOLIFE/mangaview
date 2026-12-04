// 图标：全应用的 24×24 线条图标登记在这一张表里（按 id 字母序，一行一个），启动时由 app.ts 调用 installIcons 一次性放进页面的 sprite；
// 其余（logo、渐变）留在 index.html。新图标加到这里；用法是 `icon(id)` / `setIcon`（ui/dom.ts）或 <use href="#i-id">。
// 一个图标一个含义：同一界面里不同的功能不共用图标（tests/core/icons.test.mjs 检查用到的都已登记、登记的都有人用）。
const MARK = 'M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z';
// 标记范围的方括号：方角、较粗的线。
const BRACKET = 'stroke-width="2.6" stroke-linejoin="miter" stroke-linecap="butt"';
const AZ = '<path d="M14 11l2.5-7 2.5 7M14.9 8.6h3.2M14 14h5l-5 6h5"/>';
const HANDS = '<path d="M12 7.5V12l2.8 1.8"/>';
const PLUS = '<path d="M12 8.5v7M8.5 12h7"/>';

export const ICONS = {
  alert:
    '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  all: '<path d="M7 2h10M5 6h14"/><rect x="3" y="10" width="18" height="12" rx="2"/>',
  archive:
    '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
  autoplay: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l5.5-3.5z" stroke-linejoin="round"/>',
  autoscroll: '<path d="M6.5 4.5h11L12 11zM6.5 13h11L12 19.5z" stroke-linejoin="round"/>',
  blank: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 3"/>',
  // 左边的括号取 --range-lit（有前置标记时按钮设为 --virt，marks/rangepop.ts），没有时随文字色：左半边亮起。
  'bm-section': `<path d="M11.5 4H6v14h5.5" style="stroke:var(--range-lit, currentColor)" ${BRACKET}/><path d="M12.5 6H18v14h-5.5" ${BRACKET}/>`,
  'book-next':
    '<path d="M4 19.5v-15A1.5 1.5 0 0 1 5.5 3H20v18H5.5A1.5 1.5 0 0 1 4 19.5z"/><path d="M4 18h16M8.5 10.5H15M12.5 8l2.5 2.5-2.5 2.5"/>',
  'book-open': '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
  'book-origin':
    '<path d="M4 19.5v-15A1.5 1.5 0 0 1 5.5 3H12M4 19.5A1.5 1.5 0 0 1 5.5 18H20v3H5.5A1.5 1.5 0 0 1 4 19.5zM14 3h7v7M21 3l-8 8"/>',
  'book-prev':
    '<path d="M4 19.5v-15A1.5 1.5 0 0 1 5.5 3H20v18H5.5A1.5 1.5 0 0 1 4 19.5z"/><path d="M4 18h16M15.5 10.5H9M11.5 8 9 10.5l2.5 2.5"/>',
  'book-virtual':
    '<path d="M4 19.5v-15A1.5 1.5 0 0 1 5.5 3H20v18H5.5A1.5 1.5 0 0 1 4 19.5z" stroke-dasharray="3 2.6"/><path d="m8.5 9.5 3.5-2 3.5 2-3.5 2zM8.5 13l3.5 2 3.5-2"/>',
  bookmark: `<path d="${MARK}"/>`,
  bulk: '<path d="m3 7 2 2 4-4M3 17l2 2 4-4M13 6h8M13 12h8M13 18h8"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  clone:
    '<rect x="3" y="8" width="13" height="13" rx="2"/><path d="M3 12h13M8 8V6a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-3"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  'cloud-check': '<path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9z"/><path d="m9 14 2 2 4-4"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M4 16a2 2 0 0 1-1-1.7V5a2 2 0 0 1 2-2h9.3A2 2 0 0 1 16 4"/>',
  cover:
    '<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="14.5" cy="8.5" r="1.6"/><path d="m4 17 4.5-4.5 4 4 2-2L20 19"/>',
  cut: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8 7.5 20 17M8 16.5 20 7"/>',
  deck: '<rect x="2" y="4" width="20" height="16" rx="2.5"/><rect x="11.5" y="11" width="7.5" height="6" rx="1.2"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  exit: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  // 导出书籍：文件右侧伸出一支箭头。
  export:
    '<path d="M19 10V8l-5-5H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3M14 3v5h5M10 13h12M19 10l3 3-3 3"/>',
  'fast-forward': '<path d="m13 19 9-7-9-7zM2 19l9-7-9-7z"/>',
  'file-plus':
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M9 15h6M12 12v6"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="M7.5 3v18M16.5 3v18M3 7.5h4.5M3 12h18M3 16.5h4.5M16.5 7.5H21M16.5 16.5H21"/>',
  filter: '<path d="M3 4h18l-7 8.5V19l-4 2v-8.5z"/>',
  'filter-x': '<path d="M13 3H2l8 9.5V19l4 2v-8.5l.9-1"/><path d="m22 3-5 5M17 3l5 5"/>',
  fit: '<path d="M3 5v14M21 5v14M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3"/>',
  folder:
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z"/>',
  'folder-plus':
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z"/><path d="M12 10v6M9 13h6"/>',
  'full-enter':
    '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M16 21h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>',
  'full-exit':
    '<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M16 21v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/>',
  github:
    '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5M12 7v5l4 2"/>',
  'image-plus':
    '<path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7"/><path d="M16 5h6M19 2v6"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  keyboard:
    '<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M6 9.5h.01M10 9.5h.01M14 9.5h.01M18 9.5h.01M6 13h.01M18 13h.01M10 13h4M8 16h8"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
  library:
    '<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="16" rx="1"/><path d="m17.2 5.3 2.9-.8 3 14.4-2.9.8z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  'list-plus': '<path d="M3 6h12M3 12h12M3 18h8M18 14v8M14 18h8"/>',
  'list-search': '<path d="M3 6h13M3 12h7M3 18h7"/><circle cx="16" cy="15" r="3.5"/><path d="m18.6 17.6 2.9 2.9"/>',
  locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  'loop-book':
    '<path d="m17 2 3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',
  'loop-books':
    '<rect x="3" y="10" width="7" height="10" rx="1.5"/><rect x="14" y="10" width="7" height="10" rx="1.5"/><path d="M6.5 7a6.5 4.5 0 0 1 11 0"/><path d="m14.5 6.2 3 .8.8-3"/>',
  'loop-file':
    '<path d="m17 2 3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/><path d="M10.5 10.5 12 9.5v5"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
  merge:
    '<path d="M20 17a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3.9a2 2 0 0 1-1.7-.9l-.8-1.2a2 2 0 0 0-1.7-.9H8a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2z"/><path d="M2 8v11a2 2 0 0 0 2 2h14"/>',
  'merge-bar': '<path d="M3 7h4M10 7h4M17 7h4M3 17h18"/><path d="m9 10.5 3 3 3-3"/>',
  'mode-comic': '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 10.5h16M12 10.5V21"/>',
  'mode-media': '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5.5 3.5-5.5 3.5z"/>',
  'mode-mixed':
    '<path d="M13 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7"/><path d="M4 10.5h16"/><path d="m16 15 5 3-5 3z"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  overview:
    '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>',
  pages:
    '<path d="M12 6.5C10.2 5.2 7.4 4.5 3 4.5v14c4.4 0 7.2.7 9 2 1.8-1.3 4.6-2 9-2v-14c-4.4 0-7.2.7-9 2zM12 6.5v14M6 9h3M15 9h3"/>',
  panel: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="M15 3v18"/>',
  pause: '<path d="M8.5 5v14M15.5 5v14"/>',
  pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  photo:
    '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m3 17 5-5 4 4 3-3 6 6"/>',
  'pin-all': '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 15h18M15 4v11M7 17.5h4"/>',
  'pin-bar': '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 15h18M7 17.5h4"/>',
  'pin-none':
    '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 15h18M15 4v11" stroke-dasharray="2 2.5"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5"/>',
  rewind: '<path d="m11 19-9-7 9-7zM22 19l-9-7 9-7z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  settings:
    '<path d="M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.2a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.1a2 2 0 0 1 1 1.7v.5a2 2 0 0 1-1 1.7l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.2a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.2a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.7v-.5a2 2 0 0 1 1-1.7l.2-.1a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.2a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  shelfmarks: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="M10.5 3v18M5.5 7.5h2.5v5l-1.25-1-1.25 1z"/>',
  shuffle:
    '<path d="m18 14 4 4-4 4M18 2l4 4-4 4"/><path d="M2 18h1.4a4 4 0 0 0 3.3-1.7l6.6-9.6A4 4 0 0 1 16.6 5H22M2 6h1.4a4 4 0 0 1 3.3 1.7l.8 1.1M22 18h-5.4a4 4 0 0 1-3.3-1.7l-.8-1.1"/>',
  'single-file':
    '<rect x="7.5" y="6" width="9" height="12" rx="1.5"/><path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"/>',
  'skip-back': '<path d="M18 19 9 12l9-7z"/><path d="M6 5v14"/>',
  'skip-forward': '<path d="m6 5 9 7-9 7z"/><path d="M18 5v14"/>',
  sliders: '<path d="M20 7h-9M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
  sort: '<path d="m3 16 4 4 4-4M7 20V4M21 8l-4-4-4 4M17 4v16"/>',
  'sort-added-asc': '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8M21 3v5h-5"/>' + PLUS,
  'sort-added-desc': '<path d="M3 12a9 9 0 1 0 2.64-6.36L3 8M3 3v5h5"/>' + PLUS,
  'sort-books':
    '<rect x="3" y="4" width="4" height="16" rx="1"/><rect x="9" y="4" width="4" height="16" rx="1"/><path d="m15.5 7.5 3-3.5 3 3.5M18.5 4v16M15.5 16.5l3 3.5 3-3.5"/>',
  'sort-files': '<path d="M3 6h9M3 12h9M3 18h9"/><path d="m15.5 7.5 3-3.5 3 3.5M18.5 4v16M15.5 16.5l3 3.5 3-3.5"/>',
  'sort-name-asc': '<path d="M7 20V4M3 8l4-4 4 4"/>' + AZ,
  'sort-name-desc': '<path d="M7 4v16M3 16l4 4 4-4"/>' + AZ,
  'sort-pages': '<path d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  'sort-time-asc': '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8M21 3v5h-5"/>' + HANDS,
  'sort-time-desc': '<path d="M3 12a9 9 0 1 0 2.64-6.36L3 8M3 3v5h5"/>' + HANDS,
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  strip: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M6 8h12M6 15h12"/>',
  subtitles: '<rect x="2" y="4" width="20" height="16" rx="2.5"/><path d="M6 12h3M12 12h6M6 16h7M16 16h2"/>',
  tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  'to-end': '<path d="M19 21H5M18 11l-6 6-6-6M12 17V3"/>',
  'to-top': '<path d="M5 3h14M18 13l-6-6-6 6M12 7v14"/>',
  trash:
    '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/>',
  unfold: '<path d="M12 3v6M9 6l3 3 3-3M12 21v-6M9 18l3-3 3 3M4 12h16"/>',
  unlock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.9-1"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  // 设置为视频的图：胶片框里一幅画。
  'video-art':
    '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4"/><circle cx="13.6" cy="8.6" r="1.3"/><path d="m7 15 2.5-2.5 2 2 1.5-1.5 4 4"/>',
  'view-fill':
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 12h10M9.5 9.5 7 12l2.5 2.5M14.5 9.5 17 12l-2.5 2.5"/>',
  'view-fit': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8.5 4v16M15.5 4v16"/>',
  'view-masonry':
    '<rect x="4" y="4" width="7" height="10" rx="1.5"/><rect x="13" y="4" width="7" height="6" rx="1.5"/><rect x="4" y="16" width="7" height="4" rx="1.5"/><rect x="13" y="12" width="7" height="8" rx="1.5"/>',
  volume: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  'volume-low': '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>',
  'volume-x': '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="m22 9-6 6M16 9l6 6"/>',
};

// 把整张表放进 sprite（已有同名的不重复添加）。
export function installIcons(doc: Document = document): void {
  const sprite = doc.querySelector('svg.sprite');
  if (!sprite) return;
  let html = '';
  for (const [name, body] of Object.entries(ICONS))
    if (!doc.getElementById('i-' + name))
      html += '<symbol id="i-' + name + '" viewBox="0 0 24 24">' + body + '</symbol>';
  sprite.insertAdjacentHTML('beforeend', html);
}
