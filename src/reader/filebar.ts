// 文件行：总控栏上面的一行（行容器是 ctx.controlBar.fileRow，即 #filebar，高度恒为一行 44px，与总控栏一起弹出 / 收起、同宽），作用于当前文件
// （ctx.media.target()：有当前曲目时就是它——播放或暂停、在不在视窗里、在不在本书都一样；没有当前曲目时是阅读焦点所在的页，
// 规则见 core/selection.ts fileTarget；长按 A / D 作用于同一个对象；空格作用于阅读焦点，见 spaceAction）。行里显示什么由文件类型决定（core/filebar.ts rowOf）：
// - 图片：文件名在行的正中（可选中复制，过长省略中间），右端是三个按钮「添加书签」「标记范围」「设置为封面」
//   （前两个是 media/trackbar.ts 的组件按钮，设置为封面是 ctx.actions.setCover），虚拟书的页上末尾多一个「在原书中显示」（trackbar.ts 的 markKit）；
//   有前置标记（标记范围，ctx.range）时「标记范围」的图标左半边亮起，进度条上标出它的位置；
// - 视频、音频（阅读焦点在媒体上，或有后台播放的当前曲目）：[播放键] [进度条，占满] [时间]，不显示文件名与按钮。播放键是圆形主按钮（.cb-round.media，
//   与控制行正中的「自动滚动」同大小同造型，等同媒体自己的播放键）；进度条有书签标记、悬停预览，合并进度条开着时显示当前曲目所在的合并段；
//   时间是「轴上的位置 / 轴总长」，悬停或键盘聚焦时原位换成「快退」「快进」。
//   悬停或键盘聚焦播放键 / 时间时弹出媒体功能面板（media/mediapanel.ts）：画面的去向（播放器面板、全屏）、上一个 / 下一个媒体、音量、播放速率、
//   书签与封面、循环范围、合并进度条、字幕。
// - 没有当前文件：行占位、内容为空。
// 任何宽度都是一行、不溢出：进度条让出宽度，窄到放不下最小宽度时先收起时间（播放键仍可悬停弹出面板）；图片的文件名省略中间。
// 标题行与播放行是与播放器面板功能栏共用的组件（media/trackbar.ts），这里只是按文件类型显示其中之一。
// 只在总控栏显示时更新：显示时取一次，之后随 'media' 事件（'current' 当前文件变了、'state' 播放 / 暂停、'time' 时间、'merge' 合并段变了）更新；
// 收起后不做任何工作（面板自己只在开着时更新）。
// ctx.fileBar = { panel }：媒体功能面板（open() 是否开着、show(触发处元素)、hide()），测试与别的模块用。
import type { Ctx } from '../types/ctx.ts';
import type { Book, Page, PageKind } from '../types/model.ts';
import type { FileBarPanel } from './types.ts';
import { extend } from '../core/lang.ts';
import { rowOf, buttonsOf, timeFits } from '../core/filebar.ts';
import { make as rawMake, icon, setIcon, setLabel } from '../ui/dom.ts';
import { trackBar as rawTrackBar } from '../media/trackbar.ts';
import { mediaPanel as rawMediaPanel } from '../media/mediapanel.ts';

interface FileTarget {
  book: Book;
  page: Page;
  kind: PageKind;
  player: { state?: string } | null;
}
interface TrackBarOptions {
  names: { head: string; name: string; tools: string; line: string; play: string; time: string };
  button(id: string, name: string, label: string, action: () => void): HTMLButtonElement;
  target(): FileTarget | null;
  live?: () => boolean;
  press(f: FileTarget): unknown;
  playable?: (f: FileTarget | null) => boolean;
  hud?: unknown;
  after?: (() => void) | null;
}
interface TrackBarHandle {
  head: HTMLDivElement;
  name: HTMLDivElement;
  tools: HTMLDivElement;
  line: HTMLDivElement;
  play: HTMLButtonElement;
  time: { box: HTMLElement };
  setTools(nodes: HTMLElement[], opts?: { origin?: 'mark' | 'end' }): void;
  refresh(): boolean;
  states(): void;
  progress(): boolean;
  marks(book?: Book | null): void;
  lang(): void;
  file(): FileTarget | null;
}
type MediaWithPress = Ctx['media'] & {
  press(player: unknown, source: string): void;
};
const make = rawMake as unknown as Ctx['make'];
const trackBar = rawTrackBar as unknown as (ctx: Ctx, opts: TrackBarOptions) => TrackBarHandle;
const mediaPanel = rawMediaPanel as unknown as (ctx: Ctx, opts: { host: HTMLElement }) => FileBarPanel;

extend({
  fbBar: ['File bar', '文件栏', 'ファイルバー', '파일 바'],
});

export function install(ctx: Ctx): void {
  const row = ctx.controlBar.fileRow;
  if (!row) return;
  const { t } = ctx;
  const M = () => ctx.media as MediaWithPress | undefined;
  const showing = () => ctx.controlBar.showing();

  // ---- DOM
  function btn(cls: string, name: string, action?: () => void): HTMLButtonElement {
    const b = make('button', 'cb-btn ' + cls);
    b.append(icon(name));
    if (action) b.addEventListener('click', action);
    return b;
  }
  // 标题行与播放行（media/trackbar.ts）：作用于当前文件；只在总控栏显示时响应。
  const bar = trackBar(ctx, {
    names: {
      head: 'fb-head',
      name: 'fb-name',
      tools: 'fb-head-tools',
      line: 'fb-line',
      play: 'fb-play',
      time: 'fb-time',
    },
    button: (id, name, _label, action) => btn(id === 'play' ? 'cb-round media' : 'fb-x', name, action),
    target: () => (M()?.target() as FileTarget | null) ?? null,
    live: showing,
    press: (f) => f.player && M()?.press(f.player, 'bar'),
    after: () => later(),
  });
  const { head, line, time } = bar;
  const cover = btn('fb-x', 'cover', () => {
    ctx.actions.setCover?.(bar.file()?.player ?? undefined);
    later();
  });
  cover.dataset.slot = 'cover';
  bar.setTools([cover]);
  row.append(head, line);
  row.hidden = false;
  // 媒体功能面板：两个触发处（播放键、时间）。
  const panel = mediaPanel(ctx, { host: row });
  panel.attach(bar.play, 'play');
  panel.attach(time.box, 'time');

  // ---- 状态显示
  let timeW = 0;
  function refresh() {
    bar.refresh();
    const tg = bar.file(),
      kind = rowOf(tg?.kind);
    row.dataset.kind = tg?.kind ?? '';
    head.hidden = kind !== 'name';
    line.hidden = kind !== 'line';
    states();
    fit();
    if (kind !== 'line' && panel.open()) panel.hide();
  }
  // 窄窗口：进度条让出宽度；放不下最小宽度时收起时间（core/filebar.ts timeFits）。
  function fit() {
    if (line.hidden || !showing()) return;
    const hidden = line.classList.contains('no-time');
    if (!hidden) timeW = time.box.offsetWidth || timeW;
    const fits = timeFits(line.clientWidth, timeW);
    if (fits === !hidden) return;
    line.classList.toggle('no-time', !fits);
  }
  function states() {
    const tg = bar.file(),
      p = tg?.player ?? null,
      failed = p?.state === 'failed',
      has = new Set(buttonsOf(tg?.kind));
    cover.disabled = !has.has('cover') || failed || !ctx.canSetCover?.(p ?? undefined);
    setIcon(cover, 'cover');
    setLabel(cover, t('coverHere'));
    row.setAttribute('aria-label', t('fbBar'));
  }

  // ---- 更新：只在显示时
  let frame = 0;
  function later() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (showing()) refresh();
      });
  }
  ctx.on('controlbar', (on: boolean, _reason?: 'pin') => {
    if (on) refresh();
    else panel.hide();
  });
  let rowWidth = 0;
  new ResizeObserver(() => {
    // 总控栏变宽 / 变窄（窗口缩放、侧栏停靠）时重新排；高度变化不用
    const w = row.clientWidth;
    if (w === rowWidth) return;
    rowWidth = w;
    if (showing()) fit();
  }).observe(row);
  ctx.on('media', (key) => {
    if (!showing()) return;
    if (key === 'time') {
      if (bar.progress()) fit(); // 时间轴变了（读到时长、时间范围变化）：时间的宽度跟着变
    } else if (key === 'state') {
      states();
      bar.states();
      bar.progress();
    } else refresh();
  });
  const redraw = (book: Book) => showing() && bar.marks(book);
  ctx.on('marks', (book) => {
    if (!showing()) return;
    redraw(book);
    bar.states();
  });
  ctx.on('synced', (book, keys) => keys.includes('bookmarks') && redraw(book));
  // 前置标记（标记范围）变了：「标记范围」按钮的亮起、进度条上的标记。
  ctx.on('range', () => {
    if (!showing()) return;
    bar.marks();
    bar.states();
  });
  ctx.on('fold', () => showing() && bar.states());
  ctx.on('select', () => showing() && bar.states()); // 换书：书签按钮能不能用（只给当前书添加）随之变化
  ctx.on('lang', () => {
    if (!showing()) return;
    bar.lang();
    refresh();
  });
  refresh();
  ctx.fileBar = { panel };
}
