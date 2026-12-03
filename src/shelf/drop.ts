// 拖放导入：拖入覆盖层（默认区域、「添加为单个作品」、「添加到散图图集」三块）与窗口的拖放事件。拖放不经过选择框。
import type { FileHost } from '../types/platform.ts';
import { skipped } from '../core/scan.ts';
import { t } from '../core/locale.ts';
import { $, safe } from '../ui/dom.ts';
import { importAs, importPlace } from './import.ts';
import { hasFiles, dragCounter, itemsOfDrop } from './addlist.ts';
import { extend } from '../core/lang.ts';

let files: FileHost; // 拖放取句柄（install 时记下）

extend({
  dropLibrary: [
    'Drop to add to your library',
    '松开即可添加到书库',
    'ドロップしてライブラリに追加',
    '놓으면 서고에 추가됩니다',
  ],
  dropImages: [
    'Drop to add to Loose images',
    '松开即可添加到散图图集',
    'ドロップして個別の画像に追加',
    '놓으면 낱장 이미지에 추가됩니다',
  ],
});
// 拖入覆盖层：放在顶层（popover），书架等对话框打开时也看得见。上方是默认区域（按文件夹建书），下方左右并排「添加为单个作品」和「添加到散图图集」两块区域。
// 散图区域：拖入内容里的所有图片（包括文件夹里的，递归）都作为散图加入散图图集，不按文件夹建书；直接拖入的压缩包照普通导入各自成书。
// 只拖入图片文件（没有文件夹）时，整个覆盖层就是「添加到散图图集」。拖动途中读不到文件内容，只能看 items 的 kind / type：
// 图片、视频、音频文件的 type 是 image/* 等，文件夹的 type 为空；判断不出时按含文件夹处理。
const byId = <T extends HTMLElement = HTMLElement>(id: string) => $(id) as T;
const drag = dragCounter();
let onlyImages = false;
const dropOverlay = byId<HTMLDivElement>('dropOverlay'),
  zones = [...dropOverlay.querySelectorAll<HTMLElement>('.zone')];
const imagesOnly = (dt: DataTransfer | null): boolean => {
  const items = [...(dt?.items || [])];
  return items.length > 0 && items.every((x) => x.kind === 'file' && /^(image|video|audio)\//.test(x.type));
};
const zoneAt = (e: DragEvent): string | null => {
  if (dropOverlay.hidden) return null;
  if (onlyImages) return 'loose';
  for (const z of zones) {
    const r = z.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)
      return z.dataset.zone ?? null;
  }
  return null;
};
function overlay(show: boolean, dt?: DataTransfer | null): void {
  if (show) {
    onlyImages = imagesOnly(dt ?? null);
    dropOverlay.classList.toggle('images', onlyImages);
    dropOverlay.querySelector('.box use')?.setAttribute('href', onlyImages ? '#i-image-plus' : '#i-upload');
    byId('dropText').textContent = t(
      onlyImages ? 'dropImages' : importPlace() === 'library' ? 'dropLibrary' : 'dropHere',
    );
    dropOverlay.hidden = false;
    if (dropOverlay.showPopover && !dropOverlay.matches(':popover-open'))
      try {
        dropOverlay.showPopover();
      } catch {}
  } else {
    dropOverlay.hidden = true;
    for (const z of zones) z.classList.remove('over');
    if (dropOverlay.hidePopover && dropOverlay.matches(':popover-open'))
      try {
        dropOverlay.hidePopover();
      } catch {}
  }
}
export function install(host: FileHost): void {
  files = host;
  window.addEventListener('dragenter', (e) => {
    if (hasFiles(e)) {
      drag.enter();
      if (dropOverlay.hidden) overlay(true, e.dataTransfer);
    }
  });
  window.addEventListener('dragleave', (e) => {
    if (hasFiles(e) && drag.leave()) overlay(false);
  });
  window.addEventListener('dragover', (e) => {
    if (hasFiles(e)) {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      const at = onlyImages ? null : zoneAt(e);
      for (const z of zones) z.classList.toggle('over', z.dataset.zone === at);
    }
  });
  window.addEventListener('drop', (e) => {
    const zone = zoneAt(e),
      place = importPlace();
    drag.reset();
    overlay(false);
    if (!hasFiles(e)) return;
    e.preventDefault();
    const odd = skipped(),
      items = itemsOfDrop(e, files); // 句柄要在 drop 事件里同步取出
    safe(async () =>
      importAs(zone === 'merge' ? 'one' : zone === 'loose' ? 'loose' : 'many', await items, place, odd),
    )();
  });
}
