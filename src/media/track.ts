// 当前曲目（S.track）、当前文件（target）与书签目标（here）状态管理。
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaSelectEvent, MediaState, ReadFocus } from './types.ts';
import { selectAfter, fileTarget, markTarget } from '../core/selection.ts';
import { pageList } from '../core/model.ts';

export function install(ctx: Ctx, S: MediaState): void {
  const { main } = ctx;
  const viewOf = (): Ctx['view'] => ctx.view;
  function setTrack(p: MediaPlayer | null | undefined, stay = false, page = false): void {
    const old = S.track;
    const next = p ?? null;
    if (next === old) return;
    old?.node.classList.remove('selected');
    S.track = next;
    next?.node.classList.add('selected');
    const wasOut = S.stage.where() === 'out';
    if (!stay) S.chooseStage(next, page);
    S.follow(old, next);
    if (old) {
      S.seat(old);
      if (!S.hosted(old)) S.dispose(old);
      else if (!old.visible && (old.state === 'loading' || old.state === 'ready')) S.unload(old);
    }
    if (next) S.seat(next);
    S.markNow(); // 立即同步派发，使总控栏、文件栏与 .selected 保持同帧
    ctx.emit('media', 'track');
    if (wasOut || S.stage.where() === 'out') S.stageChanged();
  }
  const select = (
    p: MediaPlayer | null,
    type = 'press',
    { stay = false, page = false }: { stay?: boolean; page?: boolean } = {},
  ): void => setTrack(selectAfter(S.track, { type, player: p }), stay, page);
  const release = (p: MediaPlayer): void => setTrack(selectAfter(S.track, { type: 'gone', player: p }), true);
  const after = (e: MediaSelectEvent): void =>
    setTrack(selectAfter(S.track, { auto: S.track?.by === 'auto' || S.track?.by === 'walk', ...e }), true);
  // 正文超长窗口化时，DOM 偏移需加上窗口起点 base 才是书坐标。
  const middle = (p: MediaPlayer): number => viewOf().base + p.node.offsetTop + p.node.offsetHeight / 2;
  const inView = (p: MediaPlayer): boolean => {
    if (!S.hosted(p) || p.book !== ctx.current) return false;
    const y = middle(p),
      top = viewOf().top;
    return y >= top && y <= top + main.clientHeight;
  };
  function target(): ReadFocus | null {
    const tr = S.track,
      own: ReadFocus | null = tr
        ? { book: tr.book, page: tr.page, i: pageList(tr.book).indexOf(tr.page), kind: tr.kind, player: tr }
        : null;
    return fileTarget(own, own || !ctx.current ? null : S.focusFile());
  }
  const usable = (p: MediaPlayer | null | undefined): MediaPlayer | null => (p && p.state !== 'failed' ? p : null);
  const current = (): MediaPlayer | null => usable(target()?.player);
  function here(): MediaPlayer | null {
    const tr = S.track,
      own = !!tr && tr.book === ctx.current && inView(tr);
    return usable(markTarget(tr, { inBook: own, inView: own }, own || !ctx.current ? null : S.focusFile()?.player));
  }
  const pick = (): MediaPlayer | null => {
    const f = ctx.current ? S.focusFile() : null;
    return f?.player && f.player.state !== 'failed' && S.playable(f.page) ? f.player : null;
  };
  Object.assign(S, {
    select,
    release,
    after,
    stop: () => setTrack(null, true), // 结束后台播放但保留外部容器登记与显示位置
    inView,
    target,
    current,
    here,
    pick,
  });
}
