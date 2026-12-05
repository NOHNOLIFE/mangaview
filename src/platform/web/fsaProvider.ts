// 唯一直接调用 File System Access 句柄方法的位置，使 core 不依赖 FSA。
import type { DirRef, FileRef } from '../../types/model.ts';
import type { FsDriver, RefPermission } from '../../types/provider.ts';
import { createSourceProvider } from '../../core/provider.ts';
import type { CoreSourceProvider } from '../../core/provider.ts';

// 句柄的方法不在 TypeScript 自带的 DOM 类型里（queryPermission 等）或不全：在这里声明一次，转换集中在下面三个小函数里。
type Handle = DirRef | FileRef;
interface PermissionHandle {
  queryPermission?(desc: { mode: 'read' }): Promise<RefPermission>;
  requestPermission(desc: { mode: 'read' }): Promise<RefPermission>;
  isSameEntry?(other: unknown): Promise<boolean>;
}
interface FsaDir extends DirRef, PermissionHandle {
  values(): AsyncIterableIterator<DirRef | FileRef>;
  getFileHandle(name: string): Promise<FileRef>;
}
interface FsaFile extends FileRef, PermissionHandle {
  getFile?(): Promise<File>;
}
// DirRef / FileRef 在 Web 实现中即 FSA 句柄，lib.dom 缺权限方法声明
const dirOf = (ref: DirRef): FsaDir => ref as unknown as FsaDir;
const fileOf = (ref: FileRef): FsaFile => ref as unknown as FsaFile;
const permOf = (ref: Handle): PermissionHandle => ref as unknown as PermissionHandle;

export function createFsaDriver(): FsDriver {
  return {
    values: (dir) => dirOf(dir).values(),
    child: (dir, name) => dirOf(dir).getFileHandle(name),
    getFile: (ref) => {
      const h = fileOf(ref);
      if (!h.getFile) return Promise.reject(new DOMException('', 'NotFoundError'));
      return h.getFile();
    },
    // 无 queryPermission 的引用（无权限概念）视作已授权且不碰磁盘
    queryPermission: (ref) => {
      const h = permOf(ref);
      return h.queryPermission ? h.queryPermission({ mode: 'read' }) : Promise.resolve('granted');
    },
    requestPermission: (ref) => permOf(ref).requestPermission({ mode: 'read' }),
    isSameEntry: (a, b) => {
      const h = permOf(a);
      return h.isSameEntry ? h.isSameEntry(b) : Promise.resolve(false);
    },
    readable: (ref) => typeof (ref as unknown as FsaFile).getFile === 'function',
  };
}

export function createFsaProvider(): CoreSourceProvider {
  return createSourceProvider('fsa', createFsaDriver());
}
