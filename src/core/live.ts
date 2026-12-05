// 文件选择器回退（无句柄）在本次会话持有的 File 映射，不入库、不进备份。
import type { Page } from '../types/model.ts';

export const live = new WeakMap<Page, File>(),
  pbfLive = new WeakMap<Page, File>(),
  subLive = new WeakMap<Page, Map<string, File>>();
