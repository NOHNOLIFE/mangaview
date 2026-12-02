// 阅读区外壳的状态显示：书名、页码与进度（toolsState / updateProgress），文件夹找不到、句柄失效的提示条（accessState），
// 静态文案的本地化与切换界面语言（localize / setLang）。
// 没有内容的虚拟书显示空状态与「标记范围」的用法提示（virtualEmpty）。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';
import type { Lang } from '../types/prefs.ts';
import { extend, detect, languageList } from '../core/lang.ts';
import { t, fmt, title, lang, langPref, setLangValue } from '../core/locale.ts';
import { emit } from '../core/events.ts';
import { get, put, prefs } from '../core/prefs.ts';
import { books } from '../core/books.ts';
import { isDead } from '../core/handles.ts';
import { isLoose } from '../core/sources.ts';
import { isVirtual } from '../core/virtual.ts';
import { handlesOf } from '../core/status.ts';
import { $, make as rawMake, localizeTree } from '../ui/dom.ts';
import { banner as rawBanner } from '../ui/banner.ts';
import { current, view } from './session.ts';
import { pinned, preview } from './panel.ts';
import { sortOptions, showSortChoices } from './sort.ts';
import { atEnd } from './nav.ts';

interface BannerAction {
  key: string;
  tip?: string;
  icon?: string;
  iconOnly?: boolean;
  primary?: boolean;
  act?: string;
  run?: (btn: HTMLButtonElement) => void;
}
interface BannerOptions {
  id: string;
  icon: string;
  text: string;
  tone?: string;
  popover?: boolean;
  hidden?: boolean;
  role?: string | null;
  actions?: BannerAction[];
}
interface BannerHandle {
  el: HTMLDivElement;
  text: HTMLSpanElement;
  buttons: Record<string, HTMLButtonElement>;
  show(): void;
}
const make = rawMake as unknown as Ctx['make'];
const banner = rawBanner as unknown as (opts: BannerOptions) => BannerHandle;
const byId = <T extends Element = HTMLElement>(id: string) => $(id) as unknown as T;
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const cur = () => current as Book | null;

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
let ctx: Ctx, hudTimer: ReturnType<typeof setTimeout> | undefined;
// 文件夹找不到、句柄失效的提示条：按钮的动作由 actions.ts 按 data-act 委托（授权 / 定位原文件 / 打开书架）。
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
export function markProbed(): void {
  probed = true;
}
export function localize(): void {
  document.documentElement.lang = lang;
  localizeTree();
  queueMicrotask(() => accessState());
}
export function toolsState(): void {
  const book = cur();
  byId('bookTitle').textContent = byId('bookTitle').title = byId('barTitle').title = book ? title(book) : 'MangaView';
  byId('empty').hidden = !!book;
  byId('hud').hidden = !book;
  for (const key of ['fit', 'preview']) q<HTMLButtonElement>(`#bar [data-act="${key}"]`).disabled = !book;
  q('[data-act="fit"]').setAttribute('aria-pressed', String(view.fit));
  preview(pinned);
  updateProgress();
}
// 页码、进度环和工具栏进度条；flash 表示由滚动触发，短暂显示页码浮标。
// 每次滚动都会调用：值没变就不写（同值的写入也会让样式失效）。
const shown: Record<string, unknown> = {};
function paint<T>(key: string, value: T, write: (v: T) => void): void {
  if (shown[key] === value) return;
  shown[key] = value;
  write(value);
}
export function updateProgress(flash = false): void {
  const book = cur();
  const pos = book ? (view.position() as { i: number; n: number; ratio: number } | null) : null,
    ratio = pos ? pos.ratio : 0,
    d = pos ? String(pos.n).length : 0;
  // 名称区：当前页 / 总页数 · 进度（已到书尾时是 n / n）；按总页数的位数预留宽度，滚动中位数变化不推动书名。
  const meta = pos
    ? `${atEnd() ? pos.n : pos.i + 1} / ${pos.n} · ${Math.round(ratio * 100)}%`
    : book
      ? `${book.pages.length} ${t('pages')}`
      : '';
  paint('meta', meta, (v) => (byId('bookMeta').textContent = v));
  paint('room', pos ? `${'0'.repeat(d)} / ${'0'.repeat(d)} · 100%` : '', (v) => (byId('bookMeta').dataset.room = v));
  paint('page', pos ? `${pos.i + 1} / ${pos.n}` : '', (v) => (byId('pageNum').textContent = v));
  paint('empty', !!book && isVirtual(book) && !book.pages.length, (v) => {
    const el = $('virtualEmpty');
    if (el) el.hidden = !v;
  });
  paint('bar', ratio, (v) => (byId('barProgress').style.transform = `scaleX(${v})`));
  paint('ring', ratio, (v) => (byId<SVGElement>('ring').style.strokeDashoffset = String(100 - v * 100)));
  if (flash && pos) {
    byId('hud').classList.add('show');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => byId('hud').classList.remove('show'), 1400);
  }
}
// 浏览器作废的句柄数（文件夹逐个计，散图图集算一个）。大量失效通常是浏览器更新所致：提示条说明原因并直接给出恢复入口。
const browserVer = () => /(?:Chrome|Firefox|Version)\/(\d+)/.exec(navigator.userAgent)?.[1] ?? '';
export const staleCount = (): number =>
  new Set(handlesOf([...books.values()]).filter(isDead)).size +
  [...books.values()].filter((b) => isLoose(b) && b.pages.some((p) => isDead(p.handle))).length;
export function accessState(show?: boolean): void {
  const n = staleCount(),
    was = get('ua', ''),
    now = browserVer(),
    bar = access.el;
  if (probed && !n && now) put('ua', now); // 记下句柄完好时的浏览器版本，失效时用来说明是哪次更新之后出的问题
  bar.classList.toggle('stale', !!n);
  access.text.textContent = n
    ? was && now && was !== now
      ? fmt('stale', { n, why: fmt('staleWhy', { a: was, b: now }) })
      : fmt('stale', { n, why: '' })
    : t('missing');
  if (access.buttons.allow.lastChild) access.buttons.allow.lastChild.textContent = t(n ? 'restoreAll' : 'allow');
  if (show && n) bar.hidden = false;
  else if (show === false && !n && bar.classList.contains('wasStale')) bar.hidden = true;
  bar.classList.toggle('wasStale', !!n);
}
function relocalize(): void {
  localize();
  toolsState();
  if (sortOptions.open) showSortChoices();
  ctx.redrawShelf();
  emit('lang', lang);
}
function setLang(value: unknown): void {
  const code = (value || null) as Lang | null;
  put('lang', code);
  setLangValue(code || detect(navigator.languages || [navigator.language]));
  relocalize();
}
// 没有内容的虚拟书：阅读区显示空状态与「标记范围」的用法提示（updateProgress 按当前书显示 / 隐藏）。
function virtualEmpty(): void {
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
  byId('empty').after(box);
}
export function install(c: Ctx): void {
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
