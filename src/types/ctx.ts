// 汇总各目录切片为完整 Ctx；types/ 中唯一允许 import 各目录 types.ts 的文件。
import type { CoreCtx } from '../core/types.ts';
import type { UiCtx } from '../ui/types.ts';
import type { ReaderCtx } from '../reader/types.ts';
import type { ShelfCtx } from '../shelf/types.ts';
import type { MarksCtx } from '../marks/types.ts';
import type { MediaCtx } from '../media/types.ts';
import type { PanelsCtx } from '../panels/types.ts';

export interface AppCtx {
  /** 装配完成、已载入书目并打开上次读的书之后置 true。 */
  started: boolean;
}

export type Ctx = AppCtx & CoreCtx & UiCtx & ReaderCtx & ShelfCtx & MarksCtx & MediaCtx & PanelsCtx;
export type Install = (ctx: Ctx) => void | Promise<void>;
