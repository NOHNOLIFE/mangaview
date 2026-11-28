import { extend, languageList, translate } from '../core/lang.mjs';
import { clock, fileOf } from '../core/model.mjs';
import { isMedia, list } from './list.mjs';
// 书签的名称与位置文案（书签项的读屏说明、提示、搜索）。
// 名称存为完整字符串 bm.label：媒体书签都有名称（应用内新增为「书签N」，.pbf 导入为 .pbf 里的原名，原名为空时为「书签N」，见 pbf.mjs），
// 图片书签只有手动改过才有。named：用户手动改过的名称（不被 .pbf 覆盖）；pbfName：.pbf 里的原名（跟随 .pbf 改名时比较它）。
// N 接着同一个媒体文件里已有的最大序号；「书签」按创建时的界面语言。所在的文件名不进名称，由书签列表项另起一行显示（tile.mjs）。
// bare：名称已是这种格式。旧版本的名称带「<文件名>-」前缀（<文件名> 不含路径和扩展名）：没有 bare 的媒体书签读入时去掉前缀
// （凡以它开头的都去掉，去掉后为空的按默认名称），再补上 bare；多个窗口同时处理得出同样的结果，按 id 合并不重复、不丢。
// 读取名称一律经 nameOf / ctx.marks.name，不各自读 label。
extend({
  bmWord: ['Bookmark', '书签', 'しおり', '책갈피'],
  bmRename: ['Rename bookmark', '重命名书签', 'しおりの名前を変更', '책갈피 이름 바꾸기'],
});
const WORDS = languageList.map((l) => translate('bmWord', l));
// ---- 纯逻辑（tests/core/names.test.mjs）----
export const nameOf = (bm) => (typeof bm?.label === 'string' ? bm.label : '');
// 文件名去掉路径和扩展名。
export function stem(file) {
  const base = String(file ?? '')
      .split('/')
      .pop(),
    dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}
// 书签所在媒体的 <文件名>（页已不存在时按页名推断）。
export function fileStem(book, name) {
  const page = book.pages?.find((p) => p.name === name);
  return stem(page ? fileOf(page) : name);
}
// 「书签N」里的 N（任一语言的「书签」都算），不是这种格式为 0。
export function numberOf(label) {
  if (typeof label !== 'string') return 0;
  for (const w of WORDS) if (label.startsWith(w) && /^\d+$/.test(label.slice(w.length))) return +label.slice(w.length);
  return 0;
}
// 同一个媒体文件里已有序号的最大值加一。
export const nextNumber = (marks, name) =>
  marks.reduce((n, m) => (m?.name === name && isMedia(m) ? Math.max(n, numberOf(m.label)) : n), 0) + 1;
export const autoName = (word, n) => word + n;
// 媒体书签的默认名称：有 .pbf 原名的为原名，否则按应用内规则编号（不算它自己）。
export function defaultName(marks, bm, word) {
  if (typeof bm.pbfName === 'string' && bm.pbfName) return bm.pbfName;
  return autoName(
    word,
    nextNumber(
      marks.filter((m) => m !== bm),
      bm.name,
    ),
  );
}
// 要整理名称的媒体书签：还不是新格式（没有 bare），或没有名称。
export const unnamed = (m) => isMedia(m) && (!m.bare || !nameOf(m));
// 整理旧的媒体书签（原地修改，返回改了的书签）：先去掉旧格式的「<文件名>-」前缀（2.3.0 导入的 .pbf 书签 label 是 .pbf 原名、不带前缀，
// 移到 pbfName），再给没有名称的按默认规则补上（按书签顺序编号，编号接着已有的「书签N」），都标上 bare。
export function fillNames(book, word) {
  const out = [],
    marks = book.bookmarks ?? [];
  if (!marks.some(unnamed)) return out;
  const todo = list(book)
    .map((x) => x.bm)
    .filter(unnamed);
  for (const bm of todo) {
    if (bm.bare) continue;
    if (bm.from === 'pbf' && typeof bm.pbfName !== 'string') {
      bm.pbfName = nameOf(bm);
      if (!bm.named) delete bm.label;
    } else {
      const pre = fileStem(book, bm.name) + '-';
      if (nameOf(bm).startsWith(pre)) bm.label = nameOf(bm).slice(pre.length);
    }
    if (!nameOf(bm)) {
      delete bm.label;
      delete bm.named;
    }
  }
  for (const bm of todo) {
    if (!nameOf(bm)) bm.label = defaultName(marks, bm, word);
    bm.bare = true;
    out.push(bm);
  }
  return out;
}

export function install(ctx, S) {
  const { t, fmt } = ctx;
  const word = () => t('bmWord');
  // 旧书签在读入 / 首次使用时补上名称并保存（ctx.persist 按 id 合并书签条目，多个窗口同时补也不会重复）。
  const saving = new Set();
  function ensure(book) {
    if (!book?.bookmarks?.some(unnamed)) return false;
    fillNames(book, word());
    if (ctx.books.get(book.id) === book && !saving.has(book)) {
      saving.add(book);
      queueMicrotask(() => {
        saving.delete(book);
        ctx.safe(ctx.persist)(book);
      });
    }
    return true;
  }
  const sweep = () => {
    for (const b of ctx.books.values()) ensure(b);
  };
  sweep();
  ctx.on('books', sweep);
  ctx.on('synced', (book, keys) => {
    if (keys?.includes('bookmarks')) ensure(book);
  });
  // 书签的名称（没有为空字符串）。
  function name(book, bm) {
    if (isMedia(bm)) ensure(book);
    return nameOf(bm);
  }
  // 新增媒体书签的名称：「书签N」。
  function fresh(book, pageName) {
    ensure(book);
    return autoName(word(), nextNumber(book.bookmarks, pageName));
  }
  // 清空名称时恢复的默认名称（输入框的占位文字也用它）：媒体书签为自动名称，图片书签为「第 N 页」。
  function fallback(book, bm) {
    if (!isMedia(bm)) {
      const i = book.pages.findIndex((p) => p.name === bm.name);
      return i < 0 ? t('bmGone') : fmt('bmPage', { n: i + 1 });
    }
    if (!bm.named) return nameOf(bm);
    return defaultName(book.bookmarks, bm, word());
  }
  // 重命名：value 为空恢复默认（媒体书签恢复自动名称，图片书签恢复无名称）。没有变化返回 false。
  async function rename(book, bm, value) {
    const v = String(value ?? '').trim();
    if (v) {
      if (v === nameOf(bm)) return false;
      bm.label = v;
      bm.named = true;
    } else if (!bm.named) return false;
    else if (isMedia(bm)) {
      bm.label = defaultName(book.bookmarks, bm, word());
      delete bm.named;
    } else {
      delete bm.label;
      delete bm.named;
    }
    await ctx.persist(book);
    S.changed(book);
    return true;
  }
  // 书签所在位置的说明（读屏、提示）：第 N 页，媒体另带所在的文件名（不含路径和扩展名）、时间点和名称。
  function where(book, x, end = false) {
    const m = end ? x.bm.end : x.bm,
      i = end ? x.e : x.i,
      n = end ? '' : name(book, x.bm),
      media = isMedia(m) ? ' · ' + fileStem(book, m.name) : '';
    if (i < 0) return t('bmGone') + media + (n ? ' · ' + n : '');
    return fmt('bmPage', { n: i + 1 }) + (media ? media + ' · ' + clock(m.t) : '') + (n ? ' · ' + n : '');
  }
  // 媒体书签所在的文件名（不含路径和扩展名，列表项的文件名行用它）；图片书签为空字符串。
  const fileOfMark = (book, m) => (isMedia(m) ? fileStem(book, m.name) : '');
  Object.assign(S, { where, name, fresh, fallback, rename, ensure, word, file: fileOfMark });
}
