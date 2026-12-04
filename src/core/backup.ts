// 备份的数据逻辑（不含界面，界面在 panels/backup.ts）：导出 build、校验并解码 parse、合并 merge、替换 replace。
// 备份只含书目记录、localStorage 中的 mv2: 键和记忆图（书签、封面、视频的图，core/thumbkeys.ts）；文件句柄无法序列化，导入后需重新关联文件夹。
// 记忆图两种带法：手动导出（与「另存为文件」，inline）直接以 base64 写在 thumbs 里；自动备份只在 images 里按摘要引用（图在存储位置的
// backups/images/，core/autobackup.ts 写），parse 经调用方给的 image(文件名) 读回，读不到的跳过。
// 依赖会话状态与界面的部分（flush、当前书目、选书）和存储（StorageAdapter 的 books / thumbs / kv）经 env 传入：
// { flush, books（Map）, select, storage }，所以这个文件可以在 node 里单测（只有 build 里的 base64 用到 FileReader）。
// 备份文件：format 是容器版本（现为 2，更高的拒绝导入）；schemaVersion 是数据结构版本（2.3.0 起写入，缺省按 1；高于本程序支持的拒绝导入，同样提示 bakNewer）。
import type { BackupImageEntry, Book, BookId, Bookmark, ThumbRecord } from '../types/model.ts';
import type { StorageAdapter } from '../types/storage.ts';
import type { RawBook } from './normalize.ts';
import { normalize, SCHEMA_VERSION } from './normalize.ts';
import { isKeepsake } from './thumbkeys.ts';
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
// 去掉不能序列化或只在本次会话有效的字段：根文件夹句柄、源的目录句柄、压缩包源的包文件句柄（file，@device：恢复时按包指纹接回）、
// 包所在文件夹的句柄（parent，@device：随书存档写包旁的 .hib 用）与失效标记。
// 压缩包记住的密码（pass，@sync）照常导出。页上的句柄（页、.pbf、字幕）由 noHandles 在序列化时丢掉。
export function strip(book: object): RawBook {
  const raw = book as RawBook, // 内存里的书或备份里读出的记录：只按键处理
    { roots, ...out } = raw;
  if (Array.isArray(raw.sources)) out.sources = raw.sources.map(({ dir, file, parent, missing, ...s }: RawBook) => s);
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
// 缩略图只有几十 KB：读进内存转 base64（不用 FileReader，Node 里也能跑）。
async function base64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
const thumbJson = (key: string, w: number, h: number, blob: Blob, data: string) =>
  JSON.stringify({ key, w, h, type: blob.type, data });

// ---- 按摘要引用的图（自动备份；随书存档 .hib 也可用同一套命名）
/** 图内容的摘要：SHA-256 的前 16 字节，32 位小写十六进制。 */
export async function imageSum(blob: Blob): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return Array.from(d.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}
const EXT: Record<string, string> = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' };
/** 按摘要存的图的文件名：`<摘要>.webp`（不是 WebP 的按类型取扩展名）。 */
export const imageName = (sum: string, type: string): string => sum + '.' + (EXT[type] ?? 'webp');
const SUM = /^[0-9a-f]{32}$/;
/** 读回按摘要存的图（文件名 → 内容；没有或读不出为 null）。 */
export type ImageReader = (name: string) => Promise<Blob | null>;
// 校验 images 引用：摘要必须是 32 位十六进制（它会拼成文件名）。不合法抛 bakInvalid。
function imageRefs(list: unknown): BackupImageEntry[] {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new BackupError('bakInvalid');
  return list.map((x: unknown) => {
    if (!isObj(x) || typeof x.key !== 'string' || typeof x.sum !== 'string' || !SUM.test(x.sum))
      throw new BackupError('bakInvalid');
    return {
      key: x.key,
      sum: x.sum,
      w: x.w as number,
      h: x.h as number,
      type: (typeof x.type === 'string' && x.type) || 'image/webp',
    };
  });
}
// 把引用读成缩略图记录，每批 32 个并发读；读不到的跳过。
async function readRefs(
  refs: BackupImageEntry[],
  image: ImageReader,
): Promise<Array<{ ref: BackupImageEntry; blob: Blob }>> {
  const out: Array<{ ref: BackupImageEntry; blob: Blob }> = [];
  for (let i = 0; i < refs.length; i += 32) {
    const batch = refs.slice(i, i + 32),
      blobs = await Promise.all(batch.map((r) => image(imageName(r.sum, r.type)).catch(() => null)));
    batch.forEach((ref, j) => {
      const blob = blobs[j];
      if (blob) out.push({ ref, blob: blob.type === ref.type ? blob : new Blob([blob], { type: ref.type }) });
    });
  }
  return out;
}
function bytes(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text),
    out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// 逐本书、逐张缩略图转成 JSON 片段，每 64 段合成一个 Blob，不在内存里拼一个巨大字符串（书目和缩略图都可能上千）。
// 缩略图每 64 张并发读一批。
// opts：thumbs 只导出键符合的缩略图（缺省为全部记忆图，isKeepsake；自动备份不带）；images 是按摘要引用的记忆图（自动备份），写在最后；
// pass 为 false 时不带记住的压缩包密码；version 写进开头（自动备份据此判断升级）。
// 给了 version 时（自动备份）开头另写 version 与 count（书的数量），在 storage 之前，读文件前 2KB 就能列出摘要（core/autobackup.ts 的 peek）。
export interface BuildOptions {
  thumbs?: (key: string) => boolean;
  images?: readonly BackupImageEntry[];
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
  const keys = (await cache.getAllKeys()).filter(opts.thumbs ?? isKeepsake);
  for (let i = 0; i < keys.length; i += 64) {
    const batch = keys.slice(i, i + 64),
      recs = await Promise.all(batch.map((key) => cache.get(key)));
    for (let j = 0; j < batch.length; j++) {
      const rec = recs[j];
      if (!(rec?.blob instanceof Blob)) continue;
      push((thumbs++ ? ',' : '') + thumbJson(batch[j], rec.w, rec.h, rec.blob, await base64(rec.blob)));
    }
  }
  if (opts.images) {
    push('],"images":[');
    opts.images.forEach((r, i) => push((i ? ',' : '') + JSON.stringify(r)));
    thumbs += opts.images.length;
  }
  push(']}');
  chunks.push(new Blob(parts));
  return { blob: new Blob(chunks, { type: 'application/json' }), books, thumbs };
}

// 完整校验并解码后才返回；任何一处不对都抛出 BackupError，此时尚未写入任何数据。
// 只收记忆图（isKeepsake：旧备份里停用的 :vp: 等丢掉）。images 里按摘要引用的图经 image 读回（没给 image 或读不到的跳过），同键已内嵌的不再读。
export async function parse(file: { text(): Promise<string> }, image?: ImageReader): Promise<BackupData> {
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
  const refs = imageRefs(data.images);
  const thumbs: BackupData['thumbs'] = list.map((x: unknown) => {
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
  if (image && refs.length) {
    const have = new Set(thumbs.map((x) => x.key));
    for (const { ref, blob } of await readRefs(
      refs.filter((r) => isKeepsake(r.key) && !have.has(r.key)),
      image,
    ))
      thumbs.push({ key: ref.key, value: { blob, w: ref.w, h: ref.h } });
  }
  return {
    exported: data.exported as string, // 不校验：面板只拿它 new Date()，读不出来显示 '?'
    storage,
    thumbs: thumbs.filter((x) => isKeepsake(x.key)),
    books: (data.books as RawBook[]).map((b) =>
      normalize({
        ...strip(b),
        tags: Array.isArray(b.tags) ? b.tags : [],
        bookmarks: Array.isArray(b.bookmarks) ? b.bookmarks : [],
      }),
    ),
  };
}

// 把自动备份（图按摘要引用）转成自带图的单个文件（「另存为文件」）：images 里的图读回后以 base64 写进 thumbs，去掉 images；
// 读不到的图跳过。不是这种格式（没有 images）的原样返回。其余字段原样保留，开头的摘要（exported、version、count）仍在 storage 之前。
export async function inline(file: Blob, image: ImageReader): Promise<Blob> {
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    return file;
  }
  if (!isObj(data) || !Array.isArray(data.images)) return file;
  const { thumbs, images, ...rest } = data,
    refs = imageRefs(images),
    parts: Array<string | Blob> = [JSON.stringify(rest).slice(0, -1) + ',"thumbs":['];
  let n = 0;
  const have = new Set<unknown>();
  for (const x of Array.isArray(thumbs) ? thumbs : []) {
    parts.push((n++ ? ',' : '') + JSON.stringify(x));
    if (isObj(x)) have.add(x.key);
  }
  for (const { ref, blob } of await readRefs(
    refs.filter((r) => !have.has(r.key)),
    image,
  ))
    parts.push((n++ ? ',' : '') + thumbJson(ref.key, ref.w, ref.h, blob, await base64(blob)));
  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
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
