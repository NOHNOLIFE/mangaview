// 文件与文件夹选择入口（支持系统选择器及 <input> 回退）。
import type { Book, DirRef } from '../types/model.ts';
import type { FileHost } from '../types/platform.ts';
import { skipped, fileGroups, looseImages, looseFiles } from '../core/scan.ts';
import { fileNames } from '../core/handles.ts';
import { reconnect } from '../core/rebind.ts';
import { settle, isMerged, isLoose } from '../core/sources.ts';
import { mediaSizes } from '../core/loose.ts';
import { t } from '../core/locale.ts';
import { $ as byId, safe, sayKey } from '../ui/dom.ts';
import { arrange } from '../reader/sort.ts';
import { add } from './import.ts';
import type { AddItem } from './addlist.ts';
import { PICK_TYPES, ACCEPT, fromHandle, fromFiles } from './addlist.ts';
import { extend } from '../core/lang.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId(id) as T;

export type PickKind = 'folder' | 'file';
type PendingTarget = Book | ((files: File[]) => void);
let files: FileHost;

extend({
  imageTypes: [
    'Images, videos, audio and archives',
    '图片、视频、音频和压缩包',
    '画像・動画・音声・圧縮ファイル',
    '이미지, 동영상, 오디오, 압축 파일',
  ],
});
let pendingInput: PendingTarget | null = null;
function input(kind: PickKind, target: PendingTarget): void {
  if (typeof pendingInput === 'function') pendingInput([]); // 上一次选择没有结果（取消）
  pendingInput = target;
  const el = $<HTMLInputElement>(kind + 'Input');
  el.value = '';
  el.click();
}
export function install(host: FileHost): void {
  files = host;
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
export async function relocate(book: Book, dir: DirRef, quiet?: boolean): Promise<number> {
  const [g] = await looseImages([dir]);
  if (g) await mediaSizes(book, g);
  const n = g ? reconnect(book, g) : 0;
  if (n || !quiet) await rebound(book, n);
  return n;
}
export async function pick(kind: PickKind, book: Book): Promise<void> {
  if (kind === 'folder' && files.canPickHandles) {
    const picked = await files.pickFolder();
    const dir = picked && 'handles' in picked ? (picked.handles[0] as DirRef | undefined) : undefined;
    if (!dir) return;
    if (isLoose(book)) await relocate(book, dir);
    else {
      const pages = (await fileNames(dir)).map((name) => ({ name }));
      await rebound(book, reconnect(book, { dir, pages }));
    }
  } else input(kind, book);
}
export async function choose(kind: PickKind): Promise<AddItem[]> {
  if (kind === 'folder' ? files.canPickHandles : files.canPickFiles) {
    const picked =
      kind === 'folder'
        ? await files.pickFolder()
        : await files.pickFiles({ multiple: true, types: [{ description: t('imageTypes'), accept: PICK_TYPES }] });
    return picked && 'handles' in picked ? picked.handles.map(fromHandle) : [];
  }
  return fromFiles(await new Promise<File[]>((r) => input(kind, r)));
}
