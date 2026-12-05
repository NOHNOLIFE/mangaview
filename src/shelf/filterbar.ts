// 书架筛选工具条、折叠面板与条件摘要的交互。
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
    // 清除按钮无条件时禁用而不移除，以保持工具条宽度固定。
    byId('filterBadge').textContent = n ? String(n) : '';
    toggle.classList.toggle('on', n > 0);
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    toggle.title = t(panel.hidden ? 'filters' : 'filtersHide');
    toggle.setAttribute('aria-label', t('filters'));
    byId<HTMLButtonElement>('clearBtn').disabled = !filtering() && !S.presets.current();
    // 图标说明需随界面语言动态设置，不能写死在静态 HTML 标签里。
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
    // 关键词已在搜索框内显示，摘要里不重复列出。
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
    S.syncPresets();
  }
  byId('tagMore').onclick = () => {
    tagsOpen = !tagsOpen;
    drawFilterUI();
  };
  byId('markedToggle').onclick = () => setFilter({ ...S.F, marked: !S.F.marked });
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
  S.onEscape((e) => {
    if (target(e).closest?.('.pp-name')) return false;
    const open = shelf.querySelector<HTMLElement>(':popover-open');
    if (!open) return false;
    const btn = byId({ presetPop: 'presetBtn', setPop: 'setBtn', sortPop: 'sortBtn' }[open.id] ?? 'bulkBtn');
    open.hidePopover();
    btn.focus();
    return true;
  });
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
