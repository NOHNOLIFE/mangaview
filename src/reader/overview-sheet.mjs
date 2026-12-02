// 全屏总览的面板外壳（全屏缩略图、全屏书架书签共用）：标题行、搜索框与「筛选」（类型开关）、显示模式切换、滚动区、点空白处关闭、开合动画和按键分发。
// 内容与导航由各自的 hooks 提供（overview-pages.mjs、overview-marks.mjs）。hooks.hover(node) 可选：给了就在滚动区上挂 pointermove 选中悬停的格子（书签），不给（全屏缩略图）则由内容自己用 hotTracker 委托。
// hooks.bulk（全屏缩略图）：标题行在显示模式按钮右侧加「批量操作」按钮（s.bulk：{btn, badge, pop, acts, h（morePop 的句柄）}，菜单内容由 overview-pick.mjs 画）；
// 书名与页数之后有一处说明文字（s.note，如「N 页不可用」，没有内容时隐藏）；hooks.escape(e) 在 Esc 时先问一声（有点选、正在拖动时由它处理，返回真即不关闭）。
import { viewButton, modeOf } from '../ui/viewmode.mjs';
import { morePop } from '../ui/hoverpop.mjs';
import { openDialog, setLabel } from '../ui/dom.mjs';
import { onClosed } from '../ui/dialog.mjs';
import { kindIcon } from '../core/model.mjs';
const ACTS = {
  arrowleft: 'left',
  a: 'left',
  arrowright: 'right',
  d: 'right',
  arrowup: 'up',
  w: 'up',
  arrowdown: 'down',
  s: 'down',
  pageup: 'pageUp',
  pagedown: 'pageDown',
  home: 'home',
  end: 'end',
  ' ': 'choose',
  enter: 'choose',
};
const plain = (e) => !e.ctrlKey && !e.metaKey && !e.altKey;
// 类型开关：图标（kindIcon：photo 由 shelf.mjs 登记，film / music 由 media.mjs 登记）与文案 key。
const KINDS = ['image', 'video', 'audio'].map((k) => [k, kindIcon(k)]),
  KIND_LABEL = { image: 'kindImage', video: 'kindVideo', audio: 'kindAudio' };
export function install(ctx) {
  const { t, make, main } = ctx;
  const sheets = [];
  // 全屏面板外壳：标题行、滚动区、开合动画和按键分发；内容与导航由 hooks 提供。
  // hooks.view：显示模式的偏好键（全图显示 fit / 填充 fill / 瀑布流 masonry，ui/viewmode.mjs，各界面各存各的，默认全图显示）；
  // 当前模式记在 dialog 的 data-view 上（overview.css 按它决定图的填充方式）。
  function sheet(id, keys, bodyClass, hooks) {
    const dialog = make('dialog', 'overview');
    dialog.id = id;
    dialog.setAttribute('aria-labelledby', id + 'Title');
    const head = make('header', 'ov-head'),
      name = make('strong', 'ov-title'),
      pos = make('span', 'ov-pos');
    name.id = id + 'Title';
    const shut = ctx.iconButton('close', t('close'), () => s.close()),
      shelfBtn = ctx.iconButton('library', t('ovShelf'), () => ctx.actions.shelf(), 'ov-shelf');
    // 显示模式按钮（轮换按钮，ui/viewmode.mjs）：点击轮换（全图显示 → 填充 → 瀑布流）或在弹出层里直接选，重排后焦点回到列表，
    // 空格 / Enter 仍是“打开选中项”而不是再按一次按钮。
    const mode = () => modeOf(ctx.get(hooks.view), 'fit'),
      view = viewButton(ctx, null, {
        mode,
        cls: 'icon-btn ov-layout',
        change(m) {
          ctx.put(hooks.view, m);
          dialog.dataset.view = m;
          if (dialog.open) hooks.relayout();
          scroller.focus({ preventScroll: true });
        },
      }),
      lay = view.button;
    // 批量操作（hooks.bulk）：按钮带选中数的角标，弹出层放在对话框里（popover，显示在最上层）；内容由 hooks 画。
    let bulk = null;
    if (hooks.bulk) {
      const btn = ctx.iconButton('bulk', '', () => {}, 'ov-bulk'),
        badge = make('span', 'nbadge'),
        pop = make('div', 'menu-pop ov-bulk-pop'),
        acts = make('div', 'bulk-actions');
      btn.append(badge);
      pop.append(acts);
      bulk = { btn, badge, pop, acts, h: morePop(btn, pop) };
    }
    const scroller = make('div', 'ov-scroll'),
      body = make('div', bodyClass);
    scroller.tabIndex = -1;
    scroller.setAttribute('role', 'listbox');
    // 搜索框；没有结果时在列表区显示「没有匹配的项」和一键清除（与“本来就没有”区分）。
    const find = make('label', 'ov-find'),
      q = make('input'),
      none = make('div', 'ov-none'),
      noneText = make('span'),
      clear = make('button', 'link-btn'),
      note = make('span', 'ov-note');
    note.hidden = true;
    // 搜索框旁的「筛选」按钮：图片 / 视频 / 音频三个类型开关收在它的二级弹出层里（ui/hoverpop.mjs：悬停、聚焦、点击都弹出，
    // 点开关不收起，可多选），全不选等于不限，有任何类型开着时按钮显示为按下；与搜索词一样只在本次打开期间有效。
    // 用鼠标切换后焦点回到列表（弹出层在指针移开后收起）；用键盘切换时焦点留在开关上。
    // 弹出层放在对话框里（模态对话框之外的元素不可操作），以 popover 显示在最上层。
    const kinds = new Set(),
      filterBtn = ctx.iconButton('filter', '', () => {}, 'ov-filter'),
      kindBox = make('div', 'ov-kinds');
    kindBox.setAttribute('role', 'group');
    const kindBtns = KINDS.map(([k, name]) => {
      const b = ctx.iconButton(
        name,
        '',
        (e) => {
          if (kinds.has(k)) kinds.delete(k);
          else kinds.add(k);
          syncKinds();
          hooks.filter();
          if (e?.detail) scroller.focus({ preventScroll: true });
        },
        'ov-kind keep-pop',
      );
      b.dataset.kind = k;
      return b;
    });
    kindBox.append(...kindBtns);
    const filterPop = morePop(filterBtn, kindBox);
    function syncKinds() {
      for (const b of kindBtns) {
        const k = b.dataset.kind,
          label = t(KIND_LABEL[k]);
        b.setAttribute('aria-pressed', String(kinds.has(k)));
        setLabel(b, label);
      }
      filterBtn.setAttribute('aria-pressed', String(kinds.size > 0));
      setLabel(filterBtn, t('ovFilter'));
    }
    syncKinds();
    q.type = 'search';
    q.autocomplete = 'off';
    q.spellcheck = false;
    find.append(ctx.icon('search'), q);
    none.hidden = true;
    none.append(noneText, clear);
    clear.onclick = () => {
      q.value = '';
      kinds.clear();
      syncKinds();
      hooks.filter();
      scroller.focus({ preventScroll: true });
    };
    q.addEventListener('input', () => hooks.filter());
    scroller.append(body, none);
    // 右侧依次是搜索框、过滤、显示模式、书架（橙色加宽，常用）、关闭；书名和位置文字占据剩余宽度。
    head.append(name, pos, note, find, filterBtn, lay, ...(bulk ? [bulk.btn] : []), shelfBtn, shut);
    dialog.append(head, scroller, kindBox, ...(bulk ? [bulk.pop] : []));
    document.body.append(dialog);
    let closing = 0;
    const s = {
      dialog,
      name,
      pos,
      note,
      bulk,
      scroller,
      body,
      lay,
      mode,
      query: () => q.value,
      kinds: () => kinds,
      filtered: () => !!q.value.trim() || kinds.size > 0,
      none(on) {
        none.hidden = !on;
        clear.textContent = t(kinds.size ? 'clearFilters' : 'ovClear');
      },
      is: (e) => plain(e) && keys.includes(e.key.toLowerCase()),
      open(quiet = false) {
        if (dialog.open || openDialog()) return false;
        q.value = '';
        kinds.clear();
        syncKinds(); // 搜索词和类型只在一次打开期间有效（关闭后立即重新打开时 close 事件可能还没到）
        dialog.dataset.view = mode();
        if (!hooks.setup(quiet)) return false;
        view.sync();
        q.placeholder = t(hooks.find);
        q.setAttribute('aria-label', q.placeholder);
        noneText.textContent = t('ovNoMatch');
        clear.textContent = t('ovClear');
        syncKinds();
        for (const [b, k] of [
          [shut, 'close'],
          [shelfBtn, 'ovShelf'],
        ])
          setLabel(b, t(k));
        clearTimeout(closing);
        closing = 0;
        dialog.classList.remove('closing');
        dialog.showModal();
        scroller.focus({ preventScroll: true });
        hooks.show();
        return true;
      },
      live: () => dialog.open && !dialog.classList.contains('closing'),
      // 按当前状态重建内容（切书、书架关闭后）；没有可显示的内容时关闭。
      reload() {
        hooks.cleanup();
        if (!hooks.setup(true)) {
          dialog.close();
          return;
        }
        hooks.show();
      },
      // now：立即关闭（切换到另一个全屏面板时），否则淡出后关闭。
      close(now = false) {
        if (!dialog.open) return;
        if (now) {
          dialog.close();
          return;
        }
        if (closing) return;
        dialog.classList.add('closing');
        closing = setTimeout(() => dialog.close(), 140);
      },
    };
    // 批量操作菜单开着时按 Esc 只收起菜单（浏览器随后的 cancel 事件不再取消点选 / 关闭界面）。
    let popEsc = false;
    dialog.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') popEsc = !!bulk?.pop.matches(':popover-open');
      },
      true,
    );
    dialog.addEventListener('keydown', (e) => {
      // 搜索框内：Esc 清空并回到列表（再按一次才关闭界面），Enter / ↓ 回到列表，其余按键照常输入。
      if (e.target === q) {
        if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape' && q.value) {
            q.value = '';
            hooks.filter();
          }
          scroller.focus({ preventScroll: true });
        }
        return;
      }
      if (
        ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') ||
        (plain(e) && e.key === '/')
      ) {
        e.preventDefault();
        e.stopPropagation();
        q.focus();
        q.select();
        return;
      }
      // Esc：有点选、正在拖动时先由内容处理（取消点选 / 取消拖动）；弹出层开着时让它自己收起。
      if (e.key === 'Escape' && !dialog.querySelector(':popover-open') && hooks.escape?.(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!plain(e)) return;
      if (s.is(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) s.close();
        return;
      }
      const other = sheets.find((o) => o !== s && o.is(e));
      if (other) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) {
          s.close(true);
          other.open();
        }
        return;
      }
      if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) ctx.actions.shelf();
        return;
      }
      const k = e.key.toLowerCase(),
        act = ACTS[k];
      if (!act || (e.target.closest('button') && act === 'choose')) return;
      e.preventDefault();
      e.stopPropagation();
      if (act === 'choose') {
        if (!e.repeat) hooks.choose();
      } else hooks.move(act);
    });
    // 鼠标真正移动过才让选中跟随悬停：键盘滚动把别的格子移到静止的指针下时不改选中。
    // 没有 hooks.hover 的内容（全屏缩略图）自己用 hotTracker 委托悬停（ui/tilekit.mjs），这里不挂 pointermove。
    let px = null,
      py = null;
    if (hooks.hover)
      body.addEventListener('pointermove', (e) => {
        if (e.clientX === px && e.clientY === py) return;
        px = e.clientX;
        py = e.clientY;
        const node = e.target.closest('.ov-item');
        if (node) hooks.hover(node);
      });
    // 点列表的空白处（格子之间、列表下方）即关闭，与关闭按钮一样；拖动滚动过的不算点击（dragscroll.mjs 拦下拖动后的 click）。
    // 按下和松开都要落在空白处；还没迁到格子样式的列表里，选中的格子缩小（transform）后让出的边缘仍算格子（按未缩小的大小判断；.tile 的格子从不缩放，不必量），滚动条、分组标题、「没有匹配的项」不算空白。
    let downBlank = false;
    const blank = (e) => {
      const el = e.target;
      if (!scroller.contains(el) || el.closest('.ov-item, .ov-sec-head, .ov-none, button, input')) return false;
      const box = scroller.getBoundingClientRect();
      if (e.clientX >= box.left + scroller.clientLeft + scroller.clientWidth) return false;
      const scope = el.closest('.ov-sec') ?? (el === body || body.contains(el) ? body : null);
      for (const n of scope?.querySelectorAll('.ov-item:not(.tile)') ?? []) {
        const r = n.getBoundingClientRect();
        if (
          Math.abs(e.clientX - (r.left + r.width / 2)) <= n.offsetWidth / 2 &&
          Math.abs(e.clientY - (r.top + r.height / 2)) <= n.offsetHeight / 2
        )
          return false;
      }
      return true;
    };
    scroller.addEventListener('pointerdown', (e) => {
      downBlank = e.button === 0 && blank(e);
    });
    scroller.addEventListener('click', (e) => {
      if (downBlank && e.button === 0 && blank(e)) s.close();
      downBlank = false;
    });
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (popEsc) popEsc = false;
      else if (!hooks.escape?.(e)) s.close();
    });
    onClosed(dialog, () => {
      clearTimeout(closing);
      closing = 0;
      dialog.classList.remove('closing');
      px = py = null;
      q.value = '';
      kinds.clear();
      syncKinds();
      none.hidden = true;
      filterPop.hide();
      hooks.cleanup();
      main.focus({ preventScroll: true });
    });
    sheets.push(s);
    ctx.keys.push({
      down(e) {
        if (!s.is(e)) return false;
        e.preventDefault();
        if (!e.repeat) s.open();
        return true;
      },
    });
    return s;
  }
  return { sheets, sheet };
}
