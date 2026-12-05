import type { Ctx } from '../types/ctx.ts';
import type { SearchPreset } from '../types/model.ts';
import type { ShelfState } from './state.ts';
import { extend } from '../core/lang.ts';
import { clean, same } from './criteria.ts';
import { $ as byId } from '../ui/dom.ts';
import { presetMenu } from '../ui/presetmenu.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId(id) as T;

extend({
  presets: ['Search presets', '搜索预设', '検索プリセット', '검색 프리셋'],
  presetSave: [
    'Save the current search as a preset',
    '将当前搜索保存为预设',
    '現在の検索をプリセットに保存',
    '현재 검색을 프리셋으로 저장',
  ],
  presetEmpty: [
    'No search presets yet. Set a search or filters, then save them here.',
    '还没有搜索预设。设置好搜索或筛选后，可以在这里保存。',
    '検索プリセットはまだありません。検索や絞り込みを設定してからここで保存できます。',
    '아직 검색 프리셋이 없습니다. 검색어나 필터를 설정한 뒤 여기에서 저장하세요.',
  ],
  presetNothing: [
    'Set a search or filter first',
    '请先设置搜索或筛选',
    '先に検索や絞り込みを設定してください',
    '먼저 검색어나 필터를 설정하세요',
  ],
  presetUpdate: ['Update with the current search', '用当前搜索更新', '現在の検索で更新', '현재 검색으로 업데이트'],
  presetAll: ['All books (no filter)', '全部书（未筛选）', 'すべての本（絞り込みなし）', '모든 책 (필터 없음)'],
  presetNow: ['Search preset: {s}', '搜索预设：{s}', '検索プリセット：{s}', '검색 프리셋: {s}'],
  presetLeaveHint: [
    'Leave the search preset; the current search and filters stay',
    '退出搜索预设，保留当前的搜索',
    '検索プリセットを終了します（現在の検索はそのまま）',
    '검색 프리셋에서 나갑니다 (현재 검색은 유지)',
  ],
  presetBlankHint: [
    'Clear the search and all filters and leave the search preset',
    '清空搜索与全部筛选，并退出搜索预设',
    '検索とすべての絞り込みを解除し、検索プリセットを終了します',
    '검색어와 모든 필터를 지우고 검색 프리셋에서 나갑니다',
  ],
});
export function install(ctx: Ctx, S: ShelfState): void {
  const { t } = ctx;
  const shelf = ctx.shelf as HTMLDialogElement;
  const describe = (...a: Parameters<ShelfState['describe']>) => S.describe(...a);
  const filtering = () => S.filtering();
  const drawFilterUI = () => S.drawFilterUI();
  const setFilter = (...a: Parameters<ShelfState['setFilter']>) => S.setFilter(...a);
  const store = S.presets;
  const edit = (p: SearchPreset, change: (x: SearchPreset) => void) =>
    store.save((list) => {
      const x = list.find((q) => q.id === p.id);
      if (x) change(x);
    });
  const pop = $('presetPop');
  const menu = presetMenu(ctx, $('presetBtn'), pop, {
    items: store.items,
    current: store.current,
    modified: (p: SearchPreset) => !same(S.F, p.f),
    sub: (p: SearchPreset) => describe(p.f) || t('presetAll'),
    addLabel: () => (filtering() ? t('presetSave') : t('presetNothing')),
    addDisabled: () => !filtering(),
    defaultName: () => describe(S.F).slice(0, 40),
    create(name: string) {
      const p: SearchPreset = { id: crypto.randomUUID(), name, f: clean(S.F) };
      store.save((list) => list.push(p));
      store.setCurrent(p.id);
    },
    apply(p: SearchPreset) {
      $<HTMLInputElement>('tagQuery').value = '';
      setFilter(p.f, { preset: p.id });
    },
    update: (p: SearchPreset) => edit(p, (x) => (x.f = clean(S.F))),
    rename: (p: SearchPreset, name: string) => edit(p, (x) => (x.name = name)),
    remove(p: SearchPreset) {
      store.save((list) => list.splice(0, list.length, ...list.filter((x) => x.id !== p.id)));
      if (store.current() === p.id) store.setCurrent(null);
    },
    leave: () => store.setCurrent(null),
    leaveHint: 'presetLeaveHint',
    blank: () => S.clearFilters(),
    blankDisabled: () => !filtering() && !store.current(),
    blankHint: 'presetBlankHint',
    icon: 'list-search',
    changed: () => drawFilterUI(),
    empty: 'presetEmpty',
    updateLabel: 'presetUpdate',
    idle: 'presets',
    now: 'presetNow',
  });
  // 跨窗口变更时同步，避免本窗口后续保存覆盖其他窗口改动（命名中不重画）。
  store.watch(() => (shelf.open ? drawFilterUI() : menu.sync()));
  S.syncPresets = menu.sync;
}
