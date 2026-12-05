// 总控栏上方的文件行：仅在总控栏显示时按当前文件刷新，避免后台无谓更新。
import type { Ctx } from '../types/ctx.ts';
import type { Book } from '../types/model.ts';
import { extend } from '../core/lang.ts';
import { rowOf, buttonsOf, timeFits } from '../core/filebar.ts';
import { make, icon, setIcon, setLabel } from '../ui/dom.ts';
import { trackBar } from '../media/trackbar.ts';
import { mediaPanel } from '../media/mediapanel.ts';

extend({
  fbBar: ['File bar', '文件栏', 'ファイルバー', '파일 바'],
});

export function install(ctx: Ctx): void {
  const row = ctx.controlBar.fileRow;
  if (!row) return;
  const { t } = ctx;
  const M = () => ctx.media as Ctx['media'] | undefined;
  const showing = () => ctx.controlBar.showing();

  function btn(cls: string, name: string, action?: () => void): HTMLButtonElement {
    const b = make('button', 'cb-btn ' + cls);
    b.append(icon(name));
    if (action) b.addEventListener('click', action);
    return b;
  }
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
    target: () => M()?.target() ?? null,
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
  const panel = mediaPanel(ctx, { host: row });
  panel.attach(bar.play, 'play');
  panel.attach(time.box, 'time');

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
  ctx.on('range', () => {
    if (!showing()) return;
    bar.marks();
    bar.states();
  });
  ctx.on('fold', () => showing() && bar.states());
  ctx.on('select', () => showing() && bar.states());
  ctx.on('lang', () => {
    if (!showing()) return;
    bar.lang();
    refresh();
  });
  refresh();
  ctx.fileBar = { panel };
}
