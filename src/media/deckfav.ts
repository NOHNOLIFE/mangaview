import { extend } from '../core/lang.ts';
import { presetMenu } from '../ui/presetmenu.ts';
import type { Ctx } from '../types/ctx.ts';
import type { FavoriteSummary } from './types.ts';

extend({
  deckFavSave: ['Save the current list', '保存当前列表', '現在のリストを保存', '현재 목록 저장'],
  deckFavName: ['List name', '列表名称', 'リスト名', '목록 이름'],
  deckFavEmpty: ['No saved lists yet', '还没有收藏的列表', '保存したリストはありません', '저장된 목록이 없습니다'],
  deckFavCount: ['{n} files', '{n} 个文件', '{n} ファイル', '파일 {n}개'],
  deckFavDelete: ['Delete', '删除', '削除', '삭제'],
  deckFavNow: ['Saved list: {s}', '收藏列表：{s}', '保存したリスト：{s}', '저장된 목록: {s}'],
  deckFavUpdate: ['Update with the current list', '用当前列表更新', '現在のリストで更新', '현재 목록으로 업데이트'],
  deckFavBlank: [
    'Blank list (empty the play list)',
    '空白列表（清空播放列表）',
    '空のリスト（再生リストを空にする）',
    '빈 목록 (재생 목록 비우기)',
  ],
  deckFavLeave: [
    'Leave the saved list (keep the current play list)',
    '退出收藏列表（保留当前播放列表）',
    '保存したリストから抜ける（現在の再生リストはそのまま）',
    '저장된 목록에서 나가기 (현재 재생 목록 유지)',
  ],
});
const GAP = 6,
  EDGE = 6;
const toggleOpen = (e: Event): boolean => (e as ToggleEvent).newState === 'open';

export interface FavoritesOptions {
  root: HTMLElement;
  button: HTMLButtonElement;
  size(): number;
  onClose?(): void;
}
export interface FavoritesHandle {
  menu: HTMLDivElement;
  open(): boolean;
  close(): void;
  refresh(): void;
}

function place(menu: HTMLElement, button: HTMLElement): void {
  const r = button.getBoundingClientRect(),
    W = innerWidth,
    H = innerHeight,
    above = r.top - GAP - EDGE,
    below = H - r.bottom - GAP - EDGE;
  menu.style.maxHeight = '';
  const h = menu.offsetHeight,
    up = h <= above || above >= below,
    room = Math.max(0, up ? above : below);
  if (h > room) menu.style.maxHeight = room + 'px';
  const w = menu.offsetWidth,
    hh = Math.min(h, room);
  menu.style.left = Math.round(Math.max(EDGE, Math.min(W - w - EDGE, r.right - w))) + 'px';
  menu.style.top = Math.round(up ? r.top - GAP - hh : r.bottom + GAP) + 'px';
}

export function favorites(ctx: Ctx, { root, button, size, onClose = () => {} }: FavoritesOptions): FavoritesHandle {
  const { t, fmt, make } = ctx;
  const favs = () => ctx.media.queue.favorites;
  const menu = make('div', 'deck-menu');
  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  root.append(menu);
  button.popoverTargetElement = menu;
  button.popoverTargetAction = 'toggle';
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  // 按钮文案由菜单 sync 维护，不随面板 data-label 统一覆盖。
  delete button.dataset.label;
  const isOpen = (): boolean => menu.matches(':popover-open');
  const close = (): void => {
    if (isOpen()) menu.hidePopover();
  };
  const pm = presetMenu(ctx, button, menu, {
    items: () => favs().list(),
    current: () => favs().current()?.id,
    modified: () => !!favs().current()?.modified,
    sub: (f: FavoriteSummary) => fmt('deckFavCount', { n: f.count }),
    addLabel: () => t('deckFavSave'),
    addDisabled: () => !favs().defaultName(),
    defaultName: () => favs().defaultName(),
    create: (name: string) => favs().save(name),
    tryApply: (f: FavoriteSummary) => favs().load(f.id),
    update: (f: FavoriteSummary) => favs().update(f.id),
    rename: (f: FavoriteSummary, name: string) => favs().rename(f.id, name),
    remove: (f: FavoriteSummary) => favs().remove(f.id),
    leave: () => favs().leave(),
    blank: () => ctx.media.queue.clear(),
    blankDisabled: () => !size(),
    changed() {},
    icon: 'star',
    empty: 'deckFavEmpty',
    updateLabel: 'deckFavUpdate',
    idle: 'deckFav',
    now: 'deckFavNow',
    gone: 'qFavGone',
    nameHint: 'deckFavName',
    blankLabel: 'deckFavBlank',
    leaveLabel: 'deckFavLeave',
    renameLabel: 'presetRename',
    deleteLabel: 'deckFavDelete',
    saved: null,
    keys: true,
    place,
  });
  menu.addEventListener('toggle', (e) => {
    const open = toggleOpen(e);
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      if (button.matches(':focus-visible')) menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    } else onClose();
  });
  pm.sync();
  return { menu, open: isOpen, close, refresh: pm.sync };
}
