// 书架的筛选界面：一行主工具条（搜索框、筛选面板开关、清除）、可折叠的筛选面板（页数、评分、书签、类型、标签）、
// 面板收起时的生效条件摘要，以及书架内的搜索快捷键与弹出层的 Esc。筛选状态见 filter.ts。
// 页数、评分各排成「图标 [最小]–[最大]」：图标在输入框外、不可点击（index.html 的 .nf-icon，悬停显示「页数」/「评分」，在 drawFilterUI 里随语言设置），
// 输入框不写 placeholder，悬停显示最少页数 / 最多页数 / 最低评分 / 最高评分（data-label，aria-label 同）；页数的图标（双页）在这里登记，评分用五角星。
import type { Ctx } from '../types/ctx.ts';
import type { Book, PageKind } from '../types/model.ts';
import type { ShelfState, TagCount } from './state.ts';
import { norm } from '../core/match.ts';
import { extend } from '../core/lang.ts';
import { EMPTY, PART_RESET, parts, normTag } from './criteria.ts';
import { $ } from '../ui/dom.ts';

extend({
  moreTags: ['Show all ({n} more)', '展开全部（还有 {n} 个）', 'すべて表示（あと {n} 個）', '모두 보기 ({n}개 더)'],
  lessTags: ['Show less', '收起', '閉じる', '접기'],
  filtersHide: ['Hide filters', '收起筛选', '絞り込みを閉じる', '필터 접기'],
  fPages: ['Pages', '页数', 'ページ数', '쪽수'],
  fRating: ['Rating', '评分', '評価', '평점'],
  filterOn: ['Filtered', '筛选中', '絞り込み中', '필터 적용 중'],
});
/** 事件目标（这些监听都挂在元素内，target 一定是元素）。 */
const target = (e: Event): HTMLElement => e.target as HTMLElement;
const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;
export function install(ctx: Ctx, S: ShelfState): void {
  const { t, fmt, make, get, put, shelf } = ctx;
  const setFilter: ShelfState['setFilter'] = (next, opts) => S.setFilter(next, opts);
  const extraFilters = () => S.extraFilters();
  const filtering = () => S.filtering();
  const allTags: ShelfState['allTags'] = (filter) => S.allTags(filter);
  const inView = (b: Book) => S.inView(b);
  const chip: ShelfState['chip'] = (tag, opts) => S.chip(tag, opts);
  const partText: ShelfState['partText'] = (part, filter) => S.partText(part, filter);
  const setActive: ShelfState['setActive'] = (id, opts) => S.setActive(id, opts);
  // ---- 筛选界面：一行主工具条；页数、评分、书签、类型、标签在可折叠的筛选面板里；面板收起且有筛选时，下方一行显示生效的条件（各条可单独移除）。
  const panel = byId('filterPanel'),
    toggle = byId('filterToggle');
  let tagsOpen = false;
  function showPanel(open: boolean): void {
    panel.hidden = !open;
    put('shelfPanel', open);
    drawFilterUI();
  }
  toggle.onclick = () => showPanel(!!panel.hidden);
  panel.hidden = !get('shelfPanel');
  function toggleTag(tag: string): void {
    const k = norm(tag),
      has = S.F.tags.some((x) => norm(x) === k);
    setFilter({ ...S.F, tags: has ? S.F.tags.filter((x) => norm(x) !== k) : [...S.F.tags, tag] }, { inputs: false });
  }
  // 标签：当前列表中的标签按使用次数排列，已选的排在最前（即使当前列表里没有）。默认只显示一行，可展开或搜索。
  function drawTags(): void {
    const tags = allTags((b) => inView(b)),
      counts = new Map(tags),
      on = new Set(S.F.tags.map(normTag)),
      q = norm(byId<HTMLInputElement>('tagQuery').value);
    const items: Array<[string, TagCount]> = [
      ...S.F.tags.map((x): [string, TagCount] => [normTag(x), { tag: x, n: counts.get(normTag(x))?.n ?? 0 }]),
      ...tags.filter(([k]) => !on.has(k)),
    ].filter(([k]) => !q || k.includes(q));
    byId('tagSection').hidden = !tags.length && !S.F.tags.length;
    const bar = byId('tagBar');
    bar.classList.toggle('collapsed', !tagsOpen && !q);
    bar.replaceChildren(
      ...items
        .slice(0, 300)
        .map(([k, { tag, n }]) => chip(tag, { count: n, pressed: on.has(k), onclick: () => toggleTag(tag) })),
    );
    const more = byId('tagMore');
    more.hidden = true;
    if (!q) {
      const kids = [...bar.children] as HTMLElement[],
        top = kids[0]?.offsetTop ?? 0,
        hidden = tagsOpen ? 0 : kids.filter((c) => c.offsetTop > top + 4).length + Math.max(0, items.length - 300);
      if (tagsOpen || hidden) {
        more.hidden = false;
        more.textContent = tagsOpen ? t('lessTags') : fmt('moreTags', { n: hidden });
      }
    }
  }
  function drawFilterUI(): void {
    const n = extraFilters();
    // 工具条按钮都只显示图标（文字在提示里），宽度固定：角标叠在按钮角上，“清除筛选”无条件时禁用而不移除。
    byId('filterBadge').textContent = n ? String(n) : '';
    toggle.classList.toggle('on', n > 0);
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    toggle.title = t(panel.hidden ? 'filters' : 'filtersHide');
    toggle.setAttribute('aria-label', t('filters'));
    byId<HTMLButtonElement>('clearBtn').disabled = !filtering() && !S.presets.current();
    // 页数、评分前的图标：说明随界面语言（不是 index.html 的静态标签），整组的 aria-label 同。
    for (const [id, key] of [
      ['pageRange', 'fPages'],
      ['rateRange', 'fRating'],
    ]) {
      byId(id).setAttribute('aria-label', t(key));
      byId(id).querySelector<HTMLElement>('.nf-icon')!.title = t(key);
    }
    byId('markedToggle').setAttribute('aria-pressed', String(S.F.marked));
    for (const b of byId('kindFilter').querySelectorAll<HTMLElement>('[data-kind]'))
      b.setAttribute('aria-pressed', String(S.F.kinds.includes(b.dataset.kind as PageKind)));
    if (!panel.hidden) drawTags(); // 标签栏只在筛选面板展开时建（数千本书时统计标签不便宜）
    // 生效条件摘要（关键词就在搜索框里，不重复显示）
    const sum = byId('filterSummary');
    sum.hidden = !panel.hidden || !n;
    if (!sum.hidden) {
      sum.replaceChildren(
        make('span', 'flabel', t('filterOn')),
        ...parts(S.F).map((p) =>
          p.type === 'tag'
            ? chip(p.tag, { remove: () => toggleTag(p.tag) })
            : chip(partText(p), { plain: true, remove: () => setFilter({ ...S.F, ...PART_RESET[p.type] }) }),
        ),
      );
    }
    // 预设按钮的状态（打开着的菜单一并重画）见 ui/presetmenu.ts。
    S.syncPresets();
  }
  byId('tagMore').onclick = () => {
    tagsOpen = !tagsOpen;
    drawFilterUI();
  };
  byId('markedToggle').onclick = () => setFilter({ ...S.F, marked: !S.F.marked });
  // 类型：图片 / 视频 / 音频，可多选，全不选等于不限。
  byId('kindFilter').onclick = (e) => {
    const b = target(e).closest<HTMLElement>('[data-kind]');
    if (!b) return;
    const k = b.dataset.kind as PageKind;
    setFilter({ ...S.F, kinds: S.F.kinds.includes(k) ? S.F.kinds.filter((x) => x !== k) : [...S.F.kinds, k] });
  };
  function clearFilters(): void {
    byId<HTMLInputElement>('tagQuery').value = '';
    setFilter(EMPTY, { preset: null });
  }
  const form = byId<HTMLFormElement>('filters');
  form.oninput = (e) => {
    if (target(e).id === 'tagQuery') {
      drawFilterUI();
      return;
    }
    if (!['query', 'min', 'max', 'rmin', 'rmax'].includes(target(e).id)) return;
    const v = (id: string) => byId<HTMLInputElement>(id).value;
    setFilter(
      { ...S.F, q: v('query'), min: v('min'), max: v('max'), rmin: v('rmin'), rmax: v('rmax') },
      { inputs: false, soon: true },
    );
  };
  form.onreset = () => queueMicrotask(clearFilters);
  form.onsubmit = (e) => e.preventDefault();
  // 弹出层打开时 Esc 只关闭弹出层，不关闭整个书架。
  S.onEscape((e) => {
    if (target(e).closest?.('.pp-name')) return false;
    const open = shelf.querySelector<HTMLElement>(':popover-open');
    if (!open) return false;
    const btn = byId({ presetPop: 'presetBtn', setPop: 'setBtn', sortPop: 'sortBtn' }[open.id] ?? 'bulkBtn');
    open.hidePopover();
    btn.focus();
    return true;
  });
  // 搜索框快捷键：/ 或 Ctrl+F 聚焦；在搜索框里按 ↓ 回到列表，Esc 先清空关键词、再回到列表。
  shelf.addEventListener('keydown', (e) => {
    const typing = target(e).closest('input,select,textarea');
    if (
      !typing &&
      ((e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f'))
    ) {
      e.preventDefault();
      byId<HTMLInputElement>('query').focus();
      byId<HTMLInputElement>('query').select();
      return;
    }
    if (target(e).id === 'query' && (e.key === 'ArrowDown' || e.key === 'Escape')) {
      e.preventDefault();
      if (e.key === 'Escape' && byId<HTMLInputElement>('query').value) {
        byId<HTMLInputElement>('query').value = '';
        setFilter({ ...S.F, q: '' }, { inputs: false });
        return;
      }
      if (S.activeId) setActive(S.activeId, { focus: true, scroll: 'nearest' });
    }
  });
  S.panelOpen = () => !panel.hidden;
  S.drawFilterUI = drawFilterUI;
  S.clearFilters = clearFilters;
}
