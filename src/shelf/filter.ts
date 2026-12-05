import type { Ctx } from '../types/ctx.ts';
import type { Book, ShelfFilter } from '../types/model.ts';
import type { ShelfViewTab } from './types.ts';
import type { FilterPart, SetFilterOptions, ShelfState } from './state.ts';
import { extend } from '../core/lang.ts';
import { clean, KIND_LABEL, parts, filtering as isFiltering, compileFilter } from './criteria.ts';
import { presetStore, cleanList } from './presetstore.ts';
import { $ } from '../ui/dom.ts';

extend({
  pagesFrom: ['≥ {n} pages', '≥ {n} 页', '{n} ページ以上', '{n}쪽 이상'],
  pagesTo: ['≤ {n} pages', '≤ {n} 页', '{n} ページ以下', '{n}쪽 이하'],
  pagesRange: ['{a}–{b} pages', '{a}–{b} 页', '{a}〜{b} ページ', '{a}–{b}쪽'],
  rateFrom: ['Rating ≥ {n}', '评分 ≥ {n}', '評価 {n} 以上', '평점 {n} 이상'],
  rateTo: ['Rating ≤ {n}', '评分 ≤ {n}', '評価 {n} 以下', '평점 {n} 이하'],
  rateRange: ['Rating {a}–{b}', '评分 {a}–{b}', '評価 {a}〜{b}', '평점 {a}–{b}'],
});
const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;
export function install(ctx: Ctx, S: ShelfState): void {
  const { books, t, fmt, get, put } = ctx;
  const draw = (reason?: string) => S.draw(reason);
  const inOrder = (list: Book[]) => S.inOrder(list);
  // 过期书只出现在“过期书籍”视图，避免被当成可读的书；expired 参数可传入单次重画缓存的判定结果。
  const inView = (b: Book, v: ShelfViewTab = S.view, expired: (book: Book) => boolean = ctx.expired): boolean =>
    expired(b) ? v === 'expired' : v === 'all' || b.place === v;

  S.F = clean(get('shelfFilter'));
  ctx.prefs.add('shelfPreset');
  S.presets = presetStore(ctx, {
    key: 'shelfPresets',
    currentKey: 'shelfPreset',
    clean: (v: unknown) => cleanList(v, (p) => ({ f: clean(p.f) })),
  });
  let saveTimer = 0;
  const storeFilter = (): void => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushFilter, 600);
  };
  function flushFilter() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    put('shelfFilter', S.F);
  }
  let test = compileFilter(S.F);
  const matches = (b: Book): boolean => test(b, ctx.title);
  ctx.matchFilter = matches;
  const filtering = (): boolean => isFiltering(S.F);
  ctx.filtering = filtering; // 总控栏（reader/controlbar.ts）据此标出“只在筛选结果内切书”
  const extraFilters = (): number => parts(S.F).length;
  // soon 将重画合并到下一帧，供连续输入节流。
  function setFilter(
    next: Partial<ShelfFilter> | null | undefined,
    { preset, inputs = true, soon = false }: SetFilterOptions = {},
  ): void {
    S.F = clean(next);
    if (preset !== undefined) S.presets.setCurrent(preset);
    test = compileFilter(S.F);
    storeFilter();
    if (inputs) syncInputs();
    if (soon) S.drawSoon('filter');
    else draw('filter');
  }
  function syncInputs(): void {
    byId<HTMLInputElement>('query').value = S.F.q;
    byId<HTMLInputElement>('min').value = S.F.min;
    byId<HTMLInputElement>('max').value = S.F.max;
    byId<HTMLInputElement>('rmin').value = S.F.rmin;
    byId<HTMLInputElement>('rmax').value = S.F.rmax;
  }
  syncInputs();
  function filtered(expired?: (book: Book) => boolean): Book[] {
    return inOrder([...books.values()].filter((b) => inView(b, S.view, expired) && matches(b)));
  }
  const range = (lo: string, hi: string, both: string, from: string, to: string): string =>
    lo && hi ? fmt(both, { a: lo, b: hi }) : lo ? fmt(from, { n: lo }) : hi ? fmt(to, { n: hi }) : '';
  function partText(p: FilterPart, f: ShelfFilter = S.F): string {
    switch (p.type) {
      case 'tag':
        return '#' + p.tag;
      case 'pages':
        return range(f.min, f.max, 'pagesRange', 'pagesFrom', 'pagesTo');
      case 'rate':
        return range(f.rmin, f.rmax, 'rateRange', 'rateFrom', 'rateTo');
      case 'marked':
        return t('hasBookmarks');
      case 'kinds':
        return f.kinds.map((k) => t(KIND_LABEL[k])).join(' / ');
    }
  }
  const describe = (f: ShelfFilter): string =>
    [f.q.trim() && '“' + f.q.trim() + '”', ...parts(f).map((p) => partText(p, f))].filter(Boolean).join(' · ');
  S.inView = inView;
  S.storeFilter = storeFilter;
  S.flushFilter = flushFilter;
  S.filtering = filtering;
  S.extraFilters = extraFilters;
  S.setFilter = setFilter;
  S.filtered = filtered;
  S.partText = partText;
  S.describe = describe;
}
