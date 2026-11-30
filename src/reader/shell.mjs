// 阅读区外壳的状态显示：书名、页码与进度（toolsState / updateProgress），文件夹找不到、句柄失效的提示条（accessState），
// 静态文案的本地化与切换界面语言（localize / setLang）。
// 没有内容的虚拟书显示空状态与「标记范围」的用法提示（virtualEmpty）。
import { extend, detect, languageList } from '../core/lang.mjs';
import { t, fmt, title, lang, langPref, setLangValue } from '../core/locale.mjs';
import { emit } from '../core/events.mjs';
import { get, put, prefs } from '../core/prefs.mjs';
import { books } from '../core/books.mjs';
import { isDead } from '../core/handles.mjs';
import { isLoose } from '../core/sources.mjs';
import { isVirtual } from '../core/virtual.mjs';
import { handlesOf } from '../core/status.mjs';
import { $, make, localizeTree } from '../ui/dom.mjs';
import { banner } from '../ui/banner.mjs';
import { current, view } from './session.mjs';
import { pinned, preview } from './panel.mjs';
import { sortOptions, showSortChoices } from './sort.mjs';
import { atEnd } from './nav.mjs';

extend({
  staleWhy: [
    ' (browser updated: {a} → {b})',
    '（浏览器已更新：{a} → {b}）',
    '（ブラウザー更新：{a} → {b}）',
    ' (브라우저 업데이트: {a} → {b})',
  ],
  stale: [
    '{n} saved folders need access again{why}. Records, bookmarks and tags are kept — choose the folder that holds your comics to restore them.',
    '{n} 个文件夹需要重新授权{why}。记录、书签和标签都在，重新选择漫画所在的文件夹即可恢复。',
    '{n} 個のフォルダーの再許可が必要です{why}。記録・しおり・タグは残っています。漫画のあるフォルダーを選び直すと復元できます。',
    '폴더 {n}개를 다시 허용해야 합니다{why}. 기록, 책갈피, 태그는 그대로입니다. 만화가 있는 폴더를 다시 선택하면 복원됩니다.',
  ],
  langLabel: ['Language', '语言', '言語', '언어'],
  langAuto: ['Follow browser', '跟随浏览器', 'ブラウザーに合わせる', '브라우저 설정 따르기'],
  virtualEmptyTitle: [
    'This virtual book is empty',
    '这本虚拟书还没有内容',
    'この仮想ブックはまだ空です',
    '이 가상 책은 아직 비어 있습니다',
  ],
  virtualEmptyHint: [
    'Mark a range: hold Shift+F (or Shift+Enter) at two places to add everything between them to a virtual book.',
    '标记范围：在两处各长按一次 Shift+F（或 Shift+Enter），把两处之间的内容添加到虚拟书。',
    '範囲をマーク：2 か所で Shift+F（または Shift+Enter）を長押しすると、その間の内容を仮想ブックに追加できます。',
    '범위 표시: 두 곳에서 각각 Shift+F(또는 Shift+Enter)를 길게 누르면 그 사이의 내용이 가상 책에 추가됩니다.',
  ],
});
let ctx, hudTimer;
// 文件夹找不到、句柄失效的提示条：按钮的动作由 actions.mjs 按 data-act 委托（授权 / 定位原文件 / 打开书架）。
const access = banner({
  id: 'access',
  icon: 'alert',
  text: 'missing',
  hidden: true,
  role: null,
  actions: [
    { act: 'allow', key: 'allow', icon: 'unlock', primary: true },
    { act: 'locate', key: 'locate', icon: 'search' },
    { act: 'shelf', key: 'openShelf', icon: 'library' },
  ],
});
// 启动时的句柄探测完成后才记下浏览器版本（accessState）。
let probed = false;
export function markProbed() {
  probed = true;
}
export function localize() {
  document.documentElement.lang = lang;
  localizeTree();
  queueMicrotask(() => accessState());
}
export function toolsState() {
  $('bookTitle').textContent = $('bookTitle').title = $('barTitle').title = current ? title(current) : 'MangaView';
  $('empty').hidden = !!current;
  $('hud').hidden = !current;
  for (const key of ['fit', 'preview']) document.querySelector(`#bar [data-act="${key}"]`).disabled = !current;
  document.querySelector('[data-act="fit"]').setAttribute('aria-pressed', String(view.fit));
  preview(pinned);
  updateProgress();
}
// 页码、进度环和工具栏进度条；flash 表示由滚动触发，短暂显示页码浮标。
// 每次滚动都会调用：值没变就不写（同值的写入也会让样式失效）。
const shown = {};
function paint(key, value, write) {
  if (shown[key] === value) return;
  shown[key] = value;
  write(value);
}
export function updateProgress(flash = false) {
  const pos = current && view.position(),
    ratio = pos ? pos.ratio : 0,
    d = pos ? String(pos.n).length : 0;
  // 名称区：当前页 / 总页数 · 进度（已到书尾时是 n / n）；按总页数的位数预留宽度，滚动中位数变化不推动书名。
  const meta = pos
    ? `${atEnd() ? pos.n : pos.i + 1} / ${pos.n} · ${Math.round(ratio * 100)}%`
    : current
      ? `${current.pages.length} ${t('pages')}`
      : '';
  paint('meta', meta, (v) => ($('bookMeta').textContent = v));
  paint('room', pos ? `${'0'.repeat(d)} / ${'0'.repeat(d)} · 100%` : '', (v) => ($('bookMeta').dataset.room = v));
  paint('page', pos ? `${pos.i + 1} / ${pos.n}` : '', (v) => ($('pageNum').textContent = v));
  paint('empty', !!current && isVirtual(current) && !current.pages.length, (v) => {
    const el = $('virtualEmpty');
    if (el) el.hidden = !v;
  });
  paint('bar', ratio, (v) => ($('barProgress').style.transform = `scaleX(${v})`));
  paint('ring', ratio, (v) => ($('ring').style.strokeDashoffset = String(100 - v * 100)));
  if (flash && pos) {
    $('hud').classList.add('show');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => $('hud').classList.remove('show'), 1400);
  }
}
// 浏览器作废的句柄数（文件夹逐个计，散图图集算一个）。大量失效通常是浏览器更新所致：提示条说明原因并直接给出恢复入口。
const browserVer = () => /(?:Chrome|Firefox|Version)\/(\d+)/.exec(navigator.userAgent)?.[1] ?? '';
export const staleCount = () =>
  new Set(handlesOf([...books.values()]).filter(isDead)).size +
  [...books.values()].filter((b) => isLoose(b) && b.pages.some((p) => isDead(p.handle))).length;
export function accessState(show) {
  const n = staleCount(),
    was = get('ua'),
    now = browserVer(),
    bar = access.el;
  if (probed && !n && now) put('ua', now); // 记下句柄完好时的浏览器版本，失效时用来说明是哪次更新之后出的问题
  bar.classList.toggle('stale', !!n);
  access.text.textContent = n
    ? was && now && was !== now
      ? fmt('stale', { n, why: fmt('staleWhy', { a: was, b: now }) })
      : fmt('stale', { n, why: '' })
    : t('missing');
  access.buttons.allow.lastChild.textContent = t(n ? 'restoreAll' : 'allow');
  if (show && n) bar.hidden = false;
  else if (show === false && !n && bar.classList.contains('wasStale')) bar.hidden = true;
  bar.classList.toggle('wasStale', !!n);
}
function relocalize() {
  localize();
  toolsState();
  if (sortOptions.open) showSortChoices();
  ctx.redrawShelf();
  emit('lang', lang);
}
function setLang(code) {
  put('lang', code || null);
  setLangValue(code || detect(navigator.languages || [navigator.language]));
  relocalize();
}
// 没有内容的虚拟书：阅读区显示空状态与「标记范围」的用法提示（updateProgress 按当前书显示 / 隐藏）。
function virtualEmpty() {
  const box = make('section'),
    title = make('h2'),
    hint = make('p');
  box.id = 'virtualEmpty';
  box.hidden = true;
  title.dataset.t = 'virtualEmptyTitle';
  hint.dataset.t = 'virtualEmptyHint';
  title.textContent = t('virtualEmptyTitle');
  hint.textContent = t('virtualEmptyHint');
  box.append(title, hint);
  $('empty').after(box);
}
export function install(c) {
  ctx = c;
  virtualEmpty();
  prefs.sync('lang', (code) => {
    setLangValue(code || detect(navigator.languages || [navigator.language]));
    relocalize();
  });
  ctx.settings.push({
    id: 'lang',
    group: 'general',
    label: 'langLabel',
    type: 'choice',
    options: [
      { value: '', label: 'langAuto' },
      ...languageList.map((v) => ({ value: v, text: { en: 'English', zh: '中文', ja: '日本語', ko: '한국어' }[v] })),
    ],
    get: () => langPref() || '',
    set: setLang,
  });
  window.addEventListener('languagechange', () => {
    if (langPref()) return;
    setLangValue(detect(navigator.languages));
    relocalize();
  });
}
