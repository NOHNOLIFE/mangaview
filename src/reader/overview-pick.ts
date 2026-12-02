// 全屏缩略图的多选与编辑：多选对所有的书可用，交互与书架多选一致（--pick、打勾圆标）。
// - 右键点选 / 取消点选一页，Shift+右键选中从上一次点选到这里的一段（按显示顺序，只在搜索、筛选的结果内，规则在 core/selection.ts）；折叠块不能点选；
//   左键、空格 / Enter 照常跳转并关闭。点选按页名记（编辑后页序变了也对得上）。有点选时 Esc 先取消全部点选（搜索框里的 Esc 仍先清空搜索）；
//   关闭全屏缩略图、切书、搜索与筛选把页滤掉即退出多选（只保留仍在结果里的）。
// - 标题行的「批量操作」按钮（overview-sheet.ts 建，ui/hoverpop.ts 的 morePop，角标为点选数）：顶部一行「已选 N 页」与「退出多选」，
//   没有点选时只有一句提示；所有的书有「添加到虚拟书 N」（按显示顺序，经 ctx.addTo.open）；虚拟书另有「移到开头 N」「移到末尾 N」「移除 N」（先确认）；
//   虚拟书有失效的页时标题行显示「N 页不可用」，菜单里另有「移除不可用的页」（先确认）。编辑都经 ctx.virtual。
// - 拖动排序（只在虚拟书、没有搜索词和类型筛选时）：按住已点选的页拖动即移动全部点选的页（点选的格子带 data-nodrag，不触发拖动滚动；未点选的页上仍是拖动滚动），
//   格子之间显示插入位置（落点规则 core/virtual.ts 的 dropSlot），靠近上下边缘时列表自动滚动，Esc 取消；有搜索或筛选时提示原因。
// - 前置标记（ctx.range.front()，事件 'range'）：只读、只画，在对应页的格子左缘标出（el 槽，--virt）。
// - 点选 = is-picked（tilekit 的 setPicked：蓝罩 + TL 的勾，不画环），与选中项（is-hot）、阅读位置页（is-cur）互不遮挡。
// 本文件不排版：格子、选中项与排版由 overview-pages.ts 提供（host），这里只管点选的状态、格子上的标记、批量操作菜单与拖动。
import { extend } from '../core/lang.ts';
import { say } from '../ui/dom.ts';
import { setPicked, slot } from '../ui/tilekit.ts';
import { pickAt, keepPicked, pickedIn } from '../core/selection.ts';
import { isVirtual, lostNames, dropSlot, movesPages, fullOf } from '../core/virtual.ts';
import type { DropCell, DropSlot } from '../core/virtual.ts';
import type { Book, Page, PageName } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { RangeFront } from '../marks/types.ts';
import type { OverviewSheet } from './types.ts';

export interface PickItem {
  x: number;
  y: number;
  w: number;
  h: number;
  fold?: number[];
}
export interface PickHost {
  book(): Book | null;
  items(): readonly (PickItem | null)[];
  shown(): readonly number[];
  nodes: ReadonlyMap<number, HTMLElement>;
  sc: HTMLDivElement;
  grid: HTMLDivElement;
}
export interface PickController {
  paint(node: HTMLElement, i: number): void;
  sync(): void;
  picking(): boolean;
  reset(): void;
  escape(): boolean;
  cleanup(): void;
  readonly picked: PageName[];
}
interface DragState {
  id: number;
  x: number;
  y: number;
  cx: number;
  cy: number;
  active: boolean;
  noted: boolean;
  slot: DropSlot | null;
  frame: number;
}

const hit = (target: EventTarget | null, sel: string): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>(sel) : null;

extend({
  pickHint: [
    'Right-click pages to select them for batch actions',
    '右键点选页，可批量操作',
    'ページを右クリックで選ぶと一括操作できます',
    '페이지를 오른쪽 클릭해 선택하면 일괄 작업을 할 수 있습니다',
  ],
  pickCount: ['Selected pages: {n}', '已选 {n} 页', '選択したページ {n}', '선택한 페이지 {n}'],
  pickAdd: ['Add to a virtual book ({n})', '添加到虚拟书 {n}', '仮想ブックに追加 {n}', '가상 책에 추가 {n}'],
  pickStart: ['Move to start ({n})', '移到开头 {n}', '先頭へ移動 {n}', '맨 앞으로 이동 {n}'],
  pickEnd: ['Move to end ({n})', '移到末尾 {n}', '末尾へ移動 {n}', '맨 뒤로 이동 {n}'],
  pickRemove: ['Remove ({n})', '移除 {n}', '取り除く {n}', '제거 {n}'],
  pickConfirm: [
    'Remove these {n} pages from this virtual book? The original files are not deleted and the original books are not affected. Bookmarks on these pages are deleted too.',
    '从这本虚拟书里移除这 {n} 页？不会删除原文件，也不影响原书；这些页上的书签会一并删除。',
    'この仮想ブックからこの {n} ページを取り除きますか？ 元のファイルは削除されず、元の本にも影響しません。これらのページのしおりも削除されます。',
    '이 가상 책에서 이 {n}페이지를 제거할까요? 원본 파일은 삭제되지 않고 원본 책에도 영향이 없습니다. 이 페이지의 책갈피도 함께 삭제됩니다.',
  ],
  pickLost: ['{n} pages unavailable', '{n} 页不可用', '{n} ページ利用不可', '{n}페이지 사용 불가'],
  pickLostRemove: [
    'Remove unavailable pages ({n})',
    '移除不可用的页 {n}',
    '利用できないページを取り除く {n}',
    '사용할 수 없는 페이지 제거 {n}',
  ],
  pickLostConfirm: [
    'Remove the {n} unavailable pages from this virtual book? Their original book or file cannot be found right now. The original files are not deleted; bookmarks on these pages are deleted too.',
    '从这本虚拟书里移除 {n} 个不可用的页？它们的原书或原文件暂时找不到。不会删除原文件；这些页上的书签会一并删除。',
    'この仮想ブックから利用できない {n} ページを取り除きますか？ 元の本またはファイルが今は見つかりません。元のファイルは削除されません。これらのページのしおりも削除されます。',
    '이 가상 책에서 사용할 수 없는 {n}페이지를 제거할까요? 원본 책이나 파일을 지금은 찾을 수 없습니다. 원본 파일은 삭제되지 않으며, 이 페이지의 책갈피도 함께 삭제됩니다.',
  ],
  pickDragOff: [
    'Dragging to reorder is unavailable while a search or filter is active. Clear it first.',
    '有搜索或筛选时不能拖动排序，请先清除',
    '検索や絞り込み中はドラッグで並べ替えられません。先に解除してください',
    '검색이나 필터가 켜져 있으면 끌어서 정렬할 수 없습니다. 먼저 해제하세요',
  ],
});
const SLOP = 5, // 按住拖动超过多少像素才算开始拖动
  EDGE = 70, // 靠近滚动区上下边缘多少像素时自动滚动
  SPEED = 20; // 贴着边缘时每帧滚动的像素

// host：{book(), items(), shown(), nodes, sc, grid}（overview-pages.ts 的状态）；返回给 overview-pages 的接口见 return。
export function install(ctx: Ctx, thumbs: OverviewSheet, host: PickHost): PickController {
  const { t, fmt, make, icon } = ctx,
    { sc, grid, nodes } = host,
    bulk = thumbs.bulk;
  let picked = new Set<PageName>(), // 点选的页名
    anchor: PageName | null = null, // 上一次点选的页名（Shift+右键的起点）
    front: RangeFront | null = null, // 前置标记所在的页（页对象）
    drag: DragState | null = null,
    swallow = false;
  const book = (): Book | null => host.book(),
    virt = (): boolean => isVirtual(book());
  // 可点选的页（显示的结果里、不是折叠块的）：按显示顺序的页序号与页名。
  const order = (): number[] => host.shown().filter((i) => !host.items()[i]?.fold);
  const names = (): PageName[] => order().map((i) => book()!.pages[i].name);
  const pickedNames = (): PageName[] => pickedIn(names(), picked);
  const pickedPages = (): Page[] => {
    const b = book()!;
    return order()
      .map((i) => b.pages[i])
      .filter((p) => picked.has(p.name));
  };
  const picking = (): boolean => picked.size > 0;

  // ---- 格子上的标记：打勾圆标、前置标记 ----
  function paint(node: HTMLElement, i: number): void {
    const b = book(),
      page = b?.pages[i];
    if (!page || node.classList.contains('fold')) return;
    const on = picked.has(page.name);
    setPicked(node, on); // 罩层 + TL 的勾（tilekit）
    node.toggleAttribute('data-nodrag', on && isVirtual(b));
    if (on) node.setAttribute('aria-description', t('picked'));
    else node.removeAttribute('aria-description');
    // 前置标记：el 槽（左缘 4px --virt 竖条）。
    const el = node.querySelector(':scope>.t-el');
    if (front && front.book === b && front.page === page) slot(node, 'el');
    else el?.remove();
  }
  const paintAll = (): void => {
    for (const [i, node] of nodes) paint(node, i);
  };

  // ---- 批量操作菜单与标题行的说明 ----
  function sync(): void {
    const b = book();
    if (!b) return;
    const k = keepPicked(names(), picked, anchor);
    picked = k.picked;
    anchor = k.anchor;
    front = ctx.range?.front?.() ?? null;
    paintAll();
    drawBulk();
  }
  function note(): void {
    const n: number = virt() ? ctx.virtual.lost(book()) : 0;
    thumbs.note.hidden = !n;
    thumbs.note.textContent = n ? fmt('pickLost', { n }) : '';
  }
  function clear(): void {
    if (!picked.size && anchor == null) return;
    picked = new Set();
    anchor = null;
    paintAll();
    drawBulk();
  }
  async function add(): Promise<void> {
    const list = pickedPages(),
      b = book();
    if (!b || !list.length) return;
    if (await ctx.addTo.open(list.map((page) => ({ book: b, page })))) clear();
  }
  async function remove(list: PageName[], text: string, ok: string): Promise<void> {
    if (
      !list.length ||
      !(await ctx.confirm(fmt(text, { n: list.length }), { ok: fmt(ok, { n: list.length }), danger: true }))
    )
      return;
    ctx.virtual.remove(book()!, list);
  }
  function drawBulk(): void {
    const b = book();
    if (!b || !bulk) return;
    note();
    const list = pickedNames(),
      n = list.length,
      lost = virt() ? lostNames(b) : [],
      head = make('div', 'bulk-head' + (n ? ' picking' : ''));
    head.append(make('p', '', n ? fmt('pickCount', { n }) : t('pickHint')));
    if (n) {
      // 「退出多选」（纯图标按钮）：与 Esc 相同，取消全部点选；菜单随之收起，焦点回到批量按钮（不因此再弹出）。
      head.append(
        ctx.iconButton(
          'exit',
          t('bulkExit'),
          () => {
            bulk.h.hide(true);
            clear();
          },
          'bulk-exit',
        ),
      );
    }
    bulk.acts.replaceChildren(head);
    const btn = (name: string, label: string, fn: () => unknown, cls = ''): void => {
      const el = make('button', cls);
      el.type = 'button';
      el.append(icon(name), make('span', '', label));
      el.onclick = ctx.safe(async () => {
        bulk.h.hide();
        await fn();
      });
      bulk.acts.append(el);
    };
    if (n) btn('book-virtual', fmt('pickAdd', { n }), add);
    if (n && virt()) {
      btn('to-top', fmt('pickStart', { n }), () => ctx.virtual.move(b, list, 'start'));
      btn('to-end', fmt('pickEnd', { n }), () => ctx.virtual.move(b, list, 'end'));
      btn('trash', fmt('pickRemove', { n }), () => remove(list, 'pickConfirm', 'pickRemove'), 'danger');
    }
    if (lost.length)
      btn(
        'trash',
        fmt('pickLostRemove', { n: lost.length }),
        () => remove(lost, 'pickLostConfirm', 'pickLostRemove'),
        'danger',
      );
    bulk.badge.textContent = n ? String(n) : '';
    const label = t('bulk') + ' · ' + (n ? fmt('pickCount', { n }) : t('pickHint'));
    bulk.btn.title = label;
    bulk.btn.setAttribute('aria-label', label);
  }

  // ---- 右键点选 ----
  grid.addEventListener('contextmenu', (e) => {
    const node = hit(e.target, '.ov-item'),
      b = book();
    if (!node || !b) return;
    e.preventDefault();
    const i = +node.dataset.i!,
      it = host.items()[i];
    if (!it || it.fold) return;
    const next = pickAt(names(), picked, anchor, b.pages[i].name, e.shiftKey);
    picked = next.picked;
    anchor = next.anchor;
    paintAll();
    drawBulk();
  });

  // ---- 拖动排序 ----
  const cells = (): DropCell[] =>
    host.shown().map((i) => {
      const it = host.items()[i]!;
      return { x: it.x, y: it.y, w: it.w, h: it.h, at: i, end: it.fold ? it.fold.at(-1)! : i };
    });
  const bar = make('div', 'ov-drop'),
    ghost = make('div', 'ov-ghost');
  bar.hidden = ghost.hidden = true;
  grid.append(bar);
  function aim(): void {
    const d = drag;
    if (!d) return;
    const r = grid.getBoundingClientRect(),
      list = cells(),
      slot = dropSlot(list, d.cx - r.left, d.cy - r.top);
    d.slot = slot;
    bar.hidden = !slot;
    if (!slot) return;
    const c = list[slot.cell];
    Object.assign(bar.style, {
      left: (slot.after ? c.x + c.w + 3 : c.x - 3) - 2 + 'px',
      top: c.y + 'px',
      height: c.h + 'px',
    });
  }
  function follow(): void {
    if (!drag) return;
    drag.frame = requestAnimationFrame(() => {
      if (!drag?.active) return;
      const r = sc.getBoundingClientRect(),
        up = drag.cy - r.top,
        down = r.bottom - drag.cy;
      const dy =
        up < EDGE ? -(1 - Math.max(0, up) / EDGE) * SPEED : down < EDGE ? (1 - Math.max(0, down) / EDGE) * SPEED : 0;
      if (dy) {
        sc.scrollTop += dy;
        aim();
      }
      follow();
    });
  }
  function stopDrag(): void {
    if (!drag) return;
    cancelAnimationFrame(drag.frame);
    if (drag.active || drag.noted) {
      // 拖过的这一下（含因搜索 / 筛选而不能拖的）不算点击。
      if (drag.active && sc.hasPointerCapture(drag.id)) sc.releasePointerCapture(drag.id);
      swallow = true;
      setTimeout(() => (swallow = false), 0);
    }
    bar.hidden = ghost.hidden = true;
    grid.classList.remove('dragging');
    drag = null;
  }
  grid.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.pointerType !== 'mouse' || !virt() || !hit(e.target, '.ov-item.is-picked')) return;
    if (hit(e.target, '.ov-origin')) return;
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      cx: e.clientX,
      cy: e.clientY,
      active: false,
      noted: false,
      slot: null,
      frame: 0,
    };
  });
  sc.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!(e.buttons & 1)) return stopDrag(); // 松手发生在别处、没收到 pointerup
    drag.cx = e.clientX;
    drag.cy = e.clientY;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < SLOP) return;
      if (thumbs.filtered()) {
        if (!drag.noted) say(t('pickDragOff'));
        drag.noted = true;
        return;
      }
      drag.active = true;
      sc.setPointerCapture(e.pointerId);
      grid.classList.add('dragging');
      ghost.textContent = String(picked.size);
      ghost.hidden = false;
      if (!ghost.isConnected) thumbs.dialog.append(ghost);
      ctx.fileCard.hide();
      follow();
    }
    ghost.style.transform = 'translate(' + (e.clientX + 14) + 'px,' + (e.clientY + 14) + 'px)';
    aim();
  });
  const finish =
    (cancel: boolean) =>
    (e: PointerEvent): void => {
      if (!drag || e.pointerId !== drag.id) return;
      const { active, slot } = drag,
        b = book(),
        list = pickedNames();
      stopDrag();
      if (cancel || !active || !slot || !isVirtual(b) || !list.length) return;
      if (movesPages(fullOf(b), b.pages, list, slot.at)) ctx.virtual.move(b, list, slot.at);
    };
  sc.addEventListener('pointerup', finish(false));
  sc.addEventListener('pointercancel', finish(true));
  // 拖动结束的这一下不算点击（不跳转、不关闭）。
  sc.addEventListener(
    'click',
    (e) => {
      if (!swallow) return;
      swallow = false;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );

  ctx.on('range', () => {
    if (!thumbs.dialog.open || !book()) return;
    front = ctx.range?.front?.() ?? null;
    paintAll();
  });
  return {
    paint,
    sync,
    picking,
    reset() {
      stopDrag();
      picked = new Set();
      anchor = null;
      sync();
    },
    // Esc：先取消正在进行的拖动，再取消全部点选；返回有没有处理。
    escape() {
      if (drag?.active) {
        stopDrag();
        return true;
      }
      if (!picking()) return false;
      clear();
      return true;
    },
    // 关闭 / 切书：退出多选，拖动作废。
    cleanup() {
      stopDrag();
      picked = new Set();
      anchor = null;
      front = null;
    },
    get picked() {
      return pickedNames();
    },
  };
}
