// 播放器的状态：挂上 / 卸载源、读到元数据、播不了时的占位与重试、播放 / 暂停 / 定位；原生媒体元素的事件在这里处理
// （监听挂在媒体元素自己身上：元素停放或在外部容器里时照样收到），并经 S.notify(播放器, 事件名) 转给 driver.ts。
// 读文件经 ctx.resolver.openMedia(书, 页)（限时 limits.read；只取资源与元数据，对象 URL 在确认没有已知播放失败记号后才由 url() 创建，卸载时 release()），不要求这本书是当前打开的书：后台播放的当前曲目可以在别的书里。
// 同一时间只有一个媒体在播放：开始播放时暂停其他全部播放器（含停放中的当前曲目）。
// 当前曲目是视频时，暂停、卸载源之前把当前画面存为该文件的小图（ctx.frames.keep，不读文件；切到别的曲目时由 track.ts 调用）。
// 视频读到元数据时交给 audiofix.ts 异步判定要不要老音轨兜底（S.fix.meta），卸载时 S.fix.release。
// 所有「设置当前时间」都经 moveTo（含时间范围的吸附，sections.ts）。壳的 DOM 与状态显示在 shell.ts；播完之后做什么在 driver.ts（finished）。
import type { Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState } from './types.ts';
import type { MediaResource } from '../types/provider.ts';
import { withTimeout } from '../core/async.ts';
import { extend } from '../core/lang.ts';
import { shownName } from '../core/model.ts';
import { EDGE_PAD } from '../core/timeline.ts';
import { midName } from '../ui/names.ts';
import { limits } from '../reader/limits.ts';
import { POS_EVERY } from './position.ts';

extend({
  mvUnplayable: [
    "The browser can't play this file",
    '浏览器无法播放此文件',
    'ブラウザーはこのファイルを再生できません',
    '브라우저에서 이 파일을 재생할 수 없습니다',
  ],
  mvUnreadable: [
    "Can't read this file right now",
    '暂时无法读取此文件',
    'このファイルを読み込めません',
    '지금은 이 파일을 읽을 수 없습니다',
  ],
  mvRetry: ['Retry', '重试', '再試行', '다시 시도'],
});
// 读取元数据的上限 META 毫秒（超时按失败处理，不记录）。
const META = 20000;

export function install(ctx: Ctx, S: MediaState): void {
  const { t, make, icon } = ctx,
    { failedPages, fitter } = S;
  const viewOf = (): Ctx['view'] => ctx.view;
  // 定位到 t 秒（所有「设置当前时间」都经这里，返回实际落点）。
  // snap（默认）：该媒体带时间范围时，落点取到范围内（sections.ts clipAim）；没挂上源的顺带挂上源。
  //   snap 为 false 的由调用方自己算好落点（接手时的起点、回到范围起点）。
  // 没挂上源（不是 ready）的只记位置，挂上源后按它定位；最后刷新进度。
  function moveTo(p: MediaPlayer, t: Seconds, { snap = true }: { snap?: boolean } = {}): Seconds {
    if (!Number.isFinite(t)) return t;
    const aim = snap ? S.clipAim(p, S.api.time(p), t) : null;
    if (aim != null) t = aim;
    if (p.state === 'ready') {
      p.el.currentTime = t;
    } else {
      S.rest(p.page, t);
      if (snap && p.state === 'idle') load(p);
    }
    S.progress(p, t);
    return t;
  }
  const seek = (p: MediaPlayer, t: Seconds): void => void moveTo(p, t);
  const selfSeek = (p: MediaPlayer, t: Seconds): void => void moveTo(p, t, { snap: false });
  function events(p: MediaPlayer): void {
    const { el, page } = p;
    el.addEventListener('loadedmetadata', () => {
      clearTimeout(p.timer);
      if (p.state !== 'loading') return;
      p.state = 'ready';
      let changed = false;
      const d = Number.isFinite(el.duration) ? Math.round(el.duration * 1000) / 1000 : null;
      if (d != null && page.d !== d) {
        page.d = d;
        changed = true;
        S.onDuration(p); // 合并进度条按时长重算（merge.ts）
      }
      if (page.bad) {
        delete page.bad;
        changed = true;
      }
      if (
        p.kind === 'video' &&
        el instanceof HTMLVideoElement &&
        el.videoWidth &&
        el.videoHeight &&
        (page.w !== el.videoWidth || page.h !== el.videoHeight)
      )
        viewOf().sized(page, el.videoWidth, el.videoHeight);
      else if (changed) ctx.view.hooks.measured?.();
      const from = S.resume(p.book, page);
      // 停在末尾上的从头开始；离末尾比定位时的末端留白（EDGE_PAD）近的才算。
      if (from > 0 && (!d || from < d - EDGE_PAD / 2)) el.currentTime = from;
      S.sizeTime(p);
      S.render(p);
      S.decorate(p); // 进度条上的书签标记要用到时长
      S.fix.meta(p); // 老音轨兜底（audiofix.ts）：异步判定，不影响起播
      S.notify(p, 'meta');
      if (p.wantPlay) {
        p.wantPlay = false;
        start(p);
      }
    });
    el.addEventListener('error', () => {
      if (p.state !== 'loading' && p.state !== 'ready') return;
      const c = el.error?.code;
      if (c === 1) return;
      fail(p, c === 3 || c === 4 ? 'decode' : 'read');
    });
    el.addEventListener('play', () => {
      if (el.paused) return; // 事件送到前已被后开始的媒体暂停（start 里同步暂停其他媒体），不要反过来暂停它
      for (const q of S.all()) if (q !== p && !q.el.paused) q.el.pause();
      p.done = false;
      p.userPaused = false;
      p.hop = false;
      p.by ??= 'user'; // 不经本应用开始的（如系统媒体键）按后台播放对待
      S.render(p);
      clearInterval(p.posEvery);
      p.posEvery = setInterval(() => {
        if (p.state === 'ready' && !el.paused) S.remember(p, el.currentTime);
      }, POS_EVERY);
      S.notify(p, 'play');
    });
    el.addEventListener('pause', () => {
      clearInterval(p.posEvery);
      if (p === S.track) ctx.frames.keep(p);
      if (p.state === 'ready' && !p.done) {
        S.rest(page, el.currentTime);
        S.remember(p, el.currentTime);
      }
      S.render(p);
      S.notify(p, 'pause');
    });
    el.addEventListener('ended', () => {
      clearInterval(p.posEvery);
      p.done = true;
      S.forget(page);
      S.remember(p, 0);
      S.render(p);
      S.notify(p, 'ended');
      S.finished(p);
    });
    el.addEventListener('timeupdate', () => {
      S.progress(p);
      S.clipTick(p);
      S.notify(p, 'time');
    });
    for (const type of ['durationchange', 'emptied'] as const) el.addEventListener(type, () => S.notify(p, type));
    el.addEventListener('seeked', () => {
      S.progress(p);
      S.notify(p, 'time');
    });
    if (p.shell) fitter.observe(p.shell);
  }
  // 挂上源：先取文件信息（不读内容）比较大小和修改时间；已知播不了且文件没变的，直接显示占位，不再探测。
  async function load(p: MediaPlayer): Promise<void> {
    if (p.state !== 'idle') return;
    p.state = 'loading';
    p.fail!.hidden = true;
    p.node.classList.remove('mv-failed');
    let res: MediaResource;
    try {
      res = await withTimeout(
        Promise.resolve().then(() => ctx.resolver.openMedia(p.book, p.page)),
        limits.read,
      );
    } catch (e) {
      if (p.state !== 'loading') return;
      fail(p, 'read');
      ctx.view.hooks.error?.(e, p.page);
      return;
    }
    if (p.state !== 'loading') return; // 等待期间已离开视窗或被释放
    p.stamp = res.stamp;
    if (p.page.bad === p.stamp) {
      fail(p, 'known');
      return;
    }
    p.res = res;
    p.url = res.url();
    p.el.src = p.url;
    p.timer = setTimeout(() => {
      if (p.state === 'loading') fail(p, 'timeout');
    }, META);
  }
  function unload(p: MediaPlayer): void {
    S.fix.release(p); // 兜底的引擎与进行中的探测随源一起作废
    clearTimeout(p.timer);
    if (p.state === 'idle') return;
    clearInterval(p.posEvery);
    if (p === S.track) ctx.frames.keep(p); // 卸载前截下当前画面（之后元素就没有画面了）
    if (p.state === 'ready') {
      if (!p.el.paused) p.el.pause();
      if (!p.done) {
        S.rest(p.page, p.el.currentTime);
        S.remember(p, p.el.currentTime);
      }
    }
    p.el.removeAttribute('src');
    p.el.load();
    if (p.res) {
      p.res.release();
      p.res = null;
    }
    p.url = null;
    if (p.state !== 'failed') p.state = 'idle';
    p.wantPlay = false;
    S.render(p);
  }
  function dispose(p: MediaPlayer): void {
    unload(p);
    if (p.shell) {
      fitter.unobserve(p.shell);
      if (p.pop?.matches(':popover-open')) p.pop.hidePopover();
    }
    if (S.full === p) S.leaveFull();
    if (S.players.get(p.node) === p) S.players.delete(p.node);
    S.unpark(p); // 停放处、外部容器里的媒体元素一并移除（stage.ts）
    S.release(p); // 当前曲目被释放即取消（track.ts）
  }
  // why：decode 浏览器播不了（记下文件的大小和修改时间，不再探测）；known 已记录过；read / timeout 暂时读不到（不记录，可重试）。
  function fail(p: MediaPlayer, why: 'decode' | 'known' | 'read' | 'timeout'): void {
    unload(p);
    p.state = 'failed';
    p.wantPlay = false;
    failedPages.add(p.page);
    if (why === 'decode' && p.stamp && p.page.bad !== p.stamp) {
      p.page.bad = p.stamp;
      ctx.view.hooks.measured?.();
    }
    const bad = why === 'decode' || why === 'known',
      retry = S.button(
        'refresh',
        t('mvRetry'),
        () => {
          if (p.page.bad) {
            delete p.page.bad;
            ctx.view.hooks.measured?.();
          }
          p.state = 'idle';
          load(p);
        },
        'mv-retry',
      );
    const name = midName(shownName(p.page));
    name.title = shownName(p.page);
    retry.append(make('span', '', t('mvRetry')));
    retry.classList.remove('icon-btn');
    p.fail!.replaceChildren(
      icon(p.kind === 'video' ? 'film' : 'music'),
      make('strong', '', t(bad ? 'mvUnplayable' : 'mvUnreadable')),
      name,
      retry,
    );
    p.fail!.hidden = false;
    p.node.classList.add('mv-failed');
    S.render(p);
    S.changed(); // 运行状态（driver.ts）：等着播放的媒体打不开
    if (p.hop) {
      p.hop = false;
      S.finished(p);
    } // 自动切到的媒体播不了：跳过它，接着找下一个
    if (S.track === p && p.by !== 'scroll') S.release(p); // 后台播放的文件打不开：取消当前曲目（自动滚动的由它自己跳过）
  }
  // 开始播放：源还没挂上时先挂上，读到元数据后再播。浏览器拦截自动出声时不提示（等用户自己点）。
  // 带时间范围的媒体：当前时间在范围内就从原处接着，否则从范围的起点开始（sections.ts clipStart）。
  // 同一时间只播一个：别的媒体等着挂上源再播的请求（wantPlay）一并取消，快速连续切换时先请求的那个不会在源挂上后又抢回来。
  function start(p: MediaPlayer): void {
    p.userPaused = false;
    p.done = false;
    for (const q of S.all()) if (q !== p) q.wantPlay = false;
    if (p.state === 'ready') {
      const now = p.el.currentTime,
        s = S.clipStart(p, now);
      if (Math.abs(s - now) > 0.01) selfSeek(p, s);
    }
    if (p.state === 'ready') {
      // 同一时间只播一个：调用时就暂停其他媒体。只靠 play 事件的话，连续快速开始两个时先到的事件会把后开始的那个暂停。
      for (const q of S.all()) if (q !== p && q.state === 'ready' && !q.el.paused) q.el.pause();
      p.el.play().catch((e: unknown) => {
        const name = (e as { name?: string } | null)?.name;
        if (name !== 'AbortError' && name !== 'NotAllowedError') console.warn(e);
      });
    } else if (p.state !== 'failed') {
      p.wantPlay = true;
      if (p.state === 'idle') load(p);
    }
  }
  Object.assign(S, { moveTo, seek, events, load, unload, dispose, start, selfSeek });
}
