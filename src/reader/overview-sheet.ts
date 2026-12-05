// 全屏总览面板外壳（全屏缩略图与书架书签共用）：标题栏、搜索筛选、显示模式切换与开合分发。
import { viewButton, modeOf } from '../ui/viewmode.ts';
import { morePop } from '../ui/hoverpop.ts';
import { openDialog, setLabel } from '../ui/dom.ts';
import { onClosed } from '../ui/dialog.ts';
import { kindIcon } from '../core/model.ts';
import type { PageKind } from '../types/model.ts';
import type { TileMode } from '../types/prefs.ts';
import type { Ctx } from '../types/ctx.ts';
import type { OverviewSheet as OverviewSheetShape, SheetBulkHandle as SheetBulkHandleShape } from './types.ts';

// 须使用 export type X = … 而非 export type { … }，静态导入检查按此语法识别。
export type OverviewSheet = OverviewSheetShape;
export type SheetBulkHandle = SheetBulkHandleShape;
export type SheetMoveAction = 'left' | 'right' | 'up' | 'down' | 'pageUp' | 'pageDown' | 'home' | 'end';
type SheetAction = SheetMoveAction | 'choose';
export type SheetViewPref = 'ovPagesView' | 'ovMarksView';
export interface SheetHooks {
  find: string;
  view: SheetViewPref;
  bulk?: boolean;
  escape?(e: Event): boolean | void;
  setup(quiet: boolean): boolean;
  show(): void;
  filter(): void;
  move(act: SheetMoveAction): void;
  relayout(): void;
  hover?(node: HTMLElement): void;
  choose(): void;
  cleanup(): void;
}
export interface SheetKit {
  sheets: OverviewSheet[];
  sheet(id: string, keys: readonly string[], bodyClass: string, hooks: SheetHooks): OverviewSheet;
}

const hit = <T extends Element = HTMLElement>(target: EventTarget | null, sel: string): T | null =>
  target instanceof Element ? target.closest<T>(sel) : null;

const ACTS: Record<string, SheetAction | undefined> = {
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
const plain = (e: KeyboardEvent): boolean => !e.ctrlKey && !e.metaKey && !e.altKey;
const KINDS: Array<[PageKind, string]> = (['image', 'video', 'audio'] as const).map((k) => [k, kindIcon(k)]),
  KIND_LABEL: Record<PageKind, string> = { image: 'kindImage', video: 'kindVideo', audio: 'kindAudio' };
export function install(ctx: Ctx): SheetKit {
  const { t, make, main } = ctx;
  const sheets: OverviewSheet[] = [];
  function sheet(id: string, keys: readonly string[], bodyClass: string, hooks: SheetHooks): OverviewSheet {
    const dialog = make('dialog', 'overview');
    dialog.id = id;
    dialog.setAttribute('aria-labelledby', id + 'Title');
    const head = make('header', 'ov-head'),
      name = make('strong', 'ov-title'),
      pos = make('span', 'ov-pos');
    name.id = id + 'Title';
    const shut = ctx.iconButton('close', t('close'), () => s.close()),
      shelfBtn = ctx.iconButton('library', t('ovShelf'), () => ctx.actions.shelf(), 'ov-shelf');
    // 切换模式后焦点回到列表，使空格/Enter 仍打开选中项而非重复触发按钮。
    const mode = (): TileMode => modeOf(ctx.get(hooks.view), 'fit'),
      view = viewButton(ctx, null, {
        mode,
        cls: 'icon-btn ov-layout',
        change(m: TileMode) {
          ctx.put(hooks.view, m);
          dialog.dataset.view = m;
          if (dialog.open) hooks.relayout();
          scroller.focus({ preventScroll: true });
        },
      }),
      lay: HTMLButtonElement = view.button;
    let bulk: SheetBulkHandle | null = null;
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
    const find = make('label', 'ov-find'),
      q = make('input'),
      none = make('div', 'ov-none'),
      noneText = make('span'),
      clear = make('button', 'link-btn'),
      note = make('span', 'ov-note');
    note.hidden = true;
    // 弹出层挂在模态 dialog 内以便置于最上层；鼠标点击开关后焦点回到列表，键盘操作则保留在开关上。
    const kinds = new Set<PageKind>(),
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
    function syncKinds(): void {
      for (const b of kindBtns) {
        const k = b.dataset.kind as PageKind,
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
    head.append(name, pos, note, find, filterBtn, lay, ...(bulk ? [bulk.btn] : []), shelfBtn, shut);
    dialog.append(head, scroller, kindBox, ...(bulk ? [bulk.pop] : []));
    document.body.append(dialog);
    let closing = 0;
    const s: OverviewSheet = {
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
      none(on: boolean) {
        none.hidden = !on;
        clear.textContent = t(kinds.size ? 'clearFilters' : 'ovClear');
      },
      is: (e: KeyboardEvent) => plain(e) && keys.includes(e.key.toLowerCase()),
      open(quiet = false) {
        if (dialog.open || openDialog()) return false;
        q.value = '';
        kinds.clear();
        syncKinds(); // 立即清空，防止快速重开时上一轮 onClosed 尚未到达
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
        ] as const)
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
      reload() {
        hooks.cleanup();
        if (!hooks.setup(true)) {
          dialog.close();
          return;
        }
        hooks.show();
      },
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
    // 批量操作菜单开着时按 Esc 只收起菜单，防止随后的 cancel 事件连带关掉面板。
    let popEsc = false;
    dialog.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') popEsc = !!bulk?.pop.matches(':popover-open');
      },
      true,
    );
    dialog.addEventListener('keydown', (e) => {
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
      if (!act || (hit(e.target, 'button') && act === 'choose')) return;
      e.preventDefault();
      e.stopPropagation();
      if (act === 'choose') {
        if (!e.repeat) hooks.choose();
      } else hooks.move(act);
    });
    // 仅指针真实位移后才触发 hover，防止键盘滚动把新格子移到静止指针下抢选中；无 hooks.hover 时走 hotTracker。
    let px: number | null = null,
      py: number | null = null;
    if (hooks.hover)
      body.addEventListener('pointermove', (e) => {
        if (e.clientX === px && e.clientY === py) return;
        px = e.clientX;
        py = e.clientY;
        const node = hit(e.target, '.ov-item');
        if (node) hooks.hover?.(node);
      });
    // 仅按下与松开都落在空白区（排除滚动条与条目/按钮）才关闭；拖动滚动后的 click 已被 dragscroll 拦截。
    let downBlank = false;
    const blank = (e: MouseEvent): boolean => {
      const el = e.target;
      if (
        !(el instanceof Element) ||
        !scroller.contains(el) ||
        el.closest('.ov-item, .ov-sec-head, .ov-none, button, input')
      )
        return false;
      const box = scroller.getBoundingClientRect();
      return e.clientX < box.left + scroller.clientLeft + scroller.clientWidth;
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
