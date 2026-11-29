// 画中画面板按钮行最右的「收藏列表」按钮与菜单（pipview.mjs 装配；数据是 ctx.media.queue.favorites，见 queue.mjs）。
// - 按钮点击打开 / 关闭菜单（popover，建在面板所在的文档里；点菜单外、Esc 收起）。菜单贴着按钮弹出（上方放得下放上方，否则下方），
//   右沿与按钮对齐、夹在窗口内，列表长时在菜单里滚动。
// - 第一行三个纯图标按钮（文字在 tooltip 与 aria-label；始终占位，不可用时置灰；开发约定「预设行为一致」），从左到右：
//   「保存当前列表」（plus，主要操作的样式、占满剩余宽度）：点击后这一行就地变成名称输入框（默认名 favorites.defaultName()），回车保存、Esc 取消；
//   当前列表没有可保存的项时不可用。
//   「空白列表」（blank，「空白预设」）：清空播放列表（queue.clear()：停止后台播放、取消当前曲目、脱离当前收藏），不确认（不删除任何书）；列表为空时置灰。
//   「退出收藏列表」（exit，「退出预设」）：有当前收藏时可用；点击后脱离当前收藏（favorites.leave()：按钮不再高亮、菜单里没有打勾项），
//   播放列表与播放状态原样不动。这两个点击后菜单保持打开并重画。
// - 其下是已收藏的列表（名称、项数，按保存顺序）：点击即载入并播放（载入后菜单收起；一项都找不到时在菜单里说明，列表不变），
//   每个有「改名」（就地编辑，回车保存、Esc 取消）和「删除」。没有收藏时是一句说明。
// - 与书架预设、搜索预设同一种交互（开发约定「预设行为一致」，当前收藏的规则在 queue.mjs）：载入或保存后停留在它上面——按钮为强调色、
//   提示里写明收藏名，菜单里那一项打勾、按下；列表之后被改动时按钮带圆点、提示与那一项注明「已修改」，那一项多一个「用当前列表更新」。
// - 菜单里 ↑ ↓ 在按钮之间移动焦点；菜单里的按键不传到面板的按键处理（不会切换播放、移动列表的选中项）。
// - 收藏或列表变了（'queue' 的 'favorites' / 'list'）时重画按钮的状态，菜单开着且没有在编辑名称就重画菜单。
// favorites(ctx, {root, button, onClose}) → {menu, refresh(), open(), close()}；onClose 在菜单收起时调用（功能栏据此决定是否淡出）。
import { extend } from '../core/lang.mjs';
import { addIcons } from '../ui/icons.mjs';

extend({
  pipFavSave: ['Save the current list', '保存当前列表', '現在のリストを保存', '현재 목록 저장'],
  pipFavName: ['List name', '列表名称', 'リスト名', '목록 이름'],
  pipFavEmpty: ['No saved lists yet', '还没有收藏的列表', '保存したリストはありません', '저장된 목록이 없습니다'],
  pipFavCount: ['{n} files', '{n} 个文件', '{n} ファイル', '파일 {n}개'],
  pipFavRename: ['Rename', '改名', '名前を変更', '이름 바꾸기'],
  pipFavDelete: ['Delete', '删除', '削除', '삭제'],
  pipFavNow: ['Saved list: {s}', '收藏列表：{s}', '保存したリスト：{s}', '저장된 목록: {s}'],
  pipFavModified: ['modified', '已修改', '変更あり', '수정됨'],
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
// 「空白预设」的图标（书架预设、搜索预设共用同一个 id）。
addIcons({ blank: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 3"/>' });
const GAP = 6,
  EDGE = 6;
const FIRST = 'button:not(:disabled)'; // 菜单重画后焦点落到的第一个可用按钮

export function favorites(ctx, { root, button, onClose = () => {} }) {
  const { t, fmt, make, icon } = ctx;
  const F = () => ctx.media.queue.favorites;
  const menu = make('div', 'pip-menu');
  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  root.append(menu);
  button.popoverTargetElement = menu;
  button.popoverTargetAction = 'toggle';
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  let editing = null, // 正在命名的收藏 id，'new' 为保存当前列表
    note = ''; // 载入失败的说明
  const isOpen = () => menu.matches(':popover-open');
  // 按钮：停留在某个收藏上时为强调色（.on），列表已修改时带圆点（.modified），提示写明收藏名。文字由这里维护（不随面板的 data-label）。
  delete button.dataset.label;
  function paintButton() {
    const c = F().current(),
      s = c ? fmt('pipFavNow', { s: c.name + (c.modified ? ' (' + t('pipFavModified') + ')' : '') }) : t('pipFav');
    button.classList.toggle('on', !!c);
    button.classList.toggle('modified', !!c?.modified);
    if (button.title !== s) button.title = s;
    if (button.getAttribute('aria-label') !== s) button.setAttribute('aria-label', s);
  }

  function item(cls, label, fn) {
    const b = make('button', 'pip-menu-item ' + cls);
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    if (label) b.append(label);
    b.addEventListener('click', fn);
    return b;
  }
  function small(name, label, fn, cls = '') {
    const b = ctx.iconButton(name, label, fn, 'pip-menu-ib ' + cls);
    b.setAttribute('role', 'menuitem');
    return b;
  }
  function draw() {
    const out = [];
    if (editing === 'new')
      out.push(
        nameForm(F().defaultName(), (name) => {
          F().save(name);
        }),
      );
    else {
      // 头部一行三个纯图标按钮（开发约定「预设行为一致」）：保存当前列表（主要操作，占满剩余宽度）、空白列表、退出收藏列表；
      // 始终占位，不可用时置灰。
      const add = ctx.iconButton(
        'plus',
        t('pipFavSave'),
        () => {
          editing = 'new';
          note = '';
          draw();
        },
        'pip-menu-add primary',
      );
      add.setAttribute('role', 'menuitem');
      add.disabled = !F().defaultName();
      const blank = small(
          'blank',
          t('pipFavBlank'),
          () => {
            ctx.media.queue.clear();
            note = '';
            draw();
            menu.querySelector(FIRST)?.focus();
          },
          'pip-menu-blank',
        ),
        leave = small(
          'exit',
          t('pipFavLeave'),
          () => {
            F().leave();
            note = '';
            draw();
            menu.querySelector(FIRST)?.focus();
          },
          'pip-menu-leave',
        ),
        head = make('div', 'pip-menu-head');
      blank.disabled = !ctx.media.queue.items().length;
      leave.disabled = !F().current();
      head.append(add, blank, leave);
      out.push(head);
    }
    if (note) out.push(make('p', 'pip-menu-note', note));
    const all = F().list(),
      cur = F().current(),
      box = make('div', 'pip-menu-list');
    if (!all.length) box.append(make('p', 'pip-menu-empty', t('pipFavEmpty')));
    for (const f of all) {
      if (editing === f.id) {
        box.append(nameForm(f.name, (name) => F().rename(f.id, name)));
        continue;
      }
      const on = cur?.id === f.id,
        mod = on && cur.modified,
        row = make('div', 'pip-menu-row' + (on ? ' on' : '')),
        load = item('pip-menu-load', null, () => {
          if (F().load(f.id)) return close();
          note = t('qFavGone');
          draw();
        }),
        txt = make('span', 'pip-menu-txt');
      load.dataset.id = f.id;
      load.setAttribute('aria-pressed', String(on));
      txt.append(
        make('strong', '', f.name),
        make('small', '', (mod ? t('pipFavModified') + ' · ' : '') + fmt('pipFavCount', { n: f.count })),
      );
      txt.firstChild.title = f.name;
      load.append(icon(on ? 'check' : 'star'), txt);
      row.append(load);
      if (mod)
        row.append(
          small(
            'refresh',
            t('pipFavUpdate'),
            () => {
              F().update(f.id);
              draw();
              menu.querySelector('.pip-menu-row.on .pip-menu-load')?.focus();
            },
            'pip-menu-update',
          ),
        );
      row.append(
        small('pencil', t('pipFavRename'), () => {
          editing = f.id;
          note = '';
          draw();
        }),
        small(
          'trash',
          t('pipFavDelete'),
          () => {
            F().remove(f.id);
            draw();
            menu.querySelector(FIRST)?.focus();
          },
          'danger',
        ),
      );
      box.append(row);
    }
    out.push(box);
    menu.replaceChildren(...out);
    if (isOpen()) place();
  }
  // 就地输入名称：回车（或「保存」）提交，空名不提交；Esc 取消。
  function nameForm(value, done) {
    const f = make('form', 'pip-menu-name'),
      input = make('input'),
      ok = make('button', 'primary', t('renameSave'));
    input.value = value;
    input.maxLength = 60;
    input.placeholder = t('pipFavName');
    input.setAttribute('aria-label', input.placeholder);
    ok.type = 'submit';
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) return input.focus();
      done(v);
      editing = null;
      draw();
      menu.querySelector(FIRST)?.focus();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      editing = null;
      draw();
      menu.querySelector(FIRST)?.focus();
    });
    f.append(input, ok);
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
    return f;
  }
  // 贴着按钮：上方放得下放上方，否则放在空间大的一侧（限高、菜单里滚动）；右沿与按钮对齐，夹在窗口内。
  function place() {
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
  menu.addEventListener('beforetoggle', (e) => {
    if (e.newState !== 'open') return;
    editing = null;
    note = '';
    draw();
  });
  menu.addEventListener('toggle', (e) => {
    const open = e.newState === 'open';
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      place();
      if (button.matches(':focus-visible')) menu.querySelector(FIRST)?.focus();
    } else {
      editing = null;
      onClose();
    }
  });
  // 菜单里的按键：↑ ↓ 在按钮之间移动焦点，其余（除了输入框里的）不再传到面板的按键处理。
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const list = [...menu.querySelectorAll('button:not(:disabled)')],
        i = list.indexOf(menu.ownerDocument.activeElement),
        n = list.length;
      if (n) list[i < 0 ? 0 : (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n].focus();
      e.preventDefault();
    }
    e.stopPropagation();
  });
  function close() {
    if (isOpen()) menu.hidePopover();
  }
  paintButton();
  return {
    menu,
    open: isOpen,
    close,
    refresh() {
      paintButton();
      if (isOpen() && !editing) draw();
    },
  };
}
