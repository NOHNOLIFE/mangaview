// 合并进度条（media/merge.mjs）要用的各项时长：已知的直接用，未知的按需读取。
// - 来源：页记录里的时长 page.d（播放器读到元数据时记下，player.mjs；这里读到的也记在这里），文件没变就不再读。
//   按开发约定「硬盘与性能」，要打开文件才知道的结果记入页记录，随书目保存（也就随备份导出，与帧尺寸等同样处理），不另建存储；
//   文件变了由播放器下次挂源时读到的新时长覆盖（不为检查变化另读文件）。
// - 读取只在合并进度条开着、且画中画面板开着时进行（merge.mjs 决定，need / stop）：逐个串行（同一时间只打开一个文件），
//   取文件（ctx.source，限时 limits.read）后用一个不在文档里的静音媒体元素（preload=metadata）只读元数据，读完即释放源与对象 URL；
//   两个文件之间稍停（GAP），不与正文读图、播放抢硬盘。顺序从当前曲目附近开始向两边扩展（need 的 center）。
// - 读不出时长的（打不开、超时、时长不是有限数）本次会话记为未知，不反复重试；页上记着播不了的（page.bad）不读。
// - 读到的时长去抖后保存（当前书经 ctx.view.hooks.measured，别的书经 ctx.persist）。
// read(书, 页) → 时长（秒）或 null（只读这一个，合并段内预备下一项也用它取元数据）。
// 接口（merge.mjs 用）：durations(ctx, {changed}) → {known(页) → 秒 | null, need([{book, page}], center), stop(), busy()}；
// changed() 在读到一个时长（或确定读不出）之后调用。
import { pageKind } from '../core/model.mjs';
import { limits } from '../reader/view.mjs';

const META = 15000, // 读元数据的上限（毫秒）
  GAP = 40, // 两个文件之间的间隔（毫秒）
  SAVE_AFTER = 1500; // 读到时长后多久保存书目

// 时长已知（有限的正数）时为秒，否则为 null。
export const knownLength = (page) => (Number.isFinite(page?.d) && page.d > 0 ? page.d : null);

function timed(promise, ms) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, no) => {
      t = setTimeout(() => no(new DOMException('', 'TimeoutError')), ms);
    }),
  ]).finally(() => clearTimeout(t));
}
// 只读元数据：不在文档里的静音元素，读完即释放。
async function probe(file, kind) {
  const el = document.createElement(kind === 'audio' ? 'audio' : 'video'),
    url = URL.createObjectURL(file);
  el.muted = true;
  el.preload = 'metadata';
  try {
    await timed(
      new Promise((ok, no) => {
        el.addEventListener('loadedmetadata', ok, { once: true });
        el.addEventListener('error', () => no(el.error), { once: true });
        el.src = url;
      }),
      META,
    );
    return Number.isFinite(el.duration) && el.duration > 0 ? Math.round(el.duration * 1000) / 1000 : null;
  } finally {
    el.removeAttribute('src');
    el.load();
    URL.revokeObjectURL(url);
  }
}

export function durations(ctx, { changed = () => {} } = {}) {
  const failed = new WeakSet(); // 本次会话读不出时长的页
  let queue = [],
    running = false;
  const dirty = new Set();
  let saveTimer = 0;
  function save(book) {
    dirty.add(book);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      for (const b of dirty)
        if (ctx.books?.get?.(b.id) === b) {
          if (b === ctx.current) ctx.view.hooks.measured();
          else ctx.safe(ctx.persist)(b);
        }
      dirty.clear();
    }, SAVE_AFTER);
  }
  async function read(book, page) {
    const have = knownLength(page);
    if (have != null || failed.has(page) || page.bad) return have;
    let d = null;
    try {
      const file = await timed(
        Promise.resolve().then(() => ctx.source(book, page)),
        limits.read,
      );
      d = await probe(file, pageKind(page));
    } catch {
      d = null;
    }
    if (knownLength(page) != null) return page.d; // 读的期间播放器已读到
    if (d == null) failed.add(page);
    else {
      page.d = d;
      save(book);
    }
    return d;
  }
  const wanted = (e) => knownLength(e.page) == null && !failed.has(e.page) && !e.page.bad;
  async function pump() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const e = queue.shift();
        if (!wanted(e)) continue;
        await read(e.book, e.page);
        changed();
        if (queue.length) await new Promise((r) => setTimeout(r, GAP));
      }
    } finally {
      running = false;
      changed();
    }
  }
  return {
    known: knownLength,
    read,
    // 要读的项（生效列表，按顺序）：未知的从 center 起向两边排（同距离时后面的先），替换之前排着的。
    need(list, center = 0) {
      const order = list
        .map((e, k) => ({ e, k }))
        .filter((x) => wanted(x.e))
        .sort((x, y) => Math.abs(x.k - center) - Math.abs(y.k - center) || y.k - x.k);
      queue = order.map((x) => x.e);
      if (queue.length) pump();
    },
    stop() {
      queue = [];
    },
    busy: () => running || queue.length > 0,
  };
}
