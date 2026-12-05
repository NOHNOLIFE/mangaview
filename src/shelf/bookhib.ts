// 随书存档（.hib）镜像同步：由持锁窗口在书目或记忆图变更时写回原书位置（主存档仍在应用库）。
import type { Ctx } from '../types/ctx.ts';
import type { Book, BookId, DirRef, ReadingAnchor } from '../types/model.ts';
import type { RefPermission } from '../types/provider.ts';
import type { ReadingPosKey } from '../types/prefs.ts';
import type { HibRoot, HibSigs, HibSync, HibWrite } from '../core/bookhib.ts';
import type { HibDeps } from '../core/exportrun.ts';
import { canHib, createHibSync, hibPlan, hibRoot, hibSigs, hibTarget, levelOf } from '../core/bookhib.ts';
import { writeHib } from '../core/exportrun.ts';
import { buildHib } from '../core/hib.ts';
import { keepBook, keepKind } from '../core/thumbkeys.ts';
import { normalize } from '../core/normalize.ts';
import { storage } from '../core/store.ts';
import { fileIn, timed } from '../core/handles.ts';
import { digest, samePack } from '../core/match.ts';
import { extend } from '../core/lang.ts';
import { say } from '../ui/dom.ts';
import { zipWriter } from '../pack/zipwrite.ts';
import { joinParts } from '../pack/fingerprint.ts';

declare const __MV_VERSION__: string;

extend({
  bookHib: ['Save data with the book', '随书存档', '本と一緒にデータを保存', '책과 함께 데이터 저장'],
  bookHibN: [
    'Save data with the books ({n})',
    '随书存档 {n}',
    '本と一緒にデータを保存 {n}',
    '책과 함께 데이터 저장 {n}',
  ],
  bookHibRetry: [
    'Write the book’s save file now…',
    '补写随书存档…',
    '本の保存ファイルを今すぐ書き込む…',
    '책의 저장 파일 지금 쓰기…',
  ],
  bookHibOn: [
    'Saving data with “{name}”: hibako.hib next to its files is kept up to date',
    '已开启随书存档：《{name}》的数据会同步写到它旁边的 .hib 文件',
    '「{name}」のデータを本の隣の .hib ファイルにも保存します',
    '「{name}」의 데이터를 책 옆의 .hib 파일에도 저장합니다',
  ],
  bookHibOnN: [
    'Saving data with {n} books',
    '已对 {n} 本书开启随书存档',
    '{n} 冊の本でデータを一緒に保存します',
    '책 {n}권의 데이터를 함께 저장합니다',
  ],
  bookHibOff: [
    'Stopped saving data with {n} book(s); existing .hib files are left as they are',
    '已对 {n} 本书关闭随书存档，已有的 .hib 文件留着',
    '{n} 冊の保存をやめました。既存の .hib ファイルはそのまま残ります',
    '책 {n}권의 함께 저장을 껐습니다. 기존 .hib 파일은 그대로 둡니다',
  ],
  bookHibDenied: [
    'No permission to write, not turned on for {n} book(s)',
    '没有得到写入权限，{n} 本书未开启随书存档',
    '書き込みの許可がないため、{n} 冊はオンにしませんでした',
    '쓰기 권한이 없어 책 {n}권은 켜지 않았습니다',
  ],
  bookHibAsk: [
    'To save data with “{name}”, allow writing to its folder.',
    '为《{name}》开启随书存档，需要允许写入它所在的文件夹。',
    '「{name}」のデータを一緒に保存するには、フォルダーへの書き込みを許可してください。',
    '「{name}」의 데이터를 함께 저장하려면 폴더 쓰기를 허용하세요.',
  ],
  bookHibAllow: ['Allow…', '允许…', '許可…', '허용…'],
  bookHibPick: [
    'To save data with “{name}”, choose the folder that contains “{pack}” (the save file goes next to it).',
    '为《{name}》开启随书存档，请选择「{pack}」所在的文件夹（存档写在包旁边）。',
    '「{name}」のデータを一緒に保存するには、「{pack}」があるフォルダーを選んでください（保存ファイルはその隣に置きます）。',
    '「{name}」의 데이터를 함께 저장하려면 「{pack}」이 있는 폴더를 선택하세요(저장 파일은 그 옆에 둡니다).',
  ],
  bookHibChoose: ['Choose folder…', '选择文件夹…', 'フォルダーを選ぶ…', '폴더 선택…'],
  bookHibNoPack: [
    '“{pack}” isn’t in that folder',
    '所选文件夹里没有「{pack}」',
    'そのフォルダーに「{pack}」がありません',
    '그 폴더에 「{pack}」이 없습니다',
  ],
  bookHibDone: ['Save file written', '已写入随书存档', '保存ファイルを書き込みました', '저장 파일을 썼습니다'],
  bookHibWait: [
    'Couldn’t write the save file now; it will be written later',
    '暂时写不了随书存档，稍后补写',
    '今は保存ファイルを書き込めません。あとで書き込みます',
    '지금은 저장 파일을 쓸 수 없습니다. 나중에 씁니다',
  ],
});

const LOCK = 'mv-bookhib',
  PENDING = 'mv-hibPending', // localStorage：还没写成的书（本机状态，不进备份）
  START = 10_000;
type Note = { type: 'flush' } | { type: 'now'; ids: BookId[] };

let ctx: Ctx | null = null,
  engine: HibSync | null = null, // 仅持锁窗口持有
  post: (n: Note) => void = () => {};
const sigs = new Map<BookId, HibSigs>();

const posOf = (id: BookId): ReadingAnchor | null =>
  (ctx!.get as unknown as (key: ReadingPosKey) => ReadingAnchor | null)(`pos:${id}`); // 按书的阅读位置不在 PrefSchema 里（同 reader/session.ts getPos）
const deps = (): HibDeps => ({
  zip: zipWriter,
  thumb: (key) => storage().thumbs.get(key),
  version: __MV_VERSION__,
  pos: (b) => posOf(b.id),
  now: () => Date.now(),
});
// 权限：查询限时（卡住的句柄按没有权限），申请不限时（等用户回答）。
const access = (dir: DirRef, ask: boolean): Promise<RefPermission> =>
  ask
    ? ctx!.host.files.writeAccess(dir, true)
    : timed(dir, () => ctx!.host.files.writeAccess(dir, false)).catch((): RefPermission => 'prompt');
// 从存储读最新记录，以包含其他窗口的同步改动。
async function stored(id: BookId): Promise<Book | null> {
  const rec = await storage().books.get(id);
  return rec && typeof rec === 'object' ? normalize(rec) : null;
}
const sigsOf = (book: Book, root: HibRoot): HibSigs =>
  hibSigs(
    buildHib(book, {
      pathOf: hibPlan(book, root).pathOf,
      pos: posOf(book.id),
      version: '',
      now: 0,
      ...(root.at === 'pack' && { pack: root.pack }),
    }),
  );

async function writeBook(id: BookId): Promise<HibWrite> {
  const book = await stored(id);
  if (!book?.hibSync) {
    sigs.delete(id);
    return 'skip';
  }
  const root = hibRoot(book);
  if (!root) return 'skip';
  const { dir, name } = hibTarget(root);
  if (!dir || (await access(dir, false)) !== 'granted') return 'wait';
  const hib = await writeHib(
    ctx!.host.files.writeFolderAt(dir),
    name,
    book,
    hibPlan(book, root),
    deps(),
    root.at === 'pack' ? root.pack : undefined,
  );
  sigs.set(id, hibSigs(hib));
  return 'done';
}
// 开着随书存档的书（本窗口内存里的标记），或写过的（刚在别的窗口关掉、删掉的也要知道）：别的书的写入不看，不为它们读存储。
const watched = (id: BookId | null): id is BookId => !!id && (!!ctx!.books.get(id)?.hibSync || sigs.has(id));
// 仅当持久化内容摘要变化时才调度写入，跳过纯派生字段改动。
async function bookWritten(id: BookId): Promise<void> {
  if (!engine || !watched(id)) return;
  const book = await stored(id).catch(() => null);
  const root = book?.hibSync ? hibRoot(book) : null;
  if (!book || !root) {
    engine.drop(id);
    sigs.delete(id);
    return;
  }
  const level = levelOf(sigs.get(id), sigsOf(book, root));
  if (level) engine.touch(id, level);
}
function thumbWritten(key: string): void {
  const id = keepBook(key),
    kind = keepKind(key);
  if (engine && kind && watched(id)) engine.touch(id, kind === 'custom' || kind === 'bm' ? 'soon' : 'late');
}
function posWritten(key: string): void {
  const id = key.startsWith('pos:') ? key.slice(4) : null;
  if (engine && watched(id)) engine.touch(id, 'late');
}
const ids = (v: unknown): BookId[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
function pending(): { u: BookId[]; f: BookId[] } {
  try {
    const v = JSON.parse(storage().kv.get(PENDING) ?? 'null') as { u?: unknown; f?: unknown } | null;
    return { u: ids(v?.u), f: ids(v?.f) };
  } catch {
    return { u: [], f: [] };
  }
}
function savePending(u: BookId[], f: BookId[]): void {
  try {
    if (u.length || f.length) storage().kv.set(PENDING, JSON.stringify({ u, f }));
    else storage().kv.remove(PENDING);
  } catch {}
}
// 取得锁：接手写入。上次没写成的补写，其余开着的书以现在的内容为准（之后有改动才写）。
function lead(): void {
  const was = pending(),
    later = new Set([...was.u, ...was.f]);
  engine = createHibSync({ write: writeBook, unsaved: savePending });
  engine.restore(was.u, was.f);
  for (const b of ctx!.books.values()) {
    if (!b.hibSync || later.has(b.id)) continue;
    const root = hibRoot(b);
    if (root) sigs.set(b.id, sigsOf(b, root));
  }
  setTimeout(() => void engine?.retry(), START);
}
async function writeNow(ids: BookId[]): Promise<Array<HibWrite | null>> {
  if (engine) return Promise.all(ids.map((id) => engine!.now(id)));
  post({ type: 'now', ids });
  return ids.map(() => null);
}

async function pickParent(book: Book, root: Extract<HibRoot, { at: 'pack' }>): Promise<DirRef | null> {
  const c = ctx!;
  const ok = await c.confirm(c.fmt('bookHibPick', { name: c.title(book), pack: root.name }), {
    ok: c.t('bookHibChoose'),
  });
  if (!ok) return null;
  const folder = await c.host.files.pickWriteFolder({ id: LOCK }).catch(() => null),
    dir = folder?.ref?.();
  if (!dir) return null;
  const files = await Promise.all(root.files.map((f) => fileIn(dir, f.name))).catch(() => null);
  if (!files || !samePack(await digest(joinParts(files)), root.pack)) {
    say(c.fmt('bookHibNoPack', { pack: root.name }));
    return null;
  }
  return dir;
}
// 批量从第二本起可能已失去用户手势，需先经 confirm 重新取得手势再弹窗申请权限。
async function grant(book: Book): Promise<boolean | null> {
  const c = ctx!,
    root = hibRoot(book);
  if (!root) return false;
  if (root.at === 'pack' && !root.parent) {
    const dir = await pickParent(book, root);
    if (!dir) return null;
    for (const s of book.sources) s.parent = dir;
    return true;
  }
  const dir = hibTarget(root).dir!;
  let p = await access(dir, false);
  if (p !== 'granted') p = await access(dir, true);
  if (p === 'prompt' && (await c.confirm(c.fmt('bookHibAsk', { name: c.title(book) }), { ok: c.t('bookHibAllow') })))
    p = await access(dir, true);
  return p === 'granted';
}
export async function setBookHib(list: readonly Book[], on: boolean): Promise<void> {
  const c = ctx;
  if (!c) return;
  if (!on) {
    const off = list.filter((b) => b.hibSync);
    for (const b of off) {
      delete b.hibSync;
      engine?.drop(b.id);
      sigs.delete(b.id);
      await c.persist(b);
    }
    if (off.length) say(c.fmt('bookHibOff', { n: off.length }));
    return;
  }
  const done: Book[] = [];
  let denied = 0;
  for (const b of list) {
    if (b.hibSync || !canHib(b) || c.expired(b)) continue;
    const ok = await grant(b);
    if (!ok) {
      if (ok === false) denied++;
      continue;
    }
    b.hibSync = true;
    await c.persist(b);
    done.push(b);
  }
  if (denied) say(c.fmt('bookHibDenied', { n: denied }));
  else if (done.length)
    say(done.length === 1 ? c.fmt('bookHibOn', { name: c.title(done[0]) }) : c.fmt('bookHibOnN', { n: done.length }));
  await writeNow(done.map((b) => b.id));
}
export const hibWaiting = (book: Book): boolean => !!book.hibSync && pending().f.includes(book.id);
export async function retryBookHib(book: Book): Promise<void> {
  const c = ctx;
  if (!c || !book.hibSync) return;
  const root = hibRoot(book),
    picks = root?.at === 'pack' && !root.parent;
  const ok = await grant(book);
  if (ok === false) say(c.fmt('bookHibDenied', { n: 1 }));
  if (!ok) return;
  if (picks) await c.persist(book);
  const [r] = await writeNow([book.id]);
  if (r) say(c.t(r === 'done' ? 'bookHibDone' : 'bookHibWait'));
}

// 导出后启用新文件包时调用：导出阶段已取得写权限，不再重复弹窗。
export async function enableBookHib(list: readonly Book[]): Promise<void> {
  const c = ctx;
  if (!c) return;
  const ids: BookId[] = [];
  for (const b of list) {
    if (!canHib(b)) continue;
    if (!b.hibSync) {
      b.hibSync = true;
      await c.persist(b);
    }
    ids.push(b.id);
  }
  await writeNow(ids);
}

export function install(c: Ctx): void {
  ctx = c;
  const { windows } = c.host,
    channel = windows.channel(LOCK);
  post = (n) => channel?.post(n);
  channel?.onMessage((m) => {
    const n = m as Note;
    if (!engine || !n || typeof n !== 'object') return;
    if (n.type === 'flush') void engine.flush();
    else if (n.type === 'now' && Array.isArray(n.ids))
      for (const id of n.ids) if (typeof id === 'string') void engine.now(id);
  });
  if (windows.locks)
    void windows.locks
      .request(LOCK)
      .then(lead) // 一直持有到窗口关闭
      .catch(() => {});
  else lead();
  storage().onWrite((store, method, key) => {
    if (!engine || typeof key !== 'string') return;
    if (store === 'books') void bookWritten(key);
    else if (store === 'thumbs' && method === 'put') thumbWritten(key);
  });
  c.on('remoteBooks', (ids) => {
    for (const id of ids) void bookWritten(id);
  });
  c.on('remoteWrite', (keys) => {
    for (const k of keys) thumbWritten(k);
  });
  c.on('kv', posWritten);
  c.on('storage', posWritten);
  const flush = () => {
    if (engine) void engine.flush();
    else post({ type: 'flush' });
  };
  windows.onVisibility((hidden) => {
    if (hidden) flush();
    else void engine?.retry();
  });
  windows.onPageHide(flush);
}
