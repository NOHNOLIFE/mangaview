// 添加对话框（add.ts）的待添加项，纯逻辑，不含界面。待添加项只记句柄，确认后才扫描，选入时不读盘。
// 项：{ kind: 'directory' | 'file', name, handle }；没有 File System Access API 时（回退的 <input>）为
// { kind, name, files: File[] }：一次文件夹选择是一个文件夹项（webkitRelativePath 的第一段是它的名称），选中的每个文件各是一项。
import type { DirRef, FileRef, PageKind } from '../types/model.ts';
import type { FileHost } from '../types/platform.ts';
import { sameEntry } from '../core/handles.ts';
import { kindOf, isPbf } from '../core/model.ts';
import { isPackName } from '../pack/volumes.ts';

export type AddHandle = DirRef | FileRef;
export interface HandleAddItem {
  kind: 'directory' | 'file';
  name: string;
  handle: AddHandle;
  files?: undefined;
}
export interface FilesAddItem {
  kind: 'directory' | 'file';
  name: string;
  files: File[];
  handle?: undefined;
}
export type AddItem = HandleAddItem | FilesAddItem;
export type AddItemType = 'folder' | PageKind | 'file';
export interface DragCounter {
  enter(): number;
  leave(): boolean;
  reset(): number;
}

// 压缩包的分卷后缀（src/pack/volumes.ts isPackName）：按字节切的 .001…、ZIP 跨卷包的 .z01…；选择框里列到 99 卷（更多的选「所有文件」）。
const VOLUMES = Array.from({ length: 99 }, (_, i) => String(i + 1).padStart(2, '0')).flatMap((n) => [
  '.0' + n,
  '.z' + n,
]);
// 文件选择框接受的类型：图片、视频、音频，PotPlayer 书签，外挂字幕（字幕按原样交给导入流程），压缩包（zip / cbz 与分卷），以及包旁的随书存档（.hib，与包一起选入时读回）。
export const PICK_TYPES: Record<string, string[]> = {
  'image/*': ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp', '.svg'],
  'video/*': ['.mp4', '.m4v', '.webm', '.mkv', '.mov', '.ogv'],
  'audio/*': ['.mp3', '.flac', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.weba'],
  'application/x-potplayer-bookmark': ['.pbf'],
  'text/plain': ['.srt', '.vtt', '.ass', '.ssa', '.lrc'],
  'application/zip': ['.zip', '.cbz', ...VOLUMES],
  'application/x-hibako-book': ['.hib'],
};
// 回退的 <input accept> 用同一张表。
export const ACCEPT: string = Object.entries(PICK_TYPES)
  .flatMap(([type, exts]) => (type.endsWith('/*') ? [type] : exts))
  .join(',');
export const fromHandle = (h: AddHandle): HandleAddItem => ({ kind: h.kind, name: h.name, handle: h });
// 回退：一次 <input> 选择得到的 File 列表 → 待添加项。
export function fromFiles(files: Iterable<File>): FilesAddItem[] {
  const dirs = new Map<string, FilesAddItem>(),
    out: FilesAddItem[] = [];
  for (const f of files) {
    const root = f.webkitRelativePath?.split('/')[0];
    if (!root) {
      out.push({ kind: 'file', name: f.name, files: [f] });
      continue;
    }
    if (!dirs.has(root)) {
      const it: FilesAddItem = { kind: 'directory', name: root, files: [] };
      dirs.set(root, it);
      out.push(it);
    }
    dirs.get(root)!.files.push(f);
  }
  return out;
}
// 列表里显示的类型：folder / image / video / audio / file（字幕、.pbf 等）。
export const typeOf = (it: AddItem): AddItemType =>
  it.kind === 'directory' ? 'folder' : (!isPbf(it.name) && kindOf(it.name)) || 'file';
// 回退项只有本次会话的 File：按相对路径、大小、修改时间比较。
const sig = (it: FilesAddItem): string =>
  it.files
    .map((f) => (f.webkitRelativePath || f.name) + ':' + f.size + ':' + f.lastModified)
    .sort()
    .join('|');
// 是否同一个文件夹 / 文件：句柄用 isSameEntry（sources.ts 的 sameEntry 经 timed 限时，卡住按不同处理），名称不同的一定不同，不必再问。
export async function same(a: AddItem, b: AddItem): Promise<boolean> {
  if (a.kind !== b.kind || a.name !== b.name) return false;
  if (a.handle && b.handle) return sameEntry(a.handle, b.handle);
  if (a.files && b.files) return sig(a) === sig(b);
  return false;
}
// 追加到列表（原地修改），重复的跳过。返回 { added: 新加的项, dups: 列表里与之重复的已有项 }。
export async function append(
  list: AddItem[],
  incoming: Iterable<AddItem>,
): Promise<{ added: AddItem[]; dups: AddItem[] }> {
  const added: AddItem[] = [],
    dups: AddItem[] = [];
  for (const it of incoming) {
    let dup: AddItem | null = null;
    for (const x of list)
      if (await same(x, it)) {
        dup = x;
        break;
      }
    if (dup) {
      if (!dups.includes(dup)) dups.push(dup);
      continue;
    }
    list.push(it);
    added.push(it);
  }
  return { added, dups };
}
// 确认时交给导入流程的内容：handles 句柄（文件夹与文件），dirs 其中的文件夹（添加为单个作品时作为根），files 回退模式的 File。
export function split(list: readonly AddItem[]): { handles: AddHandle[]; files: File[]; dirs: DirRef[] } {
  const handles: AddHandle[] = [],
    files: File[] = [];
  for (const it of list) {
    if (it.handle) handles.push(it.handle);
    else if (it.files) files.push(...it.files);
  }
  return { handles, files, dirs: handles.filter((h): h is DirRef => h.kind === 'directory') };
}
// 有文件夹或压缩包（包里可能有多个目录）：「添加为单个作品」可用。
export const hasFolder = (list: readonly AddItem[]): boolean =>
  list.some((it) => it.kind === 'directory' || isPackName(it.name));
// ---- 拖放（添加对话框与整个窗口的拖放共用）
export const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files');
// 拖进 / 拖出的计数：dragenter、dragleave 会随经过的子元素成对多次触发，计数回到 0 才算真正离开。
export function dragCounter(): DragCounter {
  let n = 0;
  return {
    enter: () => ++n,
    leave: () => (--n <= 0 ? ((n = 0), true) : false), // true：已经离开
    reset: () => (n = 0),
  };
}
// 拖放事件里的内容 → 待添加项。必须在 drop 事件里同步调用：句柄要在这时取出，之后 dataTransfer 就不可用了；没有 getAsFileSystemHandle 时退回 File（都在 FileHost.entriesOf 里）。
export function itemsOfDrop(e: DragEvent, host: Pick<FileHost, 'entriesOf'>): Promise<AddItem[]> {
  const dt = e.dataTransfer;
  if (!dt) return Promise.resolve([]);
  return host
    .entriesOf(dt)
    .then((picked) => ('handles' in picked ? picked.handles.map(fromHandle) : fromFiles(picked.files)));
}
