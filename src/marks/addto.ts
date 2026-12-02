// @ts-nocheck
// 「添加到虚拟书」对话框：标记范围与全屏缩略图的多选共用。
// ctx.addTo.open(items, {title?}) → Promise<书 | null>：items 是 [{book, page, a?, b?}]（书与页的对象，同 ctx.virtual.append）；
// title 是「新建虚拟书」的默认书名（默认取当前书的书名，已有同名的虚拟书时加序号）。确认后经 ctx.virtual.create / append 添加（一次添加是一个片段）并提示「已添加到《书名》」，
// 返回那本虚拟书；取消返回 null。不切书、不滚动。
// 对话框：顶部一行摘要（图片页数、媒体个数、媒体总时长，时长未知的不计并注明，core/range.ts 的 summarize）；列表第一项「新建虚拟书」（选中时显示书名输入框），
// 其下是已有的虚拟书（封面、书名、页数），默认选中上次添加到的那本（本窗口本次会话内），没有则选中「新建」；位置「末尾」（默认）/「开头」。
// 方向键或点击改选（悬停只高亮、不改选），回车或「添加」确认（双击一项直接确认），Esc 或「取消」取消。
import { extend } from '../core/lang.ts';
import { summarize, freshTitle } from '../core/range.ts';
import { clock } from '../core/model.ts';
import { modal, onClosed, backdropClose } from '../ui/dialog.ts';
import { virtMark, bookName } from '../ui/virtmark.ts';
import { say, icon, make, setLabel } from '../ui/dom.ts';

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
let last = null; // 上次添加到的虚拟书的 id（本窗口、本次会话）

export function install(ctx) {
  const { t, fmt } = ctx;
  const dialog = modal({
    id: 'addTo',
    titleId: 'addToHead',
    titleKey: 'addToTitle',
    className: 'addto',
    html: '<p class="at-sum" id="addToSum"></p><div class="at-list" id="addToList" role="listbox" tabindex="0"></div><div class="at-where" role="radiogroup"><span id="addToWhereLabel"></span><button type="button" role="radio" data-where="end"></button><button type="button" role="radio" data-where="start"></button></div><div class="at-actions"><button type="button" id="addToCancel"></button><button type="button" id="addToOk" class="primary"></button></div>',
  });
  const sum = dialog.querySelector('#addToSum'),
    listEl = dialog.querySelector('#addToList'),
    whereBtns = [...dialog.querySelectorAll('[data-where]')],
    ok = dialog.querySelector('#addToOk'),
    cancel = dialog.querySelector('#addToCancel');
  let st = null; // {items, ids: ['new', 书 id…], sel, where, input, done}
  const books = () => ctx.orderBooks(ctx.virtual.list());
  // 摘要：图片页数 · 媒体个数 · 共时长（时长未知的不计并注明）。
  function summary(items) {
    const s = summarize(items),
      parts = [];
    if (s.images) parts.push(fmt('addToImages', { n: s.images }));
    if (s.media) {
      let m = fmt('addToMedia', { n: s.media });
      if (s.seconds || s.unknown < s.media) m += ' · ' + fmt('addToTime', { time: clock(s.seconds) });
      if (s.unknown) m += ' (' + fmt('addToUnknown', { n: s.unknown }) + ')';
      parts.push(m);
    }
    return parts.join(' · ');
  }
  function row(id, label, { cover, count, virtual = false } = {}) {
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
  function build() {
    const rows = [];
    // 新建
    const fresh = row('new', t('addToNew'), { cover: icon('plus') }),
      input = make('input', 'at-input');
    input.type = 'text';
    input.maxLength = 200;
    input.value = st.title;
    input.dataset.id = 'addto-name';
    input.setAttribute('aria-label', t('addToName'));
    fresh.querySelector('.at-name').after(input);
    rows.push(fresh);
    st.input = input;
    for (const v of books()) {
      const r = row(v.id, ctx.title(v), { count: fmt('addToPages', { n: v.pages.length }), virtual: true });
      ctx
        .bookCover(v)
        .then((url) => {
          if (!url || !r.isConnected) return;
          const img = make('img');
          img.alt = '';
          img.src = url;
          r.querySelector('.at-cover').replaceChildren(img);
        })
        .catch(() => {});
      rows.push(r);
    }
    st.ids = rows.map((r) => r.dataset.id);
    listEl.replaceChildren(...rows);
  }
  function paint() {
    for (const r of listEl.children) {
      const on = r.dataset.id === st.ids[st.sel];
      r.setAttribute('aria-selected', String(on));
      if (on) listEl.setAttribute('aria-activedescendant', r.id);
    }
    st.input.hidden = st.ids[st.sel] !== 'new';
    for (const b of whereBtns) b.setAttribute('aria-checked', String(b.dataset.where === st.where));
    listEl.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }
  function finish(v) {
    const done = st?.done;
    if (!done) return;
    st.done = null;
    if (dialog.open) dialog.close();
    done(v);
  }
  function confirm() {
    if (!st?.done) return;
    const { items, where } = st,
      id = st.ids[st.sel];
    let book;
    if (id === 'new') {
      const taken = ctx.virtual.list().map((v) => ctx.title(v));
      book = ctx.virtual.create({ title: st.input.value.trim() || freshTitle(st.title, taken), items, where });
    } else {
      book = ctx.virtual.list().find((v) => v.id === id);
      if (!book) return finish(null);
      ctx.virtual.append(book, items, where);
    }
    last = book.id;
    say(fmt('addToDone', { title: ctx.title(book) }));
    finish(book);
  }
  const pick = (k) => {
    st.sel = Math.max(0, Math.min(st.ids.length - 1, k));
    paint();
  };
  listEl.addEventListener('click', (e) => {
    const r = e.target.closest('.at-item');
    if (!r || !st) return;
    pick(st.ids.indexOf(r.dataset.id));
    if (r.dataset.id === 'new' && e.target !== st.input) st.input.focus();
  });
  listEl.addEventListener('dblclick', (e) => {
    if (e.target.closest('.at-item') && e.target !== st?.input) confirm();
  });
  for (const b of whereBtns)
    b.addEventListener('click', () => {
      st.where = b.dataset.where;
      paint();
    });
  ok.addEventListener('click', confirm);
  cancel.addEventListener('click', () => finish(null));
  dialog.querySelector('[data-close]').addEventListener('click', () => finish(null));
  dialog.addEventListener('keydown', (e) => {
    e.stopPropagation(); // 全局快捷键让路
    if (!st || e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      pick(st.sel + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter' && !e.repeat && !(e.target.tagName === 'BUTTON' && e.target !== ok)) {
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
  const labels = () => {
    dialog.querySelector('#addToWhereLabel').textContent = t('addToWhere');
    for (const b of whereBtns) b.textContent = t(b.dataset.where === 'end' ? 'addToEnd' : 'addToStart');
    cancel.textContent = t('cancel');
    ok.textContent = t('add');
    listEl.setAttribute('aria-label', t('addToTitle'));
    dialog.querySelector('.at-where').setAttribute('aria-label', t('addToWhere'));
    setLabel(dialog.querySelector('[data-close]'), t('close'));
  };
  ctx.on('lang', labels);
  function open(items, { title } = {}) {
    if (!items?.length) return Promise.resolve(null);
    finish(null);
    const taken = ctx.virtual.list().map((v) => ctx.title(v));
    st = {
      items,
      title: freshTitle(title ?? (ctx.current ? ctx.title(ctx.current) : t('virtualName')), taken),
      where: 'end',
      sel: 0,
      ids: [],
      input: null,
      done: null,
    };
    labels();
    sum.textContent = summary(items);
    build();
    st.sel = Math.max(0, st.ids.indexOf(last));
    paint();
    return new Promise((resolve) => {
      st.done = resolve;
      dialog.showModal();
      listEl.focus();
    });
  }
  ctx.addTo = { open };
}
