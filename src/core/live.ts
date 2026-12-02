// 本次会话持有的文件：文件选择器回退（没有句柄）只在本次会话持有 File，不向浏览器存储复制原图，也不进备份。键都是页对象。
// live：页 → 它的 File；pbfLive：页 → 配对的 .pbf 的 File；subLive：页 → Map(字幕文件名 → File)。
// 读写它们的有 sources.ts（取文件）、scan.ts（扫描时记下）、sidecars.ts（.pbf 与字幕）、loose.ts、rebind.ts（并入、重新关联时带到别的页上）。
// 无句柄依赖：留在 core 作会话状态（provider 之外，ResourceResolver 先查它）。
import type { Page } from '../types/model.ts';

export const live = new WeakMap<Page, File>(),
  pbfLive = new WeakMap<Page, File>(),
  subLive = new WeakMap<Page, Map<string, File>>();
