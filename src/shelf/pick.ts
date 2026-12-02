// 文件 / 文件夹选择入口：系统选择框（showDirectoryPicker / showOpenFilePicker）与不支持时回退的 <input>。
// choose 给添加对话框（add.ts）选文件夹或文件，只返回待添加项（句柄或本次会话的 File），不扫描；
// pick 给单本书重新指定文件夹，relocate 给散图图集定位原文件。
import type { Book, DirRef, FileRef, Place } from '../types/model.ts';
import type { ScanGroup, SkippedCounter } from '../types/provider.ts';
import { skipped, fileGroups, looseImages, looseFiles } from '../core/scan.ts';
import { reconnect } from '../core/rebind.ts';
import { settle, isMerged, isLoose } from '../core/sources.ts';
import { mediaSizes } from '../core/loose.ts';
import { t } from '../core/locale.ts';
import { $ as byId, safe, sayKey as domSayKey } from '../ui/dom.ts';
import { arrange as readerArrange } from '../reader/sort.ts';
import { add as importAdd } from './import.ts';
import { PICK_TYPES, ACCEPT, fromHandle, fromFiles } from './addlist.ts';
import { extend } from '../core/lang.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId(id) as T;
const sayKey = domSayKey as (key: string, ms?: number) => void;
const arrange = readerArrange as (book: Book, manual?: boolean) => Promise<void>;
const add = importAdd as (
  groups: Iterable<ScanGroup> | AsyncIterable<ScanGroup>,
  place?: Place,
  odd?: SkippedCounter | null,
) => Promise<Book[]>;

export type PickKind = 'folder' | 'file';
export interface AddItem {
  kind: 'directory' | 'file';
  name: string;
  handle?: DirRef | FileRef;
  files?: File[];
}
type PendingTarget = Book | ((files: File[]) => void);
interface FsaDir extends DirRef {
  values(): AsyncIterableIterator<DirRef | FileRef>;
}
interface FsaWindow {
  showDirectoryPicker?(opts?: { mode?: 'read' }): Promise<FsaDir>;
  showOpenFilePicker?(opts?: {
    multiple?: boolean;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }): Promise<FileRef[]>;
}
const fsa = () => window as unknown as FsaWindow;

extend({
  imageTypes: ['Images, videos and audio', '图片、视频和音频', '画像・動画・音声', '이미지, 동영상, 오디오'],
});
// 回退的 <input>：pendingInput 为要重新指定文件夹的书，或接收所选 File 的函数（添加对话框）。
let pendingInput: PendingTarget | null = null;
function input(kind: PickKind, target: PendingTarget): void {
  if (typeof pendingInput === 'function') pendingInput([]); // 上一次选择没有结果（取消）
  pendingInput = target;
  const el = $<HTMLInputElement>(kind + 'Input');
  el.value = '';
  el.click();
}
export function install(): void {
  $<HTMLInputElement>('fileInput').accept = ACCEPT;
  for (const kind of ['folder', 'file'] as const) {
    const el = $<HTMLInputElement>(kind + 'Input');
    el.addEventListener('cancel', () => {
      const target = pendingInput;
      pendingInput = null;
      if (typeof target === 'function') target([]);
    });
    el.onchange = safe(async (e: Event) => {
      const files = [...((e.target as HTMLInputElement).files ?? [])],
        book = pendingInput;
      pendingInput = null;
      if (typeof book === 'function') return book(files);
      const odd = skipped(),
        groups = fileGroups(files, odd);
      if (book && isLoose(book)) {
        const [g] = looseFiles(files);
        await rebound(book, g ? reconnect(book, g) : 0);
      } else if (book) {
        let count = 0;
        for (const g of groups) {
          const s = isMerged(book) ? book.sources.find((s) => s.title === g.title) : book.sources[0];
          if (isMerged(book) ? s : !book.title || g.title === book.title || groups.length === 1)
            count += reconnect(book, g, s);
        }
        await rebound(book, count);
      } else await add(groups, undefined, odd);
    });
  }
}
async function rebound(book: Book, count: number): Promise<void> {
  if (!count) {
    sayKey('noImages');
    return;
  }
  settle(book);
  await arrange(book);
}
// 散图图集定位原文件 / 恢复：在所选文件夹里（递归）按“相对目录 + 文件名”找回各页，见 sources.ts reconnect。返回找回的页数。
export async function relocate(book: Book, dir: DirRef, quiet?: boolean): Promise<number> {
  const [g] = await looseImages([dir]);
  if (g) await mediaSizes(book, g);
  const n = g ? reconnect(book, g) : 0;
  if (n || !quiet) await rebound(book, n);
  return n;
}
// 给已有的书重新指定文件夹（重新授权、定位原文件）。
export async function pick(kind: PickKind, book: Book): Promise<void> {
  const w = fsa();
  if (kind === 'folder' && w.showDirectoryPicker) {
    const dir = await w.showDirectoryPicker({ mode: 'read' });
    if (isLoose(book)) await relocate(book, dir);
    else {
      const pages: Array<{ name: string }> = [];
      for await (const h of dir.values()) if (h.kind === 'file') pages.push({ name: h.name });
      await rebound(book, reconnect(book, { dir, pages }));
    }
  } else input(kind, book);
}
// 添加对话框的选择：kind 为 'folder'（一个文件夹）或 'file'（可多选）。返回待添加项（addlist.ts），取消时为空数组。
export async function choose(kind: PickKind): Promise<AddItem[]> {
  try {
    const w = fsa();
    if (kind === 'folder' && w.showDirectoryPicker)
      return [fromHandle(await w.showDirectoryPicker({ mode: 'read' })) as AddItem];
    if (kind === 'file' && w.showOpenFilePicker)
      return (
        await w.showOpenFilePicker({ multiple: true, types: [{ description: t('imageTypes'), accept: PICK_TYPES }] })
      ).map((h) => fromHandle(h) as AddItem);
  } catch (e) {
    if ((e as { name?: string } | null)?.name === 'AbortError') return [];
    throw e;
  }
  return fromFiles(await new Promise<File[]>((r) => input(kind, r))) as AddItem[];
}
