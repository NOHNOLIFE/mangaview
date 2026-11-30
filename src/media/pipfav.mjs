// 画中画面板按钮行最右的「收藏列表」按钮与菜单（pipview.mjs 装配；数据是 ctx.media.queue.favorites，见 queue.mjs 与 queuefav.mjs）。
// 菜单与书架的预设是同一份实现（ui/presetmenu.mjs，开发约定「预设行为一致」）：头部三个纯图标按钮「保存当前列表」「空白列表」「退出收藏列表」、
// 已收藏的列表（点击即载入并播放，当前的打勾、列表被改动后标出「已修改」并可「用当前列表更新」，可改名、删除）、多于 6 个时的搜索框。
// 这里只是它的适配器，并补上画中画窗口的几处不同：
// - 菜单是 popover，建在面板所在的文档里；贴着按钮弹出（上方放得下放上方，否则放在空间大的一侧，限高、菜单里滚动），右沿与按钮对齐、夹在窗口内（用菜单所在窗口的尺寸）。
// - 键盘操作模式：↑ ↓ 在按钮之间移动焦点；菜单里的按键不传到面板的按键处理（不会切换播放、移动列表的选中项）。
// - 提示写在菜单里（一项都找不到时说明「收藏的列表已不存在」，列表不变），不弹到主窗口的通知条；保存成功不另行提示。
// - 「空白列表」清空播放列表（queue.clear()：停止后台播放、取消当前曲目、脱离当前收藏），不确认（不删除任何书）；列表为空时置灰。
// - 收藏或列表变了（'queue' 的 'favorites' / 'list'）时 refresh() 重画按钮的状态，菜单开着且没有在编辑名称就重画菜单。
// favorites(ctx, {root, button, size, onClose}) → {menu, refresh(), open(), close()}；size() 为播放列表的项数（空白列表按钮据此置灰，不为此重算整个列表）；
// onClose 在菜单收起时调用（功能栏据此决定是否淡出）。
import { extend } from '../core/lang.mjs';
import { presetMenu } from '../ui/presetmenu.mjs';

extend({
  pipFavSave: ['Save the current list', '保存当前列表', '現在のリストを保存', '현재 목록 저장'],
  pipFavName: ['List name', '列表名称', 'リスト名', '목록 이름'],
  pipFavEmpty: ['No saved lists yet', '还没有收藏的列表', '保存したリストはありません', '저장된 목록이 없습니다'],
  pipFavCount: ['{n} files', '{n} 个文件', '{n} ファイル', '파일 {n}개'],
  pipFavRename: ['Rename', '改名', '名前を変更', '이름 바꾸기'],
  pipFavDelete: ['Delete', '删除', '削除', '삭제'],
  pipFavNow: ['Saved list: {s}', '收藏列表：{s}', '保存したリスト：{s}', '저장된 목록: {s}'],
  pipFavUpdate: ['Update with the current list', '用当前列表更新', '現在のリストで更新', '현재 목록으로 업데이트'],
  pipFavBlank: [
    'Blank list (empty the play list)',
    '空白列表（清空播放列表）',
    '空のリスト（再生リストを空にする）',
    '빈 목록 (재생 목록 비우기)',
  ],
  pipFavLeave: [
    'Leave the saved list (keep the current play list)',
    '退出收藏列表（保留当前播放列表）',
    '保存したリストから抜ける（現在の再生リストはそのまま）',
    '저장된 목록에서 나가기 (현재 재생 목록 유지)',
  ],
});
const GAP = 6,
  EDGE = 6;

// 贴着按钮：上方放得下放上方，否则放在空间大的一侧（限高、菜单里滚动）；右沿与按钮对齐，夹在窗口内。
function place(menu, button) {
  const win = menu.ownerDocument.defaultView,
    r = button.getBoundingClientRect(),
    W = win.innerWidth,
    H = win.innerHeight,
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

export function favorites(ctx, { root, button, size, onClose = () => {} }) {
  const { t, fmt, make } = ctx;
  const favs = () => ctx.media.queue.favorites;
  const menu = make('div', 'pip-menu');
  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  root.append(menu);
  button.popoverTargetElement = menu;
  button.popoverTargetAction = 'toggle';
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  // 按钮的文字由菜单的 sync 维护（不随面板的 data-label）。
  delete button.dataset.label;
  const isOpen = () => menu.matches(':popover-open');
  const close = () => isOpen() && menu.hidePopover();
  const pm = presetMenu(ctx, button, menu, {
    items: () => favs().list(),
    current: () => favs().current()?.id,
    modified: () => !!favs().current()?.modified,
    sub: (f) => fmt('pipFavCount', { n: f.count }),
    addLabel: () => t('pipFavSave'),
    addDisabled: () => !favs().defaultName(),
    defaultName: () => favs().defaultName(),
    create: (name) => favs().save(name),
    tryApply: (f) => favs().load(f.id),
    update: (f) => favs().update(f.id),
    rename: (f, name) => favs().rename(f.id, name),
    remove: (f) => favs().remove(f.id),
    leave: () => favs().leave(),
    blank: () => ctx.media.queue.clear(),
    blankDisabled: () => !size(),
    changed() {},
    icon: 'star',
    empty: 'pipFavEmpty',
    updateLabel: 'pipFavUpdate',
    idle: 'pipFav',
    now: 'pipFavNow',
    gone: 'qFavGone',
    nameHint: 'pipFavName',
    blankLabel: 'pipFavBlank',
    leaveLabel: 'pipFavLeave',
    renameLabel: 'pipFavRename',
    deleteLabel: 'pipFavDelete',
    saved: null,
    keys: true,
    place,
  });
  menu.addEventListener('toggle', (e) => {
    const open = e.newState === 'open';
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      if (button.matches(':focus-visible')) menu.querySelector('button:not(:disabled)')?.focus();
    } else onClose();
  });
  pm.sync();
  return { menu, open: isOpen, close, refresh: pm.sync };
}
