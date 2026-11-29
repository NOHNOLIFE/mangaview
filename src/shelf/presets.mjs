// 搜索预设（界面上叫「搜索条件预设」）：把当前搜索与筛选条件存为预设，点选应用并停留在该预设上，条件改动后标出「已修改」并可用当前条件更新，
// 可命名、重命名、删除；「空白预设」清空搜索与全部筛选条件并脱离当前预设（S.clearFilters，不确认）；「退出预设」离开当前预设、不清空条件。
// 别的窗口改了预设时重新读入。图标是「列表 + 放大镜」（list-search，按钮与菜单里未选中的行；五角星只表示评分）。
// 菜单与按钮状态是与书架预设（shelfsets.mjs）共用的 presetmenu.mjs。
import { extend } from '../core/lang.mjs';
import { clean, same } from './criteria.mjs';
import { $ } from './util.mjs';
import { presetMenu } from './presetmenu.mjs';
import { addIcons } from '../ui/icons.mjs';

extend({
  presets: ['Search presets', '搜索条件预设', '検索条件プリセット', '검색 조건 프리셋'],
  presetSave: [
    'Save the current search as a preset',
    '将当前搜索条件保存为预设',
    '現在の検索条件をプリセットに保存',
    '현재 검색 조건을 프리셋으로 저장',
  ],
  presetEmpty: [
    'No search presets yet. Set a search or filters, then save them here.',
    '还没有搜索条件预设。设置好搜索或筛选条件后，可以在这里保存。',
    '検索条件プリセットはまだありません。検索や絞り込みを設定してからここで保存できます。',
    '아직 검색 조건 프리셋이 없습니다. 검색어나 필터를 설정한 뒤 여기에서 저장하세요.',
  ],
  presetNothing: [
    'Set a search or filter first',
    '请先设置搜索或筛选条件',
    '先に検索や絞り込みを設定してください',
    '먼저 검색어나 필터를 설정하세요',
  ],
  presetUpdate: [
    'Update with the current search',
    '用当前搜索条件更新',
    '現在の検索条件で更新',
    '현재 검색 조건으로 업데이트',
  ],
  presetAll: ['All books (no filter)', '全部书籍（无筛选）', 'すべての本（絞り込みなし）', '모든 책 (필터 없음)'],
  presetNow: ['Search preset: {s}', '搜索条件预设：{s}', '検索条件プリセット：{s}', '검색 조건 프리셋: {s}'],
  presetLeaveHint: [
    'Leave the search preset; the current search and filters stay',
    '退出搜索条件预设，保留当前的搜索条件',
    '検索条件プリセットを終了します（現在の検索条件はそのまま）',
    '검색 조건 프리셋에서 나갑니다 (현재 검색 조건은 유지)',
  ],
  presetBlankHint: [
    'Clear the search and all filters and leave the search preset',
    '清空搜索与全部筛选条件，并退出搜索条件预设',
    '検索とすべての絞り込みを解除し、検索条件プリセットを終了します',
    '검색어와 모든 필터를 지우고 검색 조건 프리셋에서 나갑니다',
  ],
});
addIcons({
  'list-search': '<path d="M3 6h13M3 12h7M3 18h7"/><circle cx="16" cy="15" r="3.5"/><path d="m18.6 17.6 2.9 2.9"/>',
});
export function install(ctx, S) {
  const { t, shelf } = ctx;
  const describe = (...a) => S.describe(...a);
  const filtering = (...a) => S.filtering(...a);
  const storeFilter = (...a) => S.storeFilter(...a);
  const savePresets = (...a) => S.savePresets(...a);
  const drawFilterUI = (...a) => S.drawFilterUI(...a);
  const setFilter = (...a) => S.setFilter(...a);
  const loadPresets = (...a) => S.loadPresets(...a);
  const pop = $('presetPop');
  const menu = presetMenu(ctx, $('presetBtn'), pop, {
    items: () => S.presets,
    current: () => S.presetId,
    modified: (p) => !same(S.F, p.f),
    sub: (p) => describe(p.f) || t('presetAll'),
    addLabel: () => (filtering() ? t('presetSave') : t('presetNothing')),
    addDisabled: () => !filtering(),
    defaultName: () => describe(S.F).slice(0, 40),
    create(name) {
      const p = { id: crypto.randomUUID(), name, f: clean(S.F) };
      S.presets.push(p);
      S.presetId = p.id;
      savePresets();
      storeFilter();
    },
    apply(p) {
      $('tagQuery').value = '';
      setFilter(p.f, { preset: p.id });
    },
    update(p) {
      p.f = clean(S.F);
      savePresets();
    },
    rename(p, name) {
      p.name = name;
      savePresets();
    },
    remove(p) {
      S.presets = S.presets.filter((x) => x !== p);
      if (S.presetId === p.id) {
        S.presetId = null;
        storeFilter();
      }
      savePresets();
    },
    // 退出预设：只离开当前预设，搜索与筛选条件不动。
    leave() {
      S.presetId = null;
      storeFilter();
    },
    leaveHint: 'presetLeaveHint',
    // 空白预设：清空搜索与全部筛选条件并脱离当前预设；没有条件也没有当前预设时置灰。
    blank: () => S.clearFilters(),
    blankDisabled: () => !filtering() && !S.presetId,
    blankHint: 'presetBlankHint',
    icon: 'list-search',
    changed: () => drawFilterUI(),
    empty: 'presetEmpty',
    updateLabel: 'presetUpdate',
    idle: 'presets',
    now: 'presetNow',
  });
  // 别的窗口改了预设：重新读入，之后在本窗口保存时不会覆盖掉它们（正在命名时先不重画）。
  ctx.on('storage', (key) => {
    if (key !== 'shelfPresets') return;
    S.presets = loadPresets();
    if (S.presetId && !S.presets.some((p) => p.id === S.presetId)) S.presetId = null;
    if (shelf.open) drawFilterUI();
    else menu.sync();
  });
  S.drawPresets = menu.draw;
  S.syncPresets = menu.sync;
}
