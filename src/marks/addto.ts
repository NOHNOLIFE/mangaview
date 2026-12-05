import type { Book, BookId } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { AddToItem, AddToOptions } from './types.ts';
import { extend } from '../core/lang.ts';
import { summarize, freshTitle } from '../core/range.ts';
import { clock } from '../core/model.ts';
import { modal, onClosed, backdropClose } from '../ui/dialog.ts';
import { virtMark, bookName } from '../ui/virtmark.ts';
import { say, icon, make, setLabel } from '../ui/dom.ts';

const $ = <T extends Element>(sel: string, root: ParentNode = document): T => root.querySelector(sel) as T;

type AddToWhere = 'end' | 'start';
interface AddToState {
  items: AddToItem[];
  title: string;
  where: AddToWhere;
  sel: number;
  ids: string[];
  input: HTMLInputElement | null;
  done: ((book: Book | null) => void) | null;
}

extend({
  addToTitle: ['Add to virtual book', '添加到虚拟书', '仮想ブックに追加', '가상 책에 추가'],
  addToNew: ['New virtual book', '新建虚拟书', '新しい仮想ブック', '새 가상 책'],
  addToName: ['Virtual book name', '虚拟书名', '仮想ブック名', '가상 책 이름'],
  addToWhere: ['Position', '位置', '位置', '위치'],
  addToEnd: ['At the end', '末尾', '末尾', '끝'],
  addToStart: ['At the start', '开头', '先頭', '처음'],
  addToDone: ['Added to “{title}”', '已添加到《{title}》', '「{title}」に追加しました', '「{title}」에 추가했습니다'],
  addToImages: ['{n} images', '{n} 页图片', '画像 {n} 枚', '이미지 {n}장'],
  addToMedia: ['{n} media files', '{n} 个媒体', 'メディア {n} 件', '미디어 {n}개'],
  addToTime: ['{time} in total', '共 {time}', '合計 {time}', '총 {time}'],
  addToUnknown: [
    '{n} of unknown length not counted',
    '{n} 个时长未知，未计入',
    '{n} 件は長さ不明のため含めていません',
    '{n}개는 길이를 몰라 포함하지 않았습니다',
  ],
  addToPages: ['{n} pages', '{n} 页', '{n} ページ', '{n}쪽'],
});
let last: BookId | null = null; // 仅在本窗口本次会话内记忆上次选中的虚拟书

export function install(ctx: Ctx): void {
  const { t, fmt } = ctx;
  const dialog = modal({
    id: 'addTo',
    titleId: 'addToHead',
    titleKey: 'addToTitle',
    className: 'addto',
    html: '<p class="at-sum" id="addToSum"></p><div class="at-list" id="addToList" role="listbox" tabindex="0"></div><div class="at-where" role="radiogroup"><span id="addToWhereLabel"></span><button type="button" role="radio" data-where="end"></button><button type="button" role="radio" data-where="start"></button></div><div class="at-actions"><button type="button" id="addToCancel"></button><button type="button" id="addToOk" class="primary"></button></div>',
  });
  const sum = $<HTMLParagraphElement>('#addToSum', dialog),
    listEl = $<HTMLDivElement>('#addToList', dialog),
    whereBtns = [...dialog.querySelectorAll<HTMLButtonElement>('[data-where]')],
    ok = $<HTMLButtonElement>('#addToOk', dialog),
    cancel = $<HTMLButtonElement>('#addToCancel', dialog);
  let st: AddToState | null = null;
  const books = (): Book[] => ctx.orderBooks(ctx.virtual.list() as Book[]);
  function summary(items: readonly AddToItem[]): string {
    const s = summarize(items),
      parts: string[] = [];
    if (s.images) parts.push(fmt('addToImages', { n: s.images }));
    if (s.media) {
      let m = fmt('addToMedia', { n: s.media });
      if (s.seconds || s.unknown < s.media) m += ' · ' + fmt('addToTime', { time: clock(s.seconds) });
      if (s.unknown) m += ' (' + fmt('addToUnknown', { n: s.unknown }) + ')';
      parts.push(m);
    }
    return parts.join(' · ');
  }
  function row(
    id: string,
    label: string,
    { cover, count, virtual = false }: { cover?: Node; count?: string | null; virtual?: boolean } = {},
  ): HTMLDivElement {
    const el = make('div', 'at-item'),
      face = make('span', 'at-cover'),
      name = make('span', 'at-name');
    bookName(name, label, virtual);
    el.id = 'at-opt-' + id;
    el.setAttribute('role', 'option');
    el.dataset.id = id;
    face.append(cover ?? virtMark());
    el.append(face, name);
    if (count != null) el.append(make('span', 'at-count', count));
    return el;
  }
  function build(): void {
    if (!st) return;
    const rows: HTMLDivElement[] = [];
    const fresh = row('new', t('addToNew'), { cover: icon('plus') }),
      input = make('input', 'at-input');
    input.type = 'text';
    input.maxLength = 200;
    input.value = st.title;
    input.dataset.id = 'addto-name';
    input.setAttribute('aria-label', t('addToName'));
    $<HTMLElement>('.at-name', fresh).after(input);
    rows.push(fresh);
    st.input = input;
    for (const v of books()) {
      const r = row(v.id, ctx.title(v), { count: fmt('addToPages', { n: v.pages.length }), virtual: true });
      (ctx.bookCover(v) as Promise<string | null>)
        .then((url) => {
          if (!url || !r.isConnected) return;
          const img = make('img');
          img.alt = '';
          img.src = url;
          $<HTMLElement>('.at-cover', r).replaceChildren(img);
        })
        .catch(() => {});
      rows.push(r);
    }
    st.ids = rows.map((r) => r.dataset.id ?? '');
    listEl.replaceChildren(...rows);
  }
  function paint(): void {
    if (!st) return;
    for (const r of listEl.children as HTMLCollectionOf<HTMLElement>) {
      const on = r.dataset.id === st.ids[st.sel];
      r.setAttribute('aria-selected', String(on));
      if (on) listEl.setAttribute('aria-activedescendant', r.id);
    }
    if (st.input) st.input.hidden = st.ids[st.sel] !== 'new';
    for (const b of whereBtns) b.setAttribute('aria-checked', String(b.dataset.where === st.where));
    listEl.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }
  function finish(v: Book | null): void {
    const done = st?.done;
    if (!done || !st) return;
    st.done = null;
    if (dialog.open) dialog.close();
    done(v);
  }
  function confirm(): void {
    if (!st?.done) return;
    const { items, where } = st,
      id = st.ids[st.sel];
    let book: Book | undefined;
    if (id === 'new') {
      const taken = (ctx.virtual.list() as Book[]).map((v) => ctx.title(v));
      book = ctx.virtual.create({
        title: st.input?.value.trim() || freshTitle(st.title, taken),
        items,
        where,
      }) as Book;
    } else {
      book = (ctx.virtual.list() as Book[]).find((v) => v.id === id);
      if (!book) return finish(null);
      ctx.virtual.append(book, items, where);
    }
    last = book.id;
    say(fmt('addToDone', { title: ctx.title(book) }));
    finish(book);
  }
  const pick = (k: number): void => {
    if (!st) return;
    st.sel = Math.max(0, Math.min(st.ids.length - 1, k));
    paint();
  };
  listEl.addEventListener('click', (e) => {
    const target = e.target as Element | null,
      r = target?.closest<HTMLElement>('.at-item');
    if (!r || !st) return;
    pick(st.ids.indexOf(r.dataset.id ?? ''));
    if (r.dataset.id === 'new' && target !== st.input) st.input?.focus();
  });
  listEl.addEventListener('dblclick', (e) => {
    const target = e.target as Element | null;
    if (target?.closest('.at-item') && target !== st?.input) confirm();
  });
  for (const b of whereBtns)
    b.addEventListener('click', () => {
      if (!st) return;
      st.where = b.dataset.where === 'start' ? 'start' : 'end';
      paint();
    });
  ok.addEventListener('click', confirm);
  cancel.addEventListener('click', () => finish(null));
  $<HTMLElement>('[data-close]', dialog).addEventListener('click', () => finish(null));
  dialog.addEventListener('keydown', (e) => {
    e.stopPropagation(); // 全局快捷键让路
    if (!st || e.isComposing) return;
    const target = e.target as Element | null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      pick(st.sel + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter' && !e.repeat && !(target?.tagName === 'BUTTON' && target !== ok)) {
      e.preventDefault();
      confirm();
    }
  });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    finish(null);
  });
  onClosed(dialog, () => finish(null));
  backdropClose(dialog, () => finish(null));
  const labels = (): void => {
    $<HTMLElement>('#addToWhereLabel', dialog).textContent = t('addToWhere');
    for (const b of whereBtns) b.textContent = t(b.dataset.where === 'end' ? 'addToEnd' : 'addToStart');
    cancel.textContent = t('cancel');
    ok.textContent = t('add');
    listEl.setAttribute('aria-label', t('addToTitle'));
    $<HTMLElement>('.at-where', dialog).setAttribute('aria-label', t('addToWhere'));
    setLabel($<HTMLElement>('[data-close]', dialog), t('close'));
  };
  ctx.on('lang', labels);
  function open(items: AddToItem[], { title }: AddToOptions = {}): Promise<Book | null> {
    if (!items?.length) return Promise.resolve(null);
    finish(null);
    const taken = (ctx.virtual.list() as Book[]).map((v) => ctx.title(v));
    const cur: AddToState = (st = {
      items,
      title: freshTitle(title ?? (ctx.current ? ctx.title(ctx.current) : t('virtualName')), taken),
      where: 'end',
      sel: 0,
      ids: [],
      input: null,
      done: null,
    });
    labels();
    sum.textContent = summary(items);
    build();
    cur.sel = Math.max(0, last ? cur.ids.indexOf(last) : -1);
    paint();
    return new Promise<Book | null>((resolve) => {
      cur.done = resolve;
      dialog.showModal();
      listEl.focus();
    });
  }
  ctx.addTo = { open };
}
