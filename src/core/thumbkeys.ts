// 记忆图（书签缩略图、书的封面、视频的图）的键规则（纯函数）。这些图是用户数据：原文件改了、找不到了、书过期了都保留，
// 只在删除对应的书签 / 书时删除；随自动备份、手动备份与随书存档（.hib）保存。规则见 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §13。
// 键约定同 types/model.ts 的 ThumbRecord：`${书 id}:cover`（默认封面）| `:custom`（自定义封面）| `:bm:${书签 id}` | `:vt:${页名}`（视频的图）。
// 页面小图（缩略图栏、全屏缩略图）不在这里，仍是可重算的缓存。

export type KeepKind = 'cover' | 'custom' | 'bm' | 'vt';

/** 键属于哪一类记忆图；不是记忆图为 null。书 id 是 UUID，不含冒号。 */
export function keepKind(key: string): KeepKind | null {
  const i = key.indexOf(':');
  if (i <= 0) return null;
  const rest = key.slice(i + 1);
  if (rest === 'cover' || rest === 'custom') return rest;
  if (rest.startsWith('bm:') && rest.length > 3) return 'bm';
  if (rest.startsWith('vt:') && rest.length > 3) return 'vt';
  return null;
}

export const isKeepsake = (key: string): boolean => keepKind(key) !== null;

/** 键所属的书 id（不是记忆图也按第一个冒号前取）；没有冒号为 null。 */
export function keepBook(key: string): string | null {
  const i = key.indexOf(':');
  return i > 0 ? key.slice(0, i) : null;
}
