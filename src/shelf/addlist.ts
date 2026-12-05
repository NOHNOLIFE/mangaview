// 添加列表的纯逻辑：仅记录句柄或回退 File，确认导入前不读盘。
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

// 文件选择框仅列出前 99 卷（.001–.099、.z01–.z99），更多分卷需选「所有文件」。
const VOLUMES = Array.from({ length: 99 }, (_, i) => String(i + 1).padStart(2, '0')).flatMap((n) => [
  '.0' + n,
  '.z' + n,
]);
export const PICK_TYPES: Record<string, string[]> = {
  'image/*': ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp', '.svg'],
  'video/*': ['.mp4', '.m4v', '.webm', '.mkv', '.mov', '.ogv'],
  'audio/*': ['.mp3', '.flac', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.weba'],
  'application/x-potplayer-bookmark': ['.pbf'],
  'text/plain': ['.srt', '.vtt', '.ass', '.ssa', '.lrc'],
  'application/zip': ['.zip', '.cbz', ...VOLUMES],
  'application/x-hibako-book': ['.hib'],
};
export const ACCEPT: string = Object.entries(PICK_TYPES)
  .flatMap(([type, exts]) => (type.endsWith('/*') ? [type] : exts))
  .join(',');
export const fromHandle = (h: AddHandle): HandleAddItem => ({ kind: h.kind, name: h.name, handle: h });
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
export const typeOf = (it: AddItem): AddItemType =>
  it.kind === 'directory' ? 'folder' : (!isPbf(it.name) && kindOf(it.name)) || 'file';
// 回退模式没有句柄，按相对路径、大小和修改时间判重。
const sig = (it: FilesAddItem): string =>
  it.files
    .map((f) => (f.webkitRelativePath || f.name) + ':' + f.size + ':' + f.lastModified)
    .sort()
    .join('|');
// sameEntry 经 timed 限时，卡住按不同处理；名称不同先短路避免不必要的文件系统调用。
export async function same(a: AddItem, b: AddItem): Promise<boolean> {
  if (a.kind !== b.kind || a.name !== b.name) return false;
  if (a.handle && b.handle) return sameEntry(a.handle, b.handle);
  if (a.files && b.files) return sig(a) === sig(b);
  return false;
}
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
export function split(list: readonly AddItem[]): { handles: AddHandle[]; files: File[]; dirs: DirRef[] } {
  const handles: AddHandle[] = [],
    files: File[] = [];
  for (const it of list) {
    if (it.handle) handles.push(it.handle);
    else if (it.files) files.push(...it.files);
  }
  return { handles, files, dirs: handles.filter((h): h is DirRef => h.kind === 'directory') };
}
// 压缩包内可能含多个目录，因此也允许「添加为单个作品」。
export const hasFolder = (list: readonly AddItem[]): boolean =>
  list.some((it) => it.kind === 'directory' || isPackName(it.name));
export const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files');
// 拖进 / 拖出的计数：dragenter、dragleave 会随经过的子元素成对多次触发，计数回到 0 才算真正离开。
export function dragCounter(): DragCounter {
  let n = 0;
  return {
    enter: () => ++n,
    leave: () => (--n <= 0 ? ((n = 0), true) : false),
    reset: () => (n = 0),
  };
}
// 必须在 drop 事件同步阶段调用：事件返回后 dataTransfer 里的文件句柄会失效。
export function itemsOfDrop(e: DragEvent, host: Pick<FileHost, 'entriesOf'>): Promise<AddItem[]> {
  const dt = e.dataTransfer;
  if (!dt) return Promise.resolve([]);
  return host
    .entriesOf(dt)
    .then((picked) => ('handles' in picked ? picked.handles.map(fromHandle) : fromFiles(picked.files)));
}
