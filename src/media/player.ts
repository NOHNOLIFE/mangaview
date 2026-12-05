// 媒体元素加载、播放生命周期与异常恢复（含压缩包流式解压进度监测）。
import type { Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState } from './types.ts';
import type { MediaResource, PackMediaInfo } from '../types/provider.ts';
import { withTimeout } from '../core/async.ts';
import { extend } from '../core/lang.ts';
import { shownName } from '../core/model.ts';
import { EDGE_PAD } from '../core/timeline.ts';
import { midName } from '../ui/names.ts';
import { setSpinSub, setSpinText, spinner } from '../ui/spinner.ts';
import { limits } from '../reader/limits.ts';
import { POS_EVERY } from './position.ts';

const WATCH = 250,
  REVIVE = 3;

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
  mvLoading: ['Loading', '正在加载', '読み込み中', '불러오는 중'],
  mvUnpacking: ['Unpacking {n}%', '正在解压 {n}%', '展開中 {n}%', '압축 해제 중 {n}%'],
  mvPackFail: [
    "Can't play this file from the archive",
    '无法播放压缩包里的这个文件',
    '圧縮ファイル内のこのファイルを再生できません',
    '압축 파일 안의 이 파일을 재생할 수 없습니다',
  ],
  mvPackUnpack: [
    'Better unpack the archive before adding it: this file is stored compressed in it and can only be unpacked while playing, and unpacking stalled or failed.',
    '建议先解压再添加：它在压缩包里是压缩存储的，只能边解压边播放，这次解压停住了或出错了。',
    '展開してから追加することをおすすめします。圧縮ファイル内で圧縮して保存されているため再生しながら展開するしかなく、今回は展開が止まったか失敗しました。',
    '압축을 푼 뒤 추가하는 것을 권장합니다. 압축 파일 안에 압축되어 저장되어 있어 재생하면서 풀 수밖에 없는데, 이번에는 압축 해제가 멈췄거나 실패했습니다.',
  ],
  mvPackMethod: [
    "Can't play it: unpack the archive before adding it",
    '无法播放，请先解压再添加',
    '再生できません。展開してから追加してください',
    '재생할 수 없습니다. 압축을 푼 뒤 추가하세요',
  ],
  mvPackMethodWhy: [
    'It is compressed in the archive with a method that is not supported.',
    '它在压缩包里用了不支持的压缩方式。',
    '圧縮ファイル内で対応していない圧縮方式が使われています。',
    '압축 파일 안에서 지원하지 않는 압축 방식을 사용합니다.',
  ],
  mvPackNoCache: [
    'The unpacking cache is not available right now, so unpacked parts are not kept and seeking back unpacks from the start again: check the storage location.',
    '解压缓存现在不可用，解出的内容存不下来，往回拖要从头重新解压：请检查存储位置。',
    '展開キャッシュが現在使えないため、展開した内容を保存できず、戻ると先頭から展開し直します。保存場所を確認してください。',
    '지금은 압축 해제 캐시를 쓸 수 없어 풀린 내용을 저장하지 못하고, 뒤로 이동하면 처음부터 다시 풉니다. 저장 위치를 확인하세요.',
  ],
  mvPackStorage: ['Storage & backup', '存储与备份', '保存とバックアップ', '저장 및 백업'],
});
// 超时不记入 page.bad；压缩包流式条目按进展超时（stall）判定。
export const MEDIA_WAIT = { meta: 20000, stall: 30000 };

export function install(ctx: Ctx, S: MediaState): void {
  const { t, make, icon } = ctx,
    { failedPages, fitter } = S;
  const viewOf = (): Ctx['view'] => ctx.view;
  const spins = new WeakMap<MediaPlayer, HTMLElement>(),
    heard = new WeakMap<MediaPlayer, number>(),
    moved = new WeakMap<MediaPlayer, { n: number; at: number }>(),
    buffering = new WeakSet<MediaPlayer>(),
    revived = new WeakMap<MediaPlayer, number>();
  function spinOn(p: MediaPlayer): void {
    if (spins.has(p)) return;
    const s = spinner({ text: t('mvLoading') });
    s.classList.add('mv-load');
    p.node.append(s);
    p.node.classList.add('mv-loading');
    spins.set(p, s);
  }
  function spinOff(p: MediaPlayer): void {
    spins.get(p)?.remove();
    spins.delete(p);
    p.node.classList.remove('mv-loading');
  }
  function stirred(p: MediaPlayer, pack: PackMediaInfo): number {
    const n = pack.unpacked(),
      m = moved.get(p),
      now = performance.now();
    if (!m || m.n !== n) moved.set(p, { n, at: now });
    return Math.max(moved.get(p)!.at, heard.get(p) ?? 0);
  }
  function watch(p: MediaPlayer, pack: PackMediaInfo): void {
    const res = p.res;
    moved.set(p, { n: pack.unpacked(), at: performance.now() });
    const tick = (): void => {
      if (p.res !== res || (p.state !== 'loading' && p.state !== 'ready')) return;
      const at = stirred(p, pack),
        waiting = p.state === 'loading' || buffering.has(p);
      if (waiting) {
        if (pack.broken()) return fail(p, 'read');
        if (performance.now() - at >= MEDIA_WAIT.stall) return fail(p, 'timeout');
        const s = spins.get(p),
          n = pack.unpacked();
        if (s && n > 0 && pack.size > 0) {
          setSpinText(s, ctx.fmt('mvUnpacking', { n: Math.min(99, Math.floor((n / pack.size) * 100)) }));
          setSpinSub(s, shownName(p.page)); // 解压时写文件名，便于识别慢文件
        }
      }
      p.timer = setTimeout(tick, WATCH);
    };
    tick();
  }
  function stall(p: MediaPlayer): void {
    const pack = p.res?.pack;
    if (!pack || p.state !== 'ready' || buffering.has(p)) return;
    buffering.add(p);
    moved.set(p, { n: pack.unpacked(), at: performance.now() });
    heard.set(p, performance.now());
    spinOn(p);
  }
  function unstall(p: MediaPlayer): void {
    if (!buffering.delete(p)) return;
    if (p.state === 'ready') spinOff(p);
  }
  // 压缩包读取中断而解压前沿仍在推进时尝试重挂 URL 续接。
  function revive(p: MediaPlayer, pack: PackMediaInfo): boolean {
    const n = revived.get(p) ?? 0;
    if (!p.url || pack.broken() || n >= REVIVE || performance.now() - stirred(p, pack) >= MEDIA_WAIT.stall)
      return false;
    revived.set(p, n + 1);
    if (p.state === 'ready') {
      S.rest(p.page, p.el.currentTime);
      p.wantPlay ||= !p.el.paused;
    }
    buffering.delete(p);
    p.state = 'loading';
    spinOn(p);
    p.el.src = p.url;
    return true;
  }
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
    el.addEventListener('progress', () => heard.set(p, performance.now()));
    for (const type of ['waiting', 'seeking'] as const) el.addEventListener(type, () => stall(p));
    for (const type of ['canplay', 'playing', 'seeked'] as const) el.addEventListener(type, () => unstall(p));
    el.addEventListener('loadedmetadata', () => {
      clearTimeout(p.timer);
      spinOff(p);
      if (p.state !== 'loading') return;
      p.state = 'ready';
      if (p.res?.pack) watch(p, p.res.pack);
      let changed = false;
      const d = Number.isFinite(el.duration) ? Math.round(el.duration * 1000) / 1000 : null;
      if (d != null && page.d !== d) {
        page.d = d;
        changed = true;
        S.onDuration(p);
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
      // 停在接近末尾（EDGE_PAD / 2 内）的记忆视作已播完，从头开始。
      if (from > 0 && (!d || from < d - EDGE_PAD / 2)) el.currentTime = from;
      S.sizeTime(p);
      S.render(p);
      S.decorate(p);
      S.fix.meta(p);
      S.notify(p, 'meta');
      if (p.wantPlay) {
        p.wantPlay = false;
        start(p);
      }
    });
    el.addEventListener('error', () => {
      if (p.state !== 'loading' && p.state !== 'ready') return;
      const c = el.error?.code,
        pack = p.res?.pack;
      if (c === 1) return;
      if (pack && c === 2 && revive(p, pack)) return; // 压缩包流式读取中断但前沿仍在推进时尝试续接
      fail(p, c === 3 || c === 4 ? 'decode' : 'read');
    });
    el.addEventListener('play', () => {
      if (el.paused) return; // start() 同步暂停其他媒体前已派发的 play 若延后到达，此时 el.paused 为真，忽略以防反向暂停新媒体
      for (const q of S.all()) if (q !== p && !q.el.paused) q.el.pause();
      p.done = false;
      p.userPaused = false;
      p.hop = false;
      p.by ??= 'user'; // 非应用内触发（如系统媒体键）视作后台播放
      S.render(p);
      clearInterval(p.posEvery);
      p.posEvery = setInterval(() => {
        if (p.state === 'ready' && !el.paused) S.remember(p, el.currentTime);
      }, POS_EVERY);
      S.notify(p, 'play');
    });
    el.addEventListener('pause', () => {
      clearInterval(p.posEvery);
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
  async function load(p: MediaPlayer): Promise<void> {
    if (p.state !== 'idle') return;
    p.state = 'loading';
    p.fail!.hidden = true;
    p.node.classList.remove('mv-failed');
    spinOn(p);
    let res: MediaResource;
    try {
      res = await withTimeout(
        Promise.resolve().then(() => ctx.resolver.openMedia(p.book, p.page, { play: true })),
        limits.read,
      );
    } catch (e) {
      if (p.state !== 'loading') return;
      const pack = (e as { pack?: PackMediaInfo } | null)?.pack;
      fail(p, 'read', pack);
      if (!pack) ctx.view.hooks.error?.(e, p.page); // 压缩包条目读取失败不触发目录缺权限的 #access 提示
      return;
    }
    if (p.state !== 'loading') return;
    p.stamp = res.stamp;
    if (p.page.bad === p.stamp) {
      fail(p, 'known');
      return;
    }
    p.res = res;
    revived.delete(p);
    buffering.delete(p);
    p.url = res.url();
    p.el.src = p.url;
    if (res.pack) watch(p, res.pack);
    else
      p.timer = setTimeout(() => {
        if (p.state === 'loading') fail(p, 'timeout');
      }, MEDIA_WAIT.meta);
  }
  function unload(p: MediaPlayer): void {
    S.fix.release(p);
    clearTimeout(p.timer);
    buffering.delete(p);
    spinOff(p);
    if (p.state === 'idle') return;
    clearInterval(p.posEvery);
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
    S.unpark(p);
    S.release(p);
  }
  // 压缩包条目分不清流式读取与解码失败，统一不记入 page.bad。
  function fail(
    p: MediaPlayer,
    why: 'decode' | 'known' | 'read' | 'timeout',
    pack: PackMediaInfo | undefined = p.res?.pack,
  ): void {
    unload(p);
    p.state = 'failed';
    p.wantPlay = false;
    failedPages.add(p.page);
    if (why === 'known') pack = undefined;
    if (why === 'decode' && !pack && p.stamp && p.page.bad !== p.stamp) {
      p.page.bad = p.stamp;
      ctx.view.hooks.measured?.();
    }
    const bad = !pack && (why === 'decode' || why === 'known'),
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
    const hints: HTMLElement[] = [],
      acts = make('div', 'mv-fail-acts');
    acts.append(retry);
    if (pack) {
      hints.push(make('small', 'mv-fail-hint', t(pack.unsupported ? 'mvPackMethodWhy' : 'mvPackUnpack')));
      if (!pack.cache && !pack.unsupported) {
        hints.push(make('small', 'mv-fail-hint', t('mvPackNoCache')));
        const open = S.button('folder', t('mvPackStorage'), () => ctx.actions.storage?.(), 'mv-storage');
        open.append(make('span', '', t('mvPackStorage')));
        open.classList.remove('icon-btn');
        acts.append(open);
      }
    }
    p.fail!.replaceChildren(
      icon(p.kind === 'video' ? 'film' : 'music'),
      make(
        'strong',
        '',
        t(pack ? (pack.unsupported ? 'mvPackMethod' : 'mvPackFail') : bad ? 'mvUnplayable' : 'mvUnreadable'),
      ),
      name,
      ...hints,
      acts,
    );
    p.fail!.hidden = false;
    p.node.classList.add('mv-failed');
    S.render(p);
    S.changed();
    if (p.hop) {
      p.hop = false;
      S.finished(p);
    }
    if (S.track === p && p.by !== 'scroll') S.release(p);
  }
  // 同步取消其他待播 wantPlay，避免快速连续切换时先请求者在挂源后反抢。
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
      // 调用时立即暂停其他媒体：仅靠 play 事件的话，快速连续开始两个时先到事件会反暂停后者。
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
