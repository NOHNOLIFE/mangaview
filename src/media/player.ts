// 播放器的状态：挂上 / 卸载源、读到元数据、播不了时的占位与重试、播放 / 暂停 / 定位；原生媒体元素的事件在这里处理
// （监听挂在媒体元素自己身上：元素停放或在外部容器里时照样收到），并经 S.notify(播放器, 事件名) 转给 driver.ts。
// 读文件经 ctx.resolver.openMedia(书, 页, {play: true})（限时 limits.read；只取资源与元数据，对象 URL 在确认没有已知播放失败记号后才由 url() 创建，卸载时 release()），不要求这本书是当前打开的书：后台播放的当前曲目可以在别的书里。
// 挂源到读到元数据之间在画面上显示加载动画（ui/spinner.ts，{HiBako_H}/pwa/docs/guide/ui/interaction.md「加载要看得见」）。读元数据的时限见 MEDIA_WAIT：
// 普通文件固定等 meta；压缩包里要解压的（res.pack，经流式地址）按进展等，动画上写「正在解压 N%」（已解压的字节数 / 条目大小），stall 内没有进展才失败；
// 它们失败时不记录播放失败记号，失败画面写原因与办法（先解压再添加；调高解压缓存上限能缓存时建议调到多少 + 「存储与备份」按钮，ctx.actions.storage）。
// 同一时间只有一个媒体在播放：开始播放时暂停其他全部播放器（含停放中的当前曲目）。
// 当前曲目是视频时，暂停、卸载源之前把当前画面存为该文件的小图（ctx.frames.keep，不读文件；切到别的曲目时由 track.ts 调用）。
// 视频读到元数据时交给 audiofix.ts 异步判定要不要老音轨兜底（S.fix.meta），卸载时 S.fix.release。
// 所有「设置当前时间」都经 moveTo（含时间范围的吸附，sections.ts）。壳的 DOM 与状态显示在 shell.ts；播完之后做什么在 driver.ts（finished）。
import type { Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState } from './types.ts';
import type { MediaResource, PackMediaInfo } from '../types/provider.ts';
import { withTimeout } from '../core/async.ts';
import { extend } from '../core/lang.ts';
import { shownName } from '../core/model.ts';
import { limitFor } from '../core/packlru.ts';
import { EDGE_PAD } from '../core/timeline.ts';
import { midName } from '../ui/names.ts';
import { setSpinText, spinner } from '../ui/spinner.ts';
import { limits } from '../reader/limits.ts';
import { POS_EVERY } from './position.ts';

const WATCH = 250; // 看解压进展的间隔（毫秒）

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
    'It is stored compressed in the archive, so it has to be unpacked from the start while playing, which is slow for large files and may not work at all. Unpack the archive before adding it.',
    '它在压缩包里是压缩存储的，只能从头边解压边播放，大文件很慢甚至打不开。建议先解压再添加。',
    '圧縮ファイル内で圧縮して保存されているため、再生しながら先頭から展開する必要があり、大きなファイルでは遅く、再生できないこともあります。展開してから追加することをおすすめします。',
    '압축 파일 안에 압축되어 저장되어 있어 처음부터 풀면서 재생해야 하므로 큰 파일은 느리고 재생되지 않을 수도 있습니다. 압축을 푼 뒤 추가하는 것을 권장합니다.',
  ],
  mvPackRaise: [
    'Or raise the unpacking cache limit to {size}: once viewed, it plays from the cache.',
    '或者把解压缓存上限调到 {size}：看过一次后从缓存播放。',
    'または展開キャッシュの上限を {size} に上げてください。一度見ればキャッシュから再生します。',
    '또는 압축 해제 캐시 한도를 {size}(으)로 높이세요. 한 번 보면 캐시에서 재생합니다.',
  ],
  mvPackCaching: [
    'Once it has been unpacked into the cache in the background, Retry plays it from there.',
    '它会在后台存进解压缓存，存好后点「重试」就从缓存播放。',
    'バックグラウンドで展開キャッシュに保存されたら、「再試行」でキャッシュから再生します。',
    '백그라운드에서 압축 해제 캐시에 저장되면 「다시 시도」로 캐시에서 재생합니다.',
  ],
  mvPackNoCache: [
    'The unpacking cache is not available right now: check the storage location.',
    '解压缓存现在不可用，请检查存储位置。',
    '展開キャッシュは現在使えません。保存場所を確認してください。',
    '지금은 압축 해제 캐시를 쓸 수 없습니다. 저장 위치를 확인하세요.',
  ],
  mvPackStorage: ['Storage & backup', '存储与备份', '保存とバックアップ', '저장 및 백업'],
});
/**
 * 挂源到读到元数据的时限（毫秒，测试会改小）：meta 普通文件（文件夹里的、压缩包里 direct 的）固定等这么久；
 * stall 压缩包里要解压的（经流式地址，res.pack）按进展等——已解压的字节数或元素收到的数据这么久没有增长才失败。超时都按暂时读不到处理，不记录。
 */
export const MEDIA_WAIT = { meta: 20000, stall: 30000 };

export function install(ctx: Ctx, S: MediaState): void {
  const { t, make, icon } = ctx,
    { failedPages, fitter } = S;
  const viewOf = (): Ctx['view'] => ctx.view;
  // 挂源到读到元数据之间：画面上的加载动画（ui/spinner.ts，延迟 0.3 秒出现）；压缩包里要解压的写解压进度。
  // heard：元素最近一次收到数据（progress 事件）的时间，按进展判断失败时也算进展。
  const spins = new WeakMap<MediaPlayer, HTMLElement>(),
    heard = new WeakMap<MediaPlayer, number>();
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
  // 压缩包里要解压的：每 WATCH 毫秒看一次进展，写进度；MEDIA_WAIT.stall 内没有进展才按超时失败。
  function watch(p: MediaPlayer, pack: PackMediaInfo): void {
    let last = -1,
      at = performance.now();
    const tick = (): void => {
      if (p.state !== 'loading') return;
      const n = pack.unpacked(),
        now = performance.now();
      if (n !== last) {
        last = n;
        at = now;
      }
      at = Math.max(at, heard.get(p) ?? 0);
      if (now - at >= MEDIA_WAIT.stall) return fail(p, 'timeout');
      const s = spins.get(p);
      if (s && n > 0 && pack.size > 0)
        setSpinText(s, ctx.fmt('mvUnpacking', { n: Math.min(99, Math.floor((n / pack.size) * 100)) }));
      p.timer = setTimeout(tick, WATCH);
    };
    tick();
  }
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
    el.addEventListener('progress', () => heard.set(p, performance.now()));
    el.addEventListener('loadedmetadata', () => {
      clearTimeout(p.timer);
      spinOff(p);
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
    spinOn(p);
    let res: MediaResource;
    try {
      res = await withTimeout(
        Promise.resolve().then(() => ctx.resolver.openMedia(p.book, p.page, { play: true })),
        limits.read,
      );
    } catch (e) {
      if (p.state !== 'loading') return;
      fail(p, 'read', (e as { pack?: PackMediaInfo } | null)?.pack);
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
    if (res.pack) watch(p, res.pack);
    else
      p.timer = setTimeout(() => {
        if (p.state === 'loading') fail(p, 'timeout');
      }, MEDIA_WAIT.meta);
  }
  function unload(p: MediaPlayer): void {
    S.fix.release(p); // 兜底的引擎与进行中的探测随源一起作废
    clearTimeout(p.timer);
    spinOff(p);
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
  // pack：压缩包里要解压的文件（res.pack 或 openMedia 抛出的错误上带的）：不论哪种失败都不记录（流式读取失败与解码失败分不清），
  // 失败画面写原因与办法（先解压再添加；调高解压缓存上限能缓存时建议调到多少，并给「存储与备份」按钮）。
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
      hints.push(make('small', 'mv-fail-hint', t('mvPackUnpack')));
      const need = limitFor(pack.size),
        more = !pack.cacheMax
          ? t('mvPackNoCache')
          : pack.size <= pack.cacheMax
            ? t('mvPackCaching')
            : need
              ? ctx.fmt('mvPackRaise', { size: need + ' GB' })
              : '';
      if (more) hints.push(make('small', 'mv-fail-hint', more));
      if (!pack.cacheMax || (pack.size > pack.cacheMax && need)) {
        const open = S.button('folder', t('mvPackStorage'), () => ctx.actions.storage?.(), 'mv-storage');
        open.append(make('span', '', t('mvPackStorage')));
        open.classList.remove('icon-btn');
        acts.append(open);
      }
    }
    p.fail!.replaceChildren(
      icon(p.kind === 'video' ? 'film' : 'music'),
      make('strong', '', t(pack ? 'mvPackFail' : bad ? 'mvUnplayable' : 'mvUnreadable')),
      name,
      ...hints,
      acts,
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
