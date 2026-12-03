// 包索引上的虚拟目录树与它的 FsDriver：让 core 的扫描与列目录（core/scan.ts scan / listDir，字幕与 .pbf 配对）原样作用于压缩包。
// 树上的 DirRef / FileRef 只在本次会话有效（引用着索引），不得存进书目记录；持久化的是源上的 locator（包内目录前缀 + 包指纹）与 file（包文件句柄）。
import type { DirRef, FileRef } from '../types/model.ts';
import type { FsDriver } from '../types/provider.ts';
import type { PackEntry, PackIndex } from '../types/pack.ts';
import { notFound } from './errors.ts';

export interface PackDir extends DirRef {
  readonly tree: PackTree;
  /** 包内路径（'' 为包根）：即源的 locator.uri。 */
  readonly path: string;
  readonly kids: Array<PackDir | PackFile>;
}
export interface PackFile extends FileRef {
  readonly tree: PackTree;
  readonly path: string;
  readonly entry: PackEntry;
}
export interface PackTree {
  /** 包指纹。 */
  readonly fp: string;
  /** 根目录（名称为书名）。 */
  readonly root: PackDir;
  dir(path: string): PackDir | null;
  file(path: string): PackFile | null;
}

const refs = new WeakSet<object>();
export const isPackRef = (r: unknown): r is PackDir | PackFile => typeof r === 'object' && r !== null && refs.has(r);
export const isPackDir = (r: unknown): r is PackDir => isPackRef(r) && r.kind === 'directory';
/** 包内路径拼接（'' 为包根）。 */
export const joinPath = (dir: string, name: string): string => (dir ? dir + '/' + name : name);

export function packTree(index: PackIndex, title: string, fp: string): PackTree {
  const dirs = new Map<string, PackDir>(),
    files = new Map<string, PackFile>();
  let root: PackDir | null = null; // tree 与目录互相引用：下面建好根目录后补上
  const tree: PackTree = {
    fp,
    get root() {
      return root!;
    },
    dir: (path) => dirs.get(path) ?? null,
    file: (path) => files.get(path) ?? null,
  };
  const mkdir = (path: string, name: string): PackDir => {
    const d: PackDir = { kind: 'directory', name, tree, path, kids: [] };
    refs.add(d);
    dirs.set(path, d);
    return d;
  };
  root = mkdir('', title);
  const dirOf = (path: string): PackDir => {
    const have = dirs.get(path);
    if (have) return have;
    const cut = path.lastIndexOf('/'),
      parent = dirOf(cut < 0 ? '' : path.slice(0, cut)),
      d = mkdir(path, path.slice(cut + 1));
    parent.kids.push(d);
    return d;
  };
  for (const entry of index.entries) {
    const cut = entry.path.lastIndexOf('/'),
      parent = dirOf(cut < 0 ? '' : entry.path.slice(0, cut)),
      f: PackFile = { kind: 'file', name: entry.path.slice(cut + 1), tree, path: entry.path, entry };
    if (dirs.has(entry.path)) continue; // 同名的目录与文件：保留目录
    refs.add(f);
    files.set(entry.path, f);
    parent.kids.push(f);
  }
  return tree;
}

/** 树上的 FsDriver：列目录、按名取文件不碰磁盘；getFile 交给 provider（只有 direct 条目能零复制地给出 File）。 */
export function packDriver(getFile: (f: PackFile) => Promise<File>): FsDriver {
  const dir = (d: DirRef): PackDir => {
    if (!isPackDir(d)) throw notFound('not a pack directory');
    return d;
  };
  return {
    async *values(d) {
      yield* dir(d).kids;
    },
    async child(d, name) {
      const f = dir(d).kids.find((k): k is PackFile => k.kind === 'file' && k.name === name);
      if (!f) throw notFound();
      return f;
    },
    getFile(ref) {
      if (!isPackRef(ref) || ref.kind !== 'file') return Promise.reject(notFound('not a pack file'));
      return getFile(ref);
    },
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    isSameEntry: async (a, b) => a === b,
    readable: (ref) => isPackRef(ref),
  };
}
