// 备份的数据逻辑（不含界面，界面在 panels/backup.ts）：导出 build、校验并解码 parse、合并 merge、替换 replace。
// 备份只含书目记录、localStorage 中的 mv2: 键和缩略图；文件句柄无法序列化，导入后需重新关联文件夹。
// 依赖会话状态与界面的部分（flush、当前书目、选书）和存储（StorageAdapter 的 books / thumbs / kv）经 env 传入：
// { flush, books（Map）, select, storage }，所以这个文件可以在 node 里单测（只有 build 里的 base64 用到 FileReader）。
// 备份文件：format 是容器版本（现为 2，更高的拒绝导入）；schemaVersion 是数据结构版本（2.3.0 起写入，缺省按 1；高于本程序支持的拒绝导入，同样提示 bakNewer）。
import type { Book, BookId, Bookmark, ThumbRecord } from '../types/model.ts';
import type { StorageAdapter } from '../types/storage.ts';
import type { RawBook } from './normalize.ts';
import { normalize, SCHEMA_VERSION } from './normalize.ts';
const APP = 'MangaView',
  FORMAT = 2,
  PREFIX = 'mv2:';
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v); // 备份文件里的字段类型不可信，逐项校验后才使用
export class BackupError extends Error {
  readonly key: string;
  constructor(key: string) {
    super(key);
    this.key = key;
  }
}
export interface BackupEnv {
  flush(): void;
  /** 内存里的书目（core/books.ts 的 books）。 */
  books: Map<BookId, Book>;
  /** 放下当前书（替换导入之前，避免之后 pagehide 把本机阅读位置写回）。 */
  select(book: Book | null): void;
  storage: Pick<StorageAdapter, 'books' | 'thumbs' | 'kv'>;
}
/** parse 的结果：校验并解码后的备份内容。 */
export interface BackupData {
  exported: string;
  storage: Array<[key: string, value: string]>;
  thumbs: Array<{ key: string; value: ThumbRecord }>;
  books: Book[];
}
// 去掉不能序列化或只在本次会话有效的字段：根文件夹句柄、源的目录句柄、压缩包源的包文件句柄（file，@device：恢复时按包指纹接回）与失效标记。
// 压缩包记住的密码（pass，@sync）照常导出。页上的句柄（页、.pbf、字幕）由 noHandles 在序列化时丢掉。
export function strip(book: object): RawBook {
  const raw = book as RawBook, // 内存里的书或备份里读出的记录：只按键处理
    { roots, ...out } = raw;
  if (Array.isArray(raw.sources)) out.sources = raw.sources.map(({ dir, file, missing, ...s }: RawBook) => s);
  return out;
}
// 不带记住的压缩包密码（自动备份）。
const noPass = (raw: RawBook): RawBook =>
  Array.isArray(raw.sources) ? { ...raw, sources: raw.sources.map(({ pass, ...s }: RawBook) => s) } : raw;
// 文件 / 目录句柄（FileSystemHandle，原型不是普通对象、带 kind 与 name）与 Blob 不进备份。core 不引用 FileSystem*Handle 类型，按形状判断。
const isHandle = (v: unknown): boolean => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  const o = v as { kind?: unknown; name?: unknown };
  return (
    proto !== Object.prototype &&
    proto !== null &&
    (o.kind === 'file' || o.kind === 'directory') &&
    typeof o.name === 'string'
  );
};
const noHandles = (_k: string, v: unknown) => (isHandle(v) || v instanceof Blob ? undefined : v);
// 'deckLast' 是本机应用窗口关闭时的样子（media/deck.ts），不是用户数据：不进备份，导入也不动它。
const mv2Keys = (kv: StorageAdapter['kv']) =>
  kv.keys().filter((k) => k.startsWith(PREFIX) && k !== PREFIX + 'deckLast');
function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve((r.result as string).slice((r.result as string).indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
function bytes(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text),
    out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// 逐本书、逐张缩略图转成 JSON 片段，每 64 段合成一个 Blob，不在内存里拼一个巨大字符串（书目和缩略图都可能上千）。
// 缩略图每 64 张并发读一批。
// opts：thumbs 只导出键符合的缩略图（自动备份只带自定义封面）；pass 为 false 时不带记住的压缩包密码；version 写进开头（自动备份据此判断升级）。
// 给了 version 时（自动备份）开头另写 version 与 count（书的数量），在 storage 之前，读文件前 2KB 就能列出摘要（core/autobackup.ts 的 peek）。
export interface BuildOptions {
  thumbs?: (key: string) => boolean;
  pass?: boolean;
  version?: string;
}
export async function build(
  env: BackupEnv,
  opts: BuildOptions = {},
): Promise<{ blob: Blob; books: number; thumbs: number }> {
  env.flush();
  const { kv, thumbs: cache } = env.storage,
    storage: Record<string, string> = {};
  for (const k of mv2Keys(kv)) {
    const v = kv.get(k);
    if (v !== null) storage[k] = v;
  }
  const head = JSON.stringify({
      app: APP,
      format: FORMAT,
      schemaVersion: SCHEMA_VERSION,
      exported: new Date().toISOString(),
      ...(opts.version ? { version: opts.version, count: env.books.size } : {}),
      storage,
    }),
    chunks: Blob[] = [],
    parts: Array<string | Blob> = [head.slice(0, -1) + ',"books":['];
  const push = (text: string) => {
    parts.push(text);
    if (parts.length >= 64) {
      chunks.push(new Blob(parts));
      parts.length = 0;
    }
  };
  let books = 0,
    thumbs = 0;
  for (const book of env.books.values())
    push((books++ ? ',' : '') + JSON.stringify(opts.pass === false ? noPass(strip(book)) : strip(book), noHandles));
  push('],"thumbs":[');
  const keys = (await cache.getAllKeys()).filter(opts.thumbs ?? (() => true));
  for (let i = 0; i < keys.length; i += 64) {
    const batch = keys.slice(i, i + 64),
      recs = await Promise.all(batch.map((key) => cache.get(key)));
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
export async function parse(file: { text(): Promise<string> }): Promise<BackupData> {
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new BackupError('bakInvalid');
  }
  if (!isObj(data) || data.app !== APP) throw new BackupError('bakNotBackup');
  if (data.format !== FORMAT) throw new BackupError(Number(data.format) > FORMAT ? 'bakNewer' : 'bakInvalid');
  // 数据结构版本：缺省按 1；写了就必须是正整数，高于本程序支持的拒绝（本程序读不全，导入会丢掉新字段）。
  if (data.schemaVersion !== undefined) {
    const v = data.schemaVersion;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new BackupError('bakInvalid');
    if (v > SCHEMA_VERSION) throw new BackupError('bakNewer');
  }
  const list = data.thumbs ?? [];
  if (!isObj(data.storage) || !Array.isArray(data.books) || !Array.isArray(list)) throw new BackupError('bakInvalid');
  const ids = new Set();
  for (const b of data.books) {
    const bad = (list: unknown) =>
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
        (!Array.isArray(b.sources) || b.sources.some((s: unknown) => !isObj(s) || typeof s.key !== 'string')))
    )
      throw new BackupError('bakInvalid');
    ids.add(b.id);
  }
  const storage = Object.entries(data.storage).filter(
    (e): e is [string, string] => e[0].startsWith(PREFIX) && typeof e[1] === 'string',
  );
  const thumbs = list.map((x: unknown) => {
    if (!isObj(x) || typeof x.key !== 'string' || typeof x.data !== 'string') throw new BackupError('bakInvalid');
    try {
      return {
        key: x.key,
        value: {
          blob: new Blob([bytes(x.data)], { type: (typeof x.type === 'string' && x.type) || 'image/webp' }),
          w: x.w as number, // 不校验：宽高由导出时写入；读不出来时界面按原样处理
          h: x.h as number,
        },
      };
    } catch {
      throw new BackupError('bakInvalid');
    }
  });
  return {
    exported: data.exported as string, // 不校验：面板只拿它 new Date()，读不出来显示 '?'
    storage,
    thumbs,
    books: (data.books as RawBook[]).map((b) =>
      normalize({
        ...strip(b),
        tags: Array.isArray(b.tags) ? b.tags : [],
        bookmarks: Array.isArray(b.bookmarks) ? b.bookmarks : [],
      }),
    ),
  };
}

// 书签按 id 取并集，本机已有的一律保留。
export function mergeMarks(marks: Bookmark[], incoming: Bookmark[]): Bookmark[] {
  const key = (m: Bookmark) => m?.id ?? JSON.stringify(m);
  const out = [...marks],
    byId = new Map(out.map((m) => [key(m), m]));
  for (const m of incoming) {
    const mine = byId.get(key(m));
    if (mine) continue;
    out.push(m);
    byId.set(key(m), m);
  }
  return out;
}
// 按 id 合并的存储键（值为带 id 的对象数组，如收藏的播放列表 media/queue.ts、书架预设 shelf/shelfsets.ts、搜索预设 shelf/presets.ts）：
// 本机的保留，备份里本机没有的接在后面；本机的值读不出时用备份的。新增这类键要登记在这里。
export const BY_ID = new Set([PREFIX + 'playlists', PREFIX + 'shelfPresets', PREFIX + 'shelfSets']);
export function unionById(mine: string | null, incoming: string): string | null {
  const read = (s: string | null): Array<{ id?: unknown } | null> | null => {
    try {
      const v = JSON.parse(s as string);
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
// 合并：同 id 以本机记录为准（虚拟书也一样，页表不合并），只并入标签和书签（见 mergeMarks）、补上自定义封面；阅读位置只补缺；
// 带 id 的预设与列表（BY_ID）按 id 取并集（unionById）；其余设置覆盖（mv2:last 除外）；缩略图只补缺。
// 书目与缩略图各用一个事务写入。本机的书被并入了东西（标签、书签、封面）就算用户修改过：记 updatedAt 与 schemaVersion。
export async function merge(env: BackupEnv, data: BackupData): Promise<{ added: number; merged: number }> {
  env.flush();
  const { books: repo, thumbs: cache, kv } = env.storage,
    stored = new Set(await repo.getAllKeys()),
    puts: Book[] = [];
  let added = 0,
    merged = 0;
  for (const b of data.books) {
    const rec = env.books.get(b.id) ?? (stored.has(b.id) ? await repo.get(b.id) : null),
      mine = rec && normalize(rec); // 存储里读出的记录先做类型防御（内存里的已经做过，再做无妨）
    if (!mine) {
      puts.push(b);
      added++;
      continue;
    }
    const tags = [...new Set([...(Array.isArray(mine.tags) ? mine.tags : []), ...b.tags])],
      bookmarks = mergeMarks(Array.isArray(mine.bookmarks) ? mine.bookmarks : [], b.bookmarks),
      cover = !mine.customCover && isObj(b.customCover); // 自定义封面的缩略图（`${id}:custom`）随下面的缩略图补缺一起并入
    if (tags.length !== mine.tags.length || bookmarks.length !== mine.bookmarks.length || cover) {
      mine.updatedAt = Date.now();
      mine.schemaVersion ??= SCHEMA_VERSION;
    }
    mine.tags = tags;
    mine.bookmarks = bookmarks;
    if (cover) mine.customCover = b.customCover;
    puts.push(mine);
    merged++;
  }
  await repo.putMany(puts);
  const keys = new Set(await cache.getAllKeys());
  await cache.putMany(data.thumbs.filter((x) => !keys.has(x.key)));
  for (const [k, v] of data.storage) {
    if (k === PREFIX + 'last') continue;
    if (k.startsWith(PREFIX + 'pos:') && kv.get(k) !== null) continue;
    kv.set(k, BY_ID.has(k) ? (unionById(kv.get(k), v) as string) : v);
  }
  return { added, merged };
}
// 替换：先放下当前书，避免之后 pagehide 把本机阅读位置写回；再清空全部数据写入备份。
// 内存中的书目也先清空，后台任务晚到的保存不会把旧记录写回（见 core/books.ts persist）。
export async function replace(env: BackupEnv, data: BackupData): Promise<void> {
  const { books: repo, thumbs: cache, kv } = env.storage;
  env.select(null);
  env.books.clear();
  await repo.clear();
  await cache.clear();
  for (const k of mv2Keys(kv)) kv.remove(k);
  await repo.putMany(data.books);
  await cache.putMany(data.thumbs);
  for (const [k, v] of data.storage) kv.set(k, v);
}
