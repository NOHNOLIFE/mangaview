// ctx 的装配：各目录切片（*/types.ts）拼成完整的 Ctx。这是 types/ 里唯一允许 import 目录切片的文件（tests/core/layers.test.mjs 放行）。只放类型，零运行时代码。
// 现状 ctx 在 app.ts 里建（对象字面量 + 各模块 install(ctx) 追加成员，共 81 个：80 个被使用，step 只定义未使用）；
// 目标：app.ts 里 Ctx 有完整类型，各模块 install(ctx: Ctx)，或只声明自己用到的切片（Pick / 交叉类型，如 install(ctx: CoreCtx & UiCtx)），降低耦合。
// 成员归属表见 HiBako_H/pwa/docs/tracking/ts-p1/ctx-ownership.md；新增成员先加进对应目录的切片，不要直接往 Ctx 加。
import type { CoreCtx } from '../core/types.ts';
import type { UiCtx } from '../ui/types.ts';
import type { ReaderCtx } from '../reader/types.ts';
import type { ShelfCtx } from '../shelf/types.ts';
import type { MarksCtx } from '../marks/types.ts';
import type { MediaCtx } from '../media/types.ts';
import type { PanelsCtx } from '../panels/types.ts';

/** app.ts 自己放上去的成员（不属于任何目录）。 */
export interface AppCtx {
  /** 装配完成、已载入书目并打开上次读的书之后置 true（app.ts）。 */
  started: boolean;
}

export type Ctx = AppCtx & CoreCtx & UiCtx & ReaderCtx & ShelfCtx & MarksCtx & MediaCtx & PanelsCtx;
/** 模块的安装函数：app.ts 按依赖顺序调用。 */
export type Install = (ctx: Ctx) => void | Promise<void>;
