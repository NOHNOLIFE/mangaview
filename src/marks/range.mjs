// 标记范围（需求见 docs/req-2.2.18.zh-CN.md 第 4 节）：两次触发定出一段范围，随即添加到某本虚拟书（对话框在 addto.mjs，范围的规则在 core/range.mjs）。
// ctx.range：
// - mark(播放器?)：触发一次（各入口经 ctx.marks.markRange 调到这里）：没有前置标记时放下前置标记；在另一本书里已有前置标记时改放到这本书的当前位置并提示；
//   有（在这本书里）则放下后置标记，按 core/range.mjs 取出范围并打开「添加到虚拟书」：确认后清除前置标记，取消则保留。位置的取法同「添加书签」（ctx.marks.target）：
//   图片取屏幕中央所在的页与页内位置，媒体取它的当前时间；取不到（中央不是图片、焦点是播放不了的媒体）时提示。返回是否放下了标记 / 完成了添加。
// - front() → {book, page, f?, t?} | null：前置标记（只在本窗口内存里、属于放下它的那本书；page 是页对象，图片带页内位置 f，媒体带实际的文件时间 t）。
// - clear()：取消前置标记；jump()：跳到前置标记（在别的书里时先切书）。
// 前置标记变化时派发 ctx.emit('range')（缩略图栏、全屏缩略图、进度条、各入口的图标据此重画）；它所在的页没了（虚拟书编辑）或书删除了即清除。
// 入口按钮上的亮起与悬停浮层见 rangepop.mjs，缩略图栏上的标记在 pagemarks.mjs，进度条上的在 media/marks.mjs。
import { extend } from '../core/lang.mjs';
import { rangeItems } from '../core/range.mjs';
import { say, sayKey } from '../ui/dom.mjs';
import { closePops } from './rangepop.mjs';

extend({
  rangeFront: [
    'Range start set. Mark the end to add the range to a virtual book',
    '已放下前置标记，再标记一次放下后置标记，即可把这段范围加入虚拟书',
    '始点を置きました。もう一度マークすると範囲を仮想ブックに追加します',
    '시작 표시를 했습니다. 한 번 더 표시하면 범위를 가상 책에 추가합니다',
  ],
  rangeMoved: [
    'Range start moved to this book',
    '前置标记已改放到这本书的当前位置',
    '始点をこの本の現在位置に移しました',
    '시작 표시를 이 책의 현재 위치로 옮겼습니다',
  ],
  rangeNone: [
    'Can’t mark here: centre an image on the screen, or pick a media file',
    '这里不能标记：请让屏幕中央是图片，或选中一个媒体',
    'ここではマークできません：画面中央に画像を置くか、メディアを選んでください',
    '여기서는 표시할 수 없습니다. 화면 중앙에 이미지를 두거나 미디어를 선택하세요',
  ],
});

export function install(ctx) {
  const { t } = ctx;
  let front = null; // {book, page, f?, t?}
  const set = (v) => {
    front = v;
    ctx.emit('range');
    if (!v) closePops();
  };
  // 媒体的时长：有播放器取它读到的，否则是页记录上的。
  const durOf = (page) => {
    const p = ctx.player?.list().find((x) => x.page === page);
    return (p && ctx.player.api.duration(p)) || page.d;
  };
  const posOf = (x) => (x.t != null ? { t: x.t } : { f: x.f });
  async function mark(player) {
    const book = ctx.current,
      at = ctx.marks.target(player);
    if (!book || !at) {
      sayKey('rangeNone');
      return false;
    }
    const pos = at.player ? { t: at.t } : { f: at.f },
      from = front && front.book === book ? book.pages.indexOf(front.page) : -1;
    if (from < 0) {
      const moved = !!front && front.book !== book;
      set({ book, page: book.pages[at.i], ...pos });
      say(t(moved ? 'rangeMoved' : 'rangeFront'));
      return true;
    }
    const items = rangeItems(
      book.pages,
      { i: from, ...posOf(front) },
      { i: at.i, ...pos },
      { hidden: (i) => ctx.fold.hidden(i), dur: durOf },
    ).map(({ i, a, b }) => ({ book, page: book.pages[i], ...(a != null && { a }), ...(b != null && { b }) }));
    const done = await ctx.addTo.open(items, { title: ctx.title(book) });
    if (done && front) set(null);
    return !!done;
  }
  ctx.range = {
    mark,
    front: () => front,
    clear() {
      if (front) set(null);
    },
    jump() {
      if (!front) return;
      const { book, page } = front;
      if (book !== ctx.current) ctx.select(book);
      const i = ctx.current === book ? book.pages.indexOf(page) : -1;
      if (i >= 0 && ctx.marks.starts()) ctx.marks.seat(i, posOf(front));
    },
  };
  ctx.on('marks', (book) => {
    if (front && front.book === book && !book.pages.includes(front.page)) set(null);
  });
  ctx.on('books', () => {
    if (front && !ctx.books.has(front.book.id)) set(null);
  });
  // 入口按钮亮起的是「这本书里有前置标记」：换书时音频卡片上的按钮随之更新（别的入口自己监听 'select'）。
  const cards = () => ctx.player?.refresh?.();
  ctx.on('range', cards);
  ctx.on('select', () => front && cards());
}
