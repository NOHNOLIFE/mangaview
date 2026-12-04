// 随书存档（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §7.4）：对单文件夹书、单压缩包书开启后，书目改动时把存档（core/exportrun.ts writeHib）
// 镜像写到书根的 hibako.hib 或包旁的 <包名>.hib。基础提交里是空实现，由随书存档组落地。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';

/**
 * 对这些书开启随书存档（Book.hibSync）并尽快写一次。启用新文件包（shelf/export.ts）之后调用：此时书的源已指向导出的位置，
 * 写权限已有（文件夹书的 dir、压缩包书的 parent 来自导出时选的目标文件夹）。不适用的书跳过。
 */
export async function enableBookHib(_list: readonly Book[]): Promise<void> {}

export function install(_ctx: Ctx): void {}
