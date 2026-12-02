// 书架筛选：筛选条件的状态（关键词、页数、评分、标签、书签、类型）与持久化、按条件匹配书（ctx.matchFilter）、当前列表的书、条件的文字说明；
// 搜索预设的存取（S.presets，presetstore.ts）。筛选界面见 filterbar.ts，预设菜单见 presets.ts，条件的纯逻辑（含匹配规则）见 criteria.ts。
import type { Ctx } from '../types/ctx.ts';
import type { Book, ShelfFilter } from '../types/model.ts';
import type { FilterPart, SetFilterOptions, ShelfState, ShelfViewTab } from './types.ts';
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
  // 过期书只出现在“过期书籍”里，其他列表不显示，避免被当成可读的书。
  // expired：判断过期的函数（重画时传入这一次已判过的结果）。
  const inView = (b: Book, v: ShelfViewTab = S.view, expired: (book: Book) => boolean = ctx.expired): boolean =>
    expired(b) ? v === 'expired' : v === 'all' || b.place === v;

  // ---- 筛选：关键词、页数、评分、标签、只看有书签、类型。条件持久保存（去抖写入），在书架 / 书库 / 所有书籍之间切换时保持；
  // 上一本 / 下一本和书架书签列表也只在符合条件的书里进行（ctx.matchFilter，见 reader/session.ts 的 readingList）。
  S.F = clean(get('shelfFilter'));
  // 搜索预设：列表 shelfPresets，当前预设 shelfPreset（布局类偏好，各窗口各自的）。
  ctx.prefs.add('shelfPreset');
  S.presets = presetStore(ctx, {
    key: 'shelfPresets',
    currentKey: 'shelfPreset',
    // TODO(type): presetstore.ts（nocheck）把 extra 推断成 () => ({})，实际传入原始项 p。
    clean: (v: unknown) => cleanList(v, ((p: { f?: unknown }) => ({ f: clean(p.f) })) as unknown as () => object),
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
  // 筛选面板里生效的条件数（工具条按钮上的角标）。
  const extraFilters = (): number => parts(S.F).length;
  // soon：键盘输入时的重画合并到下一帧（S.drawSoon），其余同步重画。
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
  // 一项条件（criteria.ts 的 parts）的文字：标签 #x，页数 / 评分范围，有书签，类型；f 默认是当前条件。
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
