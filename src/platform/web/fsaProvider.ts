// SourceProvider 的 Web 实现：File System Access 的句柄（FileSystemDirectoryHandle / FileSystemFileHandle）。
// 这里是整个应用里唯一直接调用句柄方法（values、getFileHandle、getFile、queryPermission …）的地方：core 的扫描、读取、限时与失效探测都经 FsDriver
// （types/provider.ts），所以 core 不依赖 File System Access；每个驱动方法只是把现状的一次句柄调用原样搬过来（不重试、不缓存、不额外打开文件）。
// 装配（app.ts）：installSources({ fsa: createFsaProvider() })。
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
// DirRef / FileRef 是契约里不透明的引用（types/model.ts），在 Web 实现里它们就是 File System Access 的句柄：这三个函数是引用 → 句柄形状的唯一入口。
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
    // 没有 queryPermission 的引用（没有权限概念）当作已授权：不碰磁盘。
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
