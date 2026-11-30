// 播放器的状态：挂上 / 卸载源、读到元数据、播不了时的占位与重试、播放 / 暂停 / 定位；原生媒体元素的事件在这里处理
// （监听挂在媒体元素自己身上：元素停放或在外部容器里时照样收到），并经 S.notify(播放器, 事件名) 转给 driver.mjs。
// 读文件经 ctx.source(书, 页)（限时 limits.read），不要求这本书是当前打开的书：后台播放的当前曲目可以在别的书里。
// 同一时间只有一个媒体在播放：开始播放时暂停其他全部播放器（含停放中的当前曲目）。
// 当前曲目是视频时，暂停、卸载源之前把当前画面存为该文件的小图（ctx.frames.keep，不读文件；切到别的曲目时由 track.mjs 调用）。
// 所有「设置当前时间」都经 moveTo（含区段吸附与 p.sec / selfSeek 的标记）。壳的 DOM 与状态显示在 shell.mjs；播完之后做什么在 driver.mjs（finished）。
import { withTimeout } from '../core/async.mjs';
import { extend } from '../core/lang.mjs';
import { shownName } from '../core/model.mjs';
import { fileStamp } from '../reader/thumbs.mjs';
import { midName } from '../ui/names.mjs';
import { limits } from '../reader/limits.mjs';
import { sectionStart } from '../core/sections.mjs';
import { POS_EVERY } from './position.mjs';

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

export function install(ctx, S) {
  const { t, make, icon } = ctx,
    { failedPages, fitter } = S;
  // 定位到 t 秒（所有「设置当前时间」都经这里，返回实际落点）。
  // snap（默认）：开着影音折叠模式且该媒体有区段时，落点取到区段书签范围内（sections.mjs secAim）并同步 p.sec，标为自己引起的 seeking（不清 p.sec）；
  //   没挂上源的顺带挂上源。snap 为 false 的由调用方自己算好落点（区段之间的接续、接手时的起点）。
  // own：标为自己引起的 seeking（seeking 事件里不清 p.sec）。
  // 没挂上源（不是 ready）的只记位置，挂上源后按它定位；最后刷新进度。
  function moveTo(p, t, { snap = true, own = false } = {}) {
    if (!Number.isFinite(t)) return t;
    const aim = snap ? S.secAim(p, S.api.time(p), t) : null;
    if (aim) t = aim.t;
    if (p.state === 'ready') {
      if (aim) p.sec = aim.k;
      if (aim || own) p.selfSeek = true;
      p.el.currentTime = t;
    } else {
      S.rest(p.page, t);
      if (snap && p.state === 'idle') load(p);
    }
    S.progress(p, t);
    return t;
  }
  const seek = (p, t) => void moveTo(p, t);
  const selfSeek = (p, t) => void moveTo(p, t, { snap: false, own: true });
  function events(p) {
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
        S.onDuration(p); // 合并进度条按时长重算（merge.mjs）
      }
      if (page.bad) {
        delete page.bad;
        changed = true;
      }
      if (
        p.kind === 'video' &&
        el.videoWidth &&
        el.videoHeight &&
        (page.w !== el.videoWidth || page.h !== el.videoHeight)
      )
        ctx.view.sized(page, el.videoWidth, el.videoHeight);
      else if (changed) ctx.view.hooks.measured();
      const from = S.resume(p.book, page);
      if (from > 0 && (!d || from < d - 0.5)) el.currentTime = from;
      S.sizeTime(p);
      S.render(p);
      S.decorate(p); // 进度条上的书签标记要用到时长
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
      if (S.only) S.sectionTick(p);
      S.notify(p, 'time');
    });
    for (const type of ['durationchange', 'emptied']) el.addEventListener(type, () => S.notify(p, type));
    el.addEventListener('seeking', () => {
      if (p.selfSeek) p.selfSeek = false;
      else p.sec = null;
    }); // 手动定位到区段书签范围外不强行跳回
    el.addEventListener('seeked', () => {
      S.progress(p);
      S.notify(p, 'time');
    });
    if (p.shell) fitter.observe(p.shell);
  }
  // 挂上源：先取文件信息（不读内容）比较大小和修改时间；已知播不了且文件没变的，直接显示占位，不再探测。
  async function load(p) {
    if (p.state !== 'idle') return;
    p.state = 'loading';
    p.fail.hidden = true;
    p.node.classList.remove('mv-failed');
    let file;
    try {
      file = await withTimeout(
        Promise.resolve().then(() => ctx.source(p.book, p.page)),
        limits.read,
      );
    } catch (e) {
      if (p.state !== 'loading') return;
      fail(p, 'read');
      ctx.view.hooks.error?.(e, p.page);
      return;
    }
    if (p.state !== 'loading') return; // 等待期间已离开视窗或被释放
    p.stamp = fileStamp(file);
    if (p.page.bad === p.stamp) {
      fail(p, 'known');
      return;
    }
    p.url = URL.createObjectURL(file);
    p.el.src = p.url;
    p.timer = setTimeout(() => {
      if (p.state === 'loading') fail(p, 'timeout');
    }, META);
  }
  function unload(p) {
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
    if (p.url) {
      URL.revokeObjectURL(p.url);
      p.url = null;
    }
    if (p.state !== 'failed') p.state = 'idle';
    p.wantPlay = false;
    S.render(p);
  }
  function dispose(p) {
    unload(p);
    if (p.shell) {
      fitter.unobserve(p.shell);
      if (p.pop.matches(':popover-open')) p.pop.hidePopover();
    }
    if (S.full === p) S.leaveFull();
    if (S.players.get(p.node) === p) S.players.delete(p.node);
    S.unpark(p); // 停放处、外部容器里的媒体元素一并移除（stage.mjs）
    S.release(p); // 当前曲目被释放即取消（track.mjs）
  }
  // why：decode 浏览器播不了（记下文件的大小和修改时间，不再探测）；known 已记录过；read / timeout 暂时读不到（不记录，可重试）。
  function fail(p, why) {
    unload(p);
    p.state = 'failed';
    p.wantPlay = false;
    failedPages.add(p.page);
    if (why === 'decode' && p.stamp && p.page.bad !== p.stamp) {
      p.page.bad = p.stamp;
      ctx.view.hooks.measured();
    }
    const bad = why === 'decode' || why === 'known',
      retry = S.button(
        'refresh',
        t('mvRetry'),
        () => {
          if (p.page.bad) {
            delete p.page.bad;
            ctx.view.hooks.measured();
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
    p.fail.replaceChildren(
      icon(p.kind === 'video' ? 'film' : 'music'),
      make('strong', '', t(bad ? 'mvUnplayable' : 'mvUnreadable')),
      name,
      retry,
    );
    p.fail.hidden = false;
    p.node.classList.add('mv-failed');
    S.render(p);
    S.changed(); // 运行状态（driver.mjs）：等着播放的媒体打不开
    if (p.hop) {
      p.hop = false;
      S.finished(p);
    } // 自动切到的媒体播不了：跳过它，接着找下一个
    if (S.track === p && p.by !== 'scroll') S.release(p); // 后台播放的文件打不开：取消当前曲目（自动滚动的由它自己跳过）
  }
  // 开始播放：源还没挂上时先挂上，读到元数据后再播。浏览器拦截自动出声时不提示（等用户自己点）。
  // 开着影音折叠模式（S.only）且这个媒体有区段时：新成为当前曲目的（sections.mjs secFresh）从第一个区段的起点开始、不读播放位置记忆；
  // 其余（暂停后继续同一个当前曲目等）在区段书签范围内就从原处接着，否则从当前时间之后的第一个区段起点开始（core/sections.mjs sectionStart）。
  // 同一时间只播一个：别的媒体等着挂上源再播的请求（wantPlay）一并取消，快速连续切换时先请求的那个不会在源挂上后又抢回来。
  function start(p) {
    p.userPaused = false;
    p.done = false;
    for (const q of S.all()) if (q !== p) q.wantPlay = false;
    if (p.state === 'ready') {
      const rs = S.only ? S.rangesOf(p) : [];
      const first = S.secFresh(p);
      if (rs.length) {
        const now = p.el.currentTime,
          s = first ? rs[0].a : sectionStart(rs, now);
        if (Math.abs(s - now) > 0.01) selfSeek(p, s);
      }
    }
    if (p.state === 'ready') {
      // 同一时间只播一个：调用时就暂停其他媒体。只靠 play 事件的话，连续快速开始两个时先到的事件会把后开始的那个暂停。
      for (const q of S.all()) if (q !== p && q.state === 'ready' && !q.el.paused) q.el.pause();
      p.el.play().catch((e) => {
        if (e.name !== 'AbortError' && e.name !== 'NotAllowedError') console.warn(e);
      });
    } else if (p.state !== 'failed') {
      p.wantPlay = true;
      if (p.state === 'idle') load(p);
    }
  }
  Object.assign(S, { moveTo, seek, events, load, unload, dispose, start, selfSeek });
}
