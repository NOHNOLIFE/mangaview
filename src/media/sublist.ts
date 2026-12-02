// 字幕列表：单击字幕文字（当前曲目上的，surface.ts → ctx.media.subs.open，subtitles.ts）弹出的模态对话框（top layer）：
// 页内视频、音频卡片、全屏、播放器是同一套，全应用一个对话框（样式在 sublist.css）。
// - 列出当前字幕文件的全部条目（开始时间 + 文字，文字最多两行），只在弹窗里滚动；虚拟列表（固定行高 ROW，只画看得到的行），上千条也不卡；照常可以按住拖动滚动。
// - 高亮当前时间对应的一条（core/subtitles.ts cueIndex：正在显示的，否则之前最近的，都没有则第一条，与最近书签同一规则）；
//   打开时选中它并滚到列表中部；随播放（timeupdate、seeked）更新高亮，高亮变了时选中项与滚动位置跟过去，
//   但指针在列表上、刚滚动过或刚用方向键选过（CALM 毫秒内）时不抢。
// - 顶部的搜索框输入即过滤（findCues，不区分大小写与全角半角）；焦点留在搜索框里：↑ ↓（Page Up / Page Down）移动选中项，Enter 跳到选中的一条；
//   点一条即跳到它的开始时间。跳转不改变播放 / 暂停，弹窗不关闭。悬停与选中同一种样式。
// - Esc、点弹窗外（背景）、关闭按钮关闭；字幕变了、源被卸载、当前曲目换了、窗口关闭时自动关闭。弹窗里的按键不冒泡到窗口
//   （全局快捷键、播放器的按键都不响应）。大小按窗口自适应（窗口小时几乎占满它）。
// sublist(ctx) → {open(播放器, cue 列表, 字幕元素) → 是否打开, drop(播放器)（这个播放器的列表开着时关闭）}。
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer } from './types.ts';
import { extend } from '../core/lang.ts';
import { clock } from '../core/model.ts';
import { cueIndex, findCues } from '../core/subtitles.ts';
import type { Cue } from '../core/subtitles.ts';
import { centerTop, revealTop } from '../core/rows.ts';
import { onClosed, backdropClose } from '../ui/dialog.ts';
import { vrows } from '../ui/vrows.ts';

interface VRowsHandle {
  paint(n: number, top: number, height: number): void;
  rowOf(id: number): HTMLElement | undefined;
  clear(): void;
}
interface SublistView {
  dialog: HTMLDialogElement;
  q: HTMLInputElement;
  shut: HTMLButtonElement;
  list: HTMLDivElement;
  space: HTMLDivElement;
  none: HTMLParagraphElement;
  shown: number[];
  on: number;
  sel: number;
  touched: number;
  ours: boolean;
  hover: boolean;
  frame: number;
  vr: VRowsHandle;
}
interface OpenSublist {
  view: SublistView;
  p: MediaPlayer;
  cues: readonly Cue[];
  off(): void;
}
export interface SublistApi {
  open(p: MediaPlayer, cues: readonly Cue[] | null | undefined, from?: Element | null): boolean;
  drop(p: MediaPlayer): void;
}

extend({
  slTitle: ['Subtitle list', '字幕列表', '字幕リスト', '자막 목록'],
  slSearch: ['Search subtitles', '搜索字幕', '字幕を検索', '자막 검색'],
  slNone: ['No matching subtitles', '没有符合条件的字幕', '該当する字幕はありません', '일치하는 자막이 없습니다'],
});
// ROW：行高（像素，与 sublist.css 一致）；OVER：可见范围上下多画的行数；CALM：用户操作过之后多久内不自动跟随播放滚动（毫秒）。
const ROW = 44,
  OVER = 6,
  CALM = 2500;

export function sublist(ctx: Ctx): SublistApi {
  const { t, make, icon } = ctx;
  let view: SublistView | null = null; // 对话框
  let open: OpenSublist | null = null; // 开着的 {view, p, cues, off()}
  let seq = 0;
  // 当前曲目换了：关闭（列表只属于打开时的那个曲目）。
  ctx.on('media', (why) => {
    if (why === 'track' && open && ctx.media.track() !== open.p) open.view.dialog.close();
  });

  function build(): SublistView {
    const dialog = make('dialog', 'sub-list'),
      head = make('div', 'sl-head'),
      find = make('label', 'sl-find'),
      q = make('input'),
      shut = ctx.iconButton('close', t('close'), () => dialog.close(), 'sl-close'),
      list = make('div', 'sl-list'),
      space = make('div', 'sl-space'),
      none = make('p', 'sl-none');
    const id = 'sl' + ++seq;
    dialog.setAttribute('closedby', 'any');
    q.type = 'search';
    q.autocomplete = 'off';
    q.spellcheck = false;
    q.setAttribute('role', 'combobox');
    q.setAttribute('aria-controls', id);
    q.setAttribute('aria-autocomplete', 'list');
    q.setAttribute('aria-expanded', 'true');
    list.id = id;
    list.setAttribute('role', 'listbox');
    list.tabIndex = -1;
    none.hidden = true;
    find.append(icon('search'), q);
    head.append(find, shut);
    list.append(space);
    dialog.append(head, list, none);
    document.body.append(dialog);
    const v: SublistView = {
      dialog,
      q,
      shut,
      list,
      space,
      none,
      shown: [],
      on: -1,
      sel: -1,
      touched: 0,
      ours: false,
      hover: false,
      frame: 0,
      vr: null as unknown as VRowsHandle, // vrows 的回调要读 v，所以 v.vr 在下一句才有
    };
    v.vr = vrows({
      host: space,
      row: ROW,
      extra: OVER,
      key: (k: number) => k,
      build() {
        const row = make('div', 'sl-row'),
          time = make('span', 'sl-time'),
          text = make('span', 'sl-text');
        row.setAttribute('role', 'option');
        row.append(time, text);
        return row;
      },
      fill(row: HTMLDivElement, k: number) {
        const o = open;
        if (!o) return;
        const i = v.shown[k],
          c = o.cues[i];
        row.dataset.k = String(k);
        row.dataset.i = String(i);
        row.id = v.list.id + '-' + k;
        const at = clock(c.start),
          timeEl = row.firstChild as HTMLElement,
          textEl = row.lastChild as HTMLElement;
        if (timeEl.textContent !== at) timeEl.textContent = at;
        if (textEl.textContent !== c.text) textEl.textContent = c.text;
        row.title = c.text;
        row.classList.toggle('on', i === v.on);
        row.classList.toggle('sel', k === v.sel);
        row.setAttribute('aria-selected', String(k === v.sel));
      },
    }) as VRowsHandle;
    // 点弹窗外（落在 ::backdrop 上的点击）关闭；不支持 closedby 的浏览器靠这里。
    backdropClose(dialog);
    // close 事件是异步派发的：关闭后又立即打开（换了字幕再点）时不能把新的一次也结束掉（onClosed 内置这个判断）。
    onClosed(dialog, () => {
      if (open?.view === v) finish();
    });
    // 弹窗里的按键只在这里处理，不冒泡到窗口。
    dialog.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const page = Math.max(1, Math.floor(list.clientHeight / ROW) - 1),
        steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page },
        step = steps[e.key];
      if (e.key === 'Escape') {
        // 搜索框里有字时浏览器的 Esc 只清空它：这里一律直接关闭。
        e.preventDefault();
        dialog.close();
      } else if (step) {
        e.preventDefault();
        v.touched = performance.now();
        select(v, v.sel < 0 ? 0 : v.sel + step, 'nearest');
      } else if (e.key === 'Enter' && e.target === q) {
        e.preventDefault();
        jump(v, v.sel);
      }
    });
    for (const type of ['keyup', 'keypress']) dialog.addEventListener(type, (e) => e.stopPropagation());
    q.addEventListener('input', () => filter(v));
    list.addEventListener('scroll', () => {
      if (v.ours) v.ours = false;
      else v.touched = performance.now();
      if (!v.frame)
        v.frame = requestAnimationFrame(() => {
          v.frame = 0;
          paint(v);
        });
    });
    list.addEventListener('pointerenter', () => (v.hover = true));
    list.addEventListener('pointerleave', () => (v.hover = false));
    list.addEventListener('click', (e) => {
      const row = e.target instanceof Element ? e.target.closest<HTMLElement>('.sl-row') : null;
      if (row) jump(v, Number(row.dataset.k));
      q.focus({ preventScroll: true });
    });
    return v;
  }
  const viewOf = (): SublistView => (view?.dialog.isConnected ? view : (view = build()));

  // ---- 虚拟列表：只画可见范围（上下各多 OVER 行）里的行（ui/vrows.ts，行元素循环使用）。
  function paint(v: SublistView): void {
    if (open?.view !== v) return;
    v.vr.paint(v.shown.length, v.list.scrollTop, v.list.clientHeight || ROW * 10);
    if (v.vr.rowOf(v.sel)) v.q.setAttribute('aria-activedescendant', v.list.id + '-' + v.sel);
    else v.q.removeAttribute('aria-activedescendant');
  }
  // 把第 k 行滚到可见：'center' 居中，'nearest' 只在看不全时最少地滚动。
  function reveal(v: SublistView, k: number, how: 'center' | 'nearest'): void {
    const l = v.list,
      h = l.clientHeight,
      top = how === 'center' ? centerTop(k, v.shown.length, ROW, h) : revealTop(k, ROW, l.scrollTop, h);
    if (Math.abs(top - l.scrollTop) < 1) return;
    v.ours = true;
    l.scrollTop = top;
  }
  function select(v: SublistView, k: number, how?: 'center' | 'nearest'): void {
    if (!v.shown.length) return;
    v.sel = Math.max(0, Math.min(v.shown.length - 1, k));
    if (how) reveal(v, v.sel, how);
    paint(v);
  }
  function jump(v: SublistView, k: number): void {
    const o = open;
    if (!o || o.view !== v || !(k >= 0 && k < v.shown.length)) return;
    v.touched = performance.now();
    select(v, k);
    if (ctx.player.list().includes(o.p)) ctx.player.api.seek(o.p, o.cues[v.shown[k]].start);
    follow(true);
  }
  function filter(v: SublistView): void {
    const o = open;
    if (!o || o.view !== v) return;
    v.shown = findCues(o.cues, v.q.value);
    v.space.style.height = v.shown.length * ROW + 'px';
    v.none.hidden = v.shown.length > 0;
    const k = v.shown.indexOf(v.on);
    v.sel = v.shown.length ? Math.max(0, k) : -1;
    v.list.scrollTop = 0;
    if (v.sel >= 0) reveal(v, v.sel, 'center');
    paint(v);
  }
  // 随播放更新高亮；force：跳转后立即跟过去。
  function follow(force = false): void {
    const o = open;
    if (!o) return;
    const v = o.view,
      on = cueIndex(o.cues, ctx.player.api.time(o.p));
    if (on === v.on && !force) return;
    v.on = on;
    const k = v.shown.indexOf(on),
      calm = performance.now() - v.touched > CALM && !v.hover;
    if (k >= 0 && (calm || force) && k !== v.sel) {
      v.sel = k;
      reveal(v, k, 'nearest');
    }
    paint(v);
  }
  function finish(): void {
    const o = open;
    open = null;
    o?.off();
  }

  return {
    // p：当前曲目的播放器；cues：它正在显示的字幕（非空）；from：被点的字幕元素（不再起作用）。
    open(p, cues) {
      if (!cues?.length) return false;
      if (open) open.view.dialog.close();
      finish();
      const v = viewOf(),
        el = p.el;
      v.shut.title = t('close');
      v.shut.setAttribute('aria-label', t('close'));
      v.q.placeholder = t('slSearch');
      v.q.setAttribute('aria-label', t('slSearch'));
      v.dialog.setAttribute('aria-label', t('slTitle'));
      v.list.setAttribute('aria-label', t('slTitle'));
      v.none.textContent = t('slNone');
      v.q.value = '';
      v.on = cueIndex(cues, ctx.player.api.time(p));
      v.touched = 0;
      v.hover = false;
      v.vr.clear();
      const tick = () => follow(),
        gone = () => v.dialog.close(),
        leave = () => {
          if (open?.view === v) v.dialog.close();
          finish();
        };
      for (const type of ['timeupdate', 'seeked']) el.addEventListener(type, tick);
      el.addEventListener('emptied', gone);
      addEventListener('pagehide', leave);
      open = {
        view: v,
        p,
        cues,
        off() {
          for (const type of ['timeupdate', 'seeked']) el.removeEventListener(type, tick);
          el.removeEventListener('emptied', gone);
          window.removeEventListener('pagehide', leave);
        },
      };
      v.dialog.showModal();
      filter(v);
      v.q.focus({ preventScroll: true });
      return true;
    },
    // 这个播放器的字幕变了、被卸载：开着的列表关闭。
    drop(p) {
      if (open?.p === p) open.view.dialog.close();
    },
  };
}
