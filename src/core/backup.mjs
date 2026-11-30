// 备份的数据逻辑（不含界面，界面在 panels/backup.mjs）：导出 build、校验并解码 parse、合并 merge、替换 replace。
// 备份只含书目记录、localStorage 中的 mv2: 键和缩略图；文件句柄无法序列化，导入后需重新关联文件夹。
// 依赖会话状态与界面的部分（flush、当前书目、选书）经 env 传入：{ flush, books（Map）, select, library, thumbs, putMany（store.mjs）}，
// 所以这个文件可以在 node 里单测（浏览器全局只在 build / merge / replace 里用）。
import { normalize } from './normalize.mjs';
const APP = 'MangaView',
  FORMAT = 2,
  PREFIX = 'mv2:';
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export class BackupError extends Error {
  constructor(key) {
    super(key);
    this.key = key;
  }
}
// 去掉不能序列化或只在本次会话有效的字段：根文件夹句柄、源的目录句柄与失效标记。页上的句柄（页、.pbf、字幕）由 noHandles 在序列化时丢掉。
export function strip(book) {
  const { roots, ...out } = book;
  if (Array.isArray(book.sources)) out.sources = book.sources.map(({ dir, missing, ...s }) => s);
  return out;
}
const noHandles = (k, v) =>
  (typeof FileSystemHandle !== 'undefined' && v instanceof FileSystemHandle) || v instanceof Blob ? undefined : v;
const mv2Keys = () => Object.keys(localStorage).filter((k) => k.startsWith(PREFIX));
function base64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
function bytes(text) {
  const bin = atob(text),
    out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// 逐本书、逐张缩略图转成 JSON 片段，每 64 段合成一个 Blob，不在内存里拼一个巨大字符串（书目和缩略图都可能上千）。
// 缩略图每 64 张并发读一批。
export async function build(env) {
  env.flush();
  const storage = {};
  for (const k of mv2Keys()) storage[k] = localStorage.getItem(k);
  const head = JSON.stringify({ app: APP, format: FORMAT, exported: new Date().toISOString(), storage }),
    chunks = [],
    parts = [head.slice(0, -1) + ',"books":['];
  const push = (text) => {
    parts.push(text);
    if (parts.length >= 64) {
      chunks.push(new Blob(parts));
      parts.length = 0;
    }
  };
  let books = 0,
    thumbs = 0;
  for (const book of env.books.values()) push((books++ ? ',' : '') + JSON.stringify(strip(book), noHandles));
  push('],"thumbs":[');
  const keys = await env.thumbs('getAllKeys');
  for (let i = 0; i < keys.length; i += 64) {
    const batch = keys.slice(i, i + 64),
      recs = await Promise.all(batch.map((key) => env.thumbs('get', key)));
    for (let j = 0; j < batch.length; j++) {
      const rec = recs[j];
      if (!(rec?.blob instanceof Blob)) continue;
      push(
        (thumbs++ ? ',' : '') +
          JSON.stringify({ key: batch[j], w: rec.w, h: rec.h, type: rec.blob.type, data: await base64(rec.blob) }),
      );
    }
  }
  push(']}');
  chunks.push(new Blob(parts));
  return { blob: new Blob(chunks, { type: 'application/json' }), books, thumbs };
}

// 完整校验并解码后才返回；任何一处不对都抛出 BackupError，此时尚未写入任何数据。
export async function parse(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new BackupError('bakInvalid');
  }
  if (!isObj(data) || data.app !== APP) throw new BackupError('bakNotBackup');
  if (data.format !== FORMAT) throw new BackupError(Number(data.format) > FORMAT ? 'bakNewer' : 'bakInvalid');
  const list = data.thumbs ?? [];
  if (!isObj(data.storage) || !Array.isArray(data.books) || !Array.isArray(list)) throw new BackupError('bakInvalid');
  const ids = new Set();
  for (const b of data.books) {
    const bad = (list) =>
      list != null && (!Array.isArray(list) || list.some((p) => !isObj(p) || typeof p.name !== 'string'));
    if (
      !isObj(b) ||
      typeof b.id !== 'string' ||
      !b.id ||
      ids.has(b.id) ||
      !Array.isArray(b.pages) ||
      bad(b.pages) ||
      bad(b.parked) ||
      (b.sources != null &&
        (!Array.isArray(b.sources) || b.sources.some((s) => !isObj(s) || typeof s.key !== 'string')))
    )
      throw new BackupError('bakInvalid');
    ids.add(b.id);
  }
  const storage = Object.entries(data.storage).filter(([k, v]) => k.startsWith(PREFIX) && typeof v === 'string');
  const thumbs = list.map((x) => {
    if (!isObj(x) || typeof x.key !== 'string' || typeof x.data !== 'string') throw new BackupError('bakInvalid');
    try {
      return {
        key: x.key,
        value: {
          blob: new Blob([bytes(x.data)], { type: (typeof x.type === 'string' && x.type) || 'image/webp' }),
          w: x.w,
          h: x.h,
        },
      };
    } catch {
      throw new BackupError('bakInvalid');
    }
  });
  return {
    exported: data.exported,
    storage,
    thumbs,
    books: data.books.map((b) =>
      normalize({
        ...strip(b),
        tags: Array.isArray(b.tags) ? b.tags : [],
        bookmarks: Array.isArray(b.bookmarks) ? b.bookmarks : [],
      }),
    ),
  };
}

// 书签按 id 取并集。区段书签（bookmarks.mjs 的 end）：本机的同一个书签没有区段书签而备份里有时补上，本机已有的一律保留。
// 区段可以嵌套、交叉（core/sections.mjs），并入的区段不与已有区段比较；暂不生效的照常并入。
export function mergeMarks(marks, incoming) {
  const key = (m) => m?.id ?? JSON.stringify(m);
  const out = [...marks],
    byId = new Map(out.map((m) => [key(m), m]));
  for (const m of incoming) {
    const mine = byId.get(key(m));
    if (mine) {
      if (isObj(mine) && !mine.end && isObj(m?.end)) mine.end = m.end;
      continue;
    }
    out.push(m);
    byId.set(key(m), m);
  }
  return out;
}
// 按 id 合并的存储键（值为带 id 的对象数组，如收藏的播放列表 media/queue.mjs、书架预设 shelf/shelfsets.mjs、搜索预设 shelf/presets.mjs）：
// 本机的保留，备份里本机没有的接在后面；本机的值读不出时用备份的。新增这类键要登记在这里。
export const BY_ID = new Set([PREFIX + 'playlists', PREFIX + 'shelfPresets', PREFIX + 'shelfSets']);
export function unionById(mine, incoming) {
  const read = (s) => {
    try {
      const v = JSON.parse(s);
      return Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  };
  const a = read(mine),
    b = read(incoming);
  if (!a) return incoming;
  if (!b) return mine;
  const ids = new Set(a.map((x) => x?.id));
  return JSON.stringify([...a, ...b.filter((x) => !ids.has(x?.id))]);
}
// 合并：同 id 以本机记录为准，只并入标签和书签（含区段书签，见 mergeMarks）、补上自定义封面；阅读位置只补缺；
// 带 id 的预设与列表（BY_ID）按 id 取并集（unionById）；其余设置覆盖（mv2:last 除外）；缩略图只补缺。
// 书目与缩略图各用一个事务写入。
export async function merge(env, data) {
  env.flush();
  const stored = new Set(await env.library('getAllKeys')),
    puts = [];
  let added = 0,
    merged = 0;
  for (const b of data.books) {
    const rec = env.books.get(b.id) ?? (stored.has(b.id) ? await env.library('get', b.id) : null),
      mine = rec && normalize(rec); // 存储里读出的记录可能还是旧字段名（内存里的已经转过，再转无妨）
    if (!mine) {
      puts.push([b]);
      added++;
      continue;
    }
    mine.tags = [...new Set([...(Array.isArray(mine.tags) ? mine.tags : []), ...b.tags])];
    mine.bookmarks = mergeMarks(Array.isArray(mine.bookmarks) ? mine.bookmarks : [], b.bookmarks);
    if (!mine.customCover && isObj(b.customCover)) mine.customCover = b.customCover; // 自定义封面的缩略图（`${id}:custom`）随下面的缩略图补缺一起并入
    puts.push([mine]);
    merged++;
  }
  await env.putMany('books', puts);
  const keys = new Set(await env.thumbs('getAllKeys'));
  await env.putMany(
    'thumbs',
    data.thumbs.filter((x) => !keys.has(x.key)).map((x) => [x.value, x.key]),
  );
  for (const [k, v] of data.storage) {
    if (k === PREFIX + 'last') continue;
    if (k.startsWith(PREFIX + 'pos:') && localStorage.getItem(k) !== null) continue;
    localStorage.setItem(k, BY_ID.has(k) ? unionById(localStorage.getItem(k), v) : v);
  }
  return { added, merged };
}
// 替换：先放下当前书，避免之后 pagehide 把本机阅读位置写回；再清空全部数据写入备份。
// 内存中的书目也先清空，后台任务晚到的保存不会把旧记录写回（见 core/books.mjs persist）。
export async function replace(env, data) {
  env.select(null);
  env.books.clear();
  await env.library('clear');
  await env.thumbs('clear');
  for (const k of mv2Keys()) localStorage.removeItem(k);
  await env.putMany(
    'books',
    data.books.map((b) => [b]),
  );
  await env.putMany(
    'thumbs',
    data.thumbs.map((x) => [x.value, x.key]),
  );
  for (const [k, v] of data.storage) localStorage.setItem(k, v);
}
