// 媒体按键：长按 A / D / ← / → 快退 / 快进文件栏显示的媒体（ctx.pageHold）；空格、Shift+空格、Q / E 调音量、Shift+Q / E 切换媒体（ctx.keys）。
// 空格（规则见 core/selection.ts spaceAction）：自动滚动运行中即停止；否则阅读焦点是能播放的视频、音频就后台播放 / 暂停它（driver.ts press，
// 不是当前曲目的随之成为当前曲目）；否则有当前曲目就播放 / 暂停它，没有则开始自动滚动。Shift+空格固定是自动滚动的开关。
// 按住快退 / 快进的推进（S.hold；时间轴的换算 S.axisOf / S.axisGo，横向拖动画面 surface.ts 也用）是同一份逻辑：长按 A / D 与文件栏、音频卡片时间处的快退 / 快进按钮（seekbar.ts makeTime）共用，
// 按下立即走一步（core/model.ts seekStep：最初 2 秒），按住每 250 毫秒再走一步，步长随按住的时间递增；走在进度条画出来的那条时间轴上
// （合并进度条时跨文件连续，到轴的两端即停）；提示浮层只显示图标与落点时间，
// 显示在操作发生处的浮层里（hud 参数，hud.ts；默认阅读界面的）：播放器面板里的按键、时间处的按钮传入面板自己的浮层。
import type { Seconds } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaPlayer, MediaState, MediaTimeline } from './types.ts';
import { clock, seekStep, nudge } from '../core/model.ts';
import { volumeKey } from '../core/mediakeys.ts';
import { spaceAction } from '../core/selection.ts';
import { ownLine, toAxis, fromAxis, length, has, within, stepBy, atEdge } from '../core/timeline.ts';
import type { AxisPoint } from '../core/timeline.ts';

interface HeldSeek {
  p: MediaPlayer;
  d: number;
  hud: MediaHud;
  tl: MediaTimeline;
  u: Seconds;
  L: Seconds;
  tracked: boolean;
  t0: number;
  frozen: MediaPlayer | null;
  waiting?: MediaPlayer;
  pending?: boolean;
  timer?: number;
}

export function install(ctx: Ctx, S: MediaState): void {
  const { api } = S;
  // ---- 快进 / 快退走的是进度条画出来的那条时间轴（core/timeline.ts）：当前曲目在合并段里时是合并轴，否则是文件自己的（页带时间范围时是那一段）。
  function axisOf(p: MediaPlayer): MediaTimeline {
    const merged = p === S.track ? ctx.media.merge.timelineOf(p) : null;
    if (merged && has(merged, p.book, p.page)) return merged;
    const own = ownLine(p.book, p.page, api.duration(p));
    // 时长还不知道：只有起点一端。
    return length(own) ? own : { spans: [{ book: p.book, page: p.page, a: 0, b: Infinity }] };
  }
  const inFile = (r: AxisPoint, p: MediaPlayer): boolean => r.span.page === p.page && r.span.book === p.book;
  // 定位到轴 tl 上的 u：在 p 的文件里照旧定位，在别的文件里经 ctx.media.merge.seek 切过去（保持播放或暂停）。
  function axisGo(tl: MediaTimeline, u: Seconds, p: MediaPlayer): void {
    const r = fromAxis(tl, within(u, length(tl)));
    if (!r) return;
    if (inFile(r, p)) S.seek(p, r.t);
    else ctx.media.merge.seek(r.span, r.t);
  }
  Object.assign(S, { axisOf, axisGo });

  // 按住快退 / 快进：start(播放器, d, 提示浮层?)（d 为 ±1；不是当前曲目的播放器没挂上源时不响应，返回 false），stop() 松开。暂停中的也可以。
  // 按下时的时间轴固定到松开为止，位置 u 在这条轴上走：跨到别的文件就切过去（上一个文件还没读出来时只走位置、不接着开下一个，
  // 同一时间只打开一个文件）；到轴的两端即停，按住期间停在那里（播放速率暂时置 0，不会自己播过界），松开后照常播放。
  let held: HeldSeek | null = null;
  // 到头时定住的播放器（null 为解除）。
  function freeze(p: MediaPlayer | null): void {
    if (!held) return;
    const was = held.frozen;
    if (was === p) return;
    if (was) was.el.playbackRate = ctx.transport.playRate;
    if (p) p.el.playbackRate = 0;
    held.frozen = p;
  }
  // 停在末端的文件还在读：读好就定住（不等下一步，免得它这期间播完接到下一项）。
  function freezeWhenReady(h: HeldSeek, p: MediaPlayer): void {
    if (h.waiting === p) return;
    h.waiting = p;
    const ready = () => held === h && h.p === p && p.state === 'ready' && atEdge(h.u, h.d, h.L) && freeze(p);
    p.el.addEventListener('loadedmetadata', ready, { once: true });
  }
  function tick(): void {
    const h = held,
      track = S.track;
    if (!h) return;
    // 当前曲目自己换了（短文件播完接到下一项，或用户切歌）：还在这条轴上就跟着它，走出了这条轴即停。
    if (h.tracked && !h.pending && track !== h.p) {
      if (!track || !has(h.tl, track.book, track.page)) return hold.stop();
      freeze(null);
      h.p = track;
      h.u = toAxis(h.tl, track.book, track.page, api.time(track)) ?? h.u;
    }
    const p = h.p,
      ready = p.state === 'ready';
    if (p.state === 'failed' || !S.all().includes(p)) return hold.stop();
    // 与实际播放位置对齐（按住期间播过的也算数）；等着切文件、定住时以轴上记的为准。
    if (ready && !h.pending && !h.frozen) h.u = toAxis(h.tl, p.book, p.page, p.el.currentTime) ?? h.u;
    h.u = stepBy(h.u, h.d * seekStep(performance.now() - h.t0), h.L);
    const aim = within(h.u, h.L),
      r = fromAxis(h.tl, aim),
      edge = atEdge(h.u, h.d, h.L);
    if (!r) return;
    h.pending = false;
    if (inFile(r, p)) {
      const now = ready ? p.el.currentTime : null,
        // 已经在要去的地方；或向前到头时它已走进末端留白（不往回拽）。
        there = now != null && (Math.abs(now - r.t) < 0.01 || (edge && h.d > 0 && now >= r.t && now <= r.span.b));
      if (!there) S.moveTo(p, r.t);
    } else if (p.state === 'loading') h.pending = true;
    else {
      freeze(null);
      ctx.media.merge.seek(r.span, r.t);
      h.p = S.track ?? p;
    }
    freeze(edge && !h.pending && h.p.state === 'ready' ? h.p : null);
    if (edge && !h.pending && h.p.state !== 'ready') freezeWhenReady(h, h.p);
    // 提示只写落点（轴上的位置，与进度条的时间一致）；向前到头时写轴的总长。
    h.hud.show(
      h.d > 0 ? 'fast-forward' : 'rewind',
      clock(edge && h.d > 0 && Number.isFinite(h.L) ? h.L : aim),
      null,
      0,
    );
  }
  const hold = {
    start(p: MediaPlayer | null | undefined, d: number, hud: MediaHud = S.hud): boolean {
      hold.stop();
      // 当前曲目还没读好也接受（刚经合并进度条切过去、还在读的文件上接着点按）：位置记下来，读好后从那里开始。
      if (!p || p.state === 'failed' || (p.state !== 'ready' && p !== S.track)) return false;
      const tl = axisOf(p),
        u = toAxis(tl, p.book, p.page, api.time(p)) ?? 0;
      held = { p, d, hud, tl, u, L: length(tl), tracked: p === S.track, t0: performance.now(), frozen: null };
      tick();
      if (held) held.timer = setInterval(() => held && tick(), 250);
      return !!held;
    },
    stop(): void {
      if (!held) return;
      clearInterval(held.timer);
      freeze(null);
      const h = held;
      held = null;
      // 松开时还没来得及切过去的：现在切到最后的落点。
      if (h.pending && S.track === h.p) axisGo(h.tl, h.u, h.p);
      h.hud.hide(700);
    },
  };
  S.hold = hold;
  // 长按 A / D / ← / →（reader/keys.ts 的长按翻页键，经 ctx.pageHold 交到这里）：文件栏显示的媒体（当前文件，规则见 core/selection.ts）快退 / 快进；
  // 文件栏显示的是图片时无功能。start(d, 播放器?, 提示浮层?)：播放器面板传入当前曲目的播放器与面板自己的浮层。
  ctx.pageHold = {
    start: (d, p = S.current(), hud) => hold.start(p, d, hud),
    stop: () => hold.stop(),
  };
  // 空格（见文件开头），不滚动。
  function space(shift: boolean): void {
    const tr = ctx.transport,
      p = S.pick(),
      act = spaceAction({ shift, running: tr.running, playable: !!p, track: !!S.track });
    if (act === 'toggle') tr.toggle();
    else if (act === 'focus' && p) S.press(p, 'bar');
    else if (act === 'track' && S.track) S.press(S.track, 'bar');
    else tr.start();
  }
  // 按键：空格、Shift+空格；Q / ; 音量减、E / ' 音量加（每次 5%，按住连续调）；
  // Shift+Q / Shift+; 播放列表的上一个、Shift+E / Shift+' 下一个（ctx.media.queue.step：与总控栏的上一个 / 下一个媒体在有当前曲目时同一个动作，
  // 不滚动、不定位，保持播放或暂停；没有当前曲目时没有效果）。按一次切一个，按住不连续切换。按键按 code 认（Shift+; 的 key 是 ':'）。
  ctx.keys.push({
    down(e) {
      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) space(e.shiftKey);
        return true;
      }
      if (e.altKey) return false;
      const d = volumeKey(e);
      if (!d) return false;
      e.preventDefault();
      if (e.shiftKey) {
        if (!e.repeat) ctx.media.queue.step(d);
      } else S.setVolume(nudge(S.volume, d), true);
      return true;
    },
  });
}
