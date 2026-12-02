// 合并进度条（ctx.media.merge）：播放器面板里的一个功能，把播放列表里相邻的多个媒体的进度条拼成一条长进度条（合并段），
// 或把很长的媒体切成固定长度的几段（强制切分）。规则在 core/stitch.ts（拼段）与 core/mergerules.ts（段上的连接、下一项、回到段首），按钮与选项在 deckmerge.ts，时长在 durations.ts。
// - 只是进度条显示上的换算：播放列表还是原来的列表（不合并、不改顺序）；书签保存到实际的文件和时间；播放位置记忆、收藏列表、
//   「已修改」都不受影响。上一个 / 下一个仍按列表项切换；点击播放列表里的项照常播放，进度条显示它所在的段、位置在它对应处。
// - 动态拼装：按当前生效的列表（queue.ts 的路线：播得了、没被过滤，按列表顺序）算；每项贡献它的时间轴：页带时间范围（a / b）时
//   为这一段，否则为整个文件（时长未知的单独成段）。列表、过滤、页的时间范围、时长变了即作废，用到时重算（model）。
// - 时长：未知的只在合并开着、且播放器面板开着（deckmerge.ts 的按钮在用：watch）时读取（durations.ts），
//   从当前曲目附近向两边；读取期间 pending 给出进度，读到后重算（派发 'merge' 至多每 EMIT_BUSY 毫秒一次）。关掉合并或播放器面板即停止读取。
// - 播放：段内从一个文件到下一个文件沿用播放列表的接续（本来就是相邻的项）。循环范围为「单文件」时改为循环当前合并段：播完段尾的文件回到段首
//   （mergeNext，queue.ts proceed 调用）；强制切分时切点在文件中间，播到切点即回到本段起点（tick）。其余范围下越过切点不停顿、不重新定位，
//   只是进度条换到下一段（当前曲目所在的段变了即派发 'merge'）。
// - 段内无缝：当前文件剩余不足 WARM 秒且段内的下一项是别的文件时，预先建好它的播放器（不在正文里，挂源读到元数据并定位到起点），
//   接续时直接用（S.takeWarm，queue.ts playAt）；没用上的（换了曲目、关掉合并）随即释放。只预备一个。
// - 偏好（运行时类，ctx.prefs.runtime，各窗口独立、「还原默认设置」重置）：'playMerge' {on, minutes, force}（core/stitch.ts mergeOf）。
// 接口 ctx.media.merge：
// - on / minutes / force：当前偏好；set({on?, minutes?, force?})：改其中几项（立即生效）。
// - timelineOf(曲目, t?) → {spans: [{book, page, a, b}], index, count} | null：曲目（播放器或 {book, page}）在时间 t（省略为它的当前时间）
//   所在的合并段：spans 为这一段的各个时间段（实际时间，秒，首尾相接），index 为段序号，count 为段数。合并关着、曲目不在生效列表里、
//   或所在的段就是它自己完整的时间轴（与不合并时相同）时为 null。
// - seek(span, t)：定位到 span（timelineOf 给出的一项）所在文件的 t 秒：是当前曲目就定位，否则切到它并从 t 开始（保持播放或暂停）。
// - pending → {known, total} | null：正在读时长时，生效列表里时长已知的项数与总项数；没在读为 null。
// - watch() → 取消函数：播放器面板的按钮在用（deckmerge.ts），这期间允许读时长。
// - prepared() → {book, page} | null：段内预备好的下一项（调试与测试用）。
// - join(书, 页) → 'up' | 'down' | 'both' | null：这一项与生效列表里前 / 后一项是否在同一个合并段里（播放列表左侧的细线，decklist.ts）。
// 事件：ctx.emit('media', 'merge')：偏好变了、段重算了、当前曲目所在的段变了、读取进度变了。
import type { Book, MediaKind, Page, Seconds } from '../types/model.ts';
import type { PlayMerge } from '../types/prefs.ts';
import type { Ctx } from '../types/ctx.ts';
import type { StitchSegment } from '../core/stitch.ts';
import type { Segment } from '../core/mergerules.ts';
import type { TimeRange } from '../core/timeline.ts';
import type { MediaPlayer, MediaState, MergeNextTarget, MergedTimeline, MediaFileRef } from './types.ts';
import { pageKind } from '../core/model.ts';
import { stitch, finder, mergeOf } from '../core/stitch.ts';
import { clipOf } from '../core/timeline.ts';
import { linksOf, joinName, nextSpan, cutBack } from '../core/mergerules.ts';
import { durations } from './durations.ts';

interface MergeModel {
  list: MediaFileRef[];
  ranges: (TimeRange[] | null)[];
  segs: StitchSegment[];
  find: (index: number, t?: Seconds) => number;
  at: Map<Page, number>;
  links: Map<number, number>;
  views: Map<number, MergedTimeline>;
}

// 一「分钟」的秒数（测试里调小，用几秒的素材验证拼装）。
export const unit = { minute: 60 };
const KEY = 'playMerge' as const,
  WARM = 5, // 剩余不足这么多秒时预备段内的下一项
  LOOP = 0.25, // 强制切分 + 单文件循环：离切点不足这么多秒即回到段首（timeupdate 约每 250 ms 一次）
  EMIT_BUSY = 400; // 读时长期间 'merge' 的最小间隔

export function install(ctx: Ctx, S: MediaState): void {
  let pref: PlayMerge = mergeOf(ctx.get(KEY));
  ctx.prefs.runtime(KEY);
  const Q = () => ctx.media.queue;
  const D = durations(ctx, { changed: () => dirty(true), playable: S.playable });

  // ---- 派发
  let queued = false,
    busyTimer = 0;
  function emit(): void {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      ctx.emit('media', 'merge');
    });
  }
  // ---- 模型：生效列表、各项的时间轴、段与查找（作废后用到时重算）。
  let M: MergeModel | null = null;
  function dirty(fromRead = false): void {
    M = null;
    if (!pref.on) return;
    if (!fromRead) {
      emit();
      kickSoon();
      return;
    }
    if (!busyTimer)
      busyTimer = setTimeout(() => {
        busyTimer = 0;
        emit();
      }, EMIT_BUSY);
  }
  function model(): MergeModel | null {
    if (!pref.on) return null;
    if (M) return M;
    const list = S.routeItems();
    // 每项的时间轴 [{a, b}]：带时间范围的页是这一段，否则是整个文件；时长（范围的终点）未知为 null。
    const ranges: (TimeRange[] | null)[] = list.map(({ page }) => {
      const d: Seconds | null = D.known(page),
        c = clipOf(page, d);
      if (c) return Number.isFinite(c.b) ? [c] : null;
      return d ? [{ a: 0, b: d }] : null;
    });
    const segs = stitch(ranges, pref.minutes * unit.minute, { force: pref.force }),
      at = new Map(list.map((e, k) => [e.page, k]));
    M = { list, ranges, segs, find: finder(segs), at, links: linksOf(segs as Segment[]), views: new Map() };
    return M;
  }
  const indexIn = (m: MergeModel | null, book: Book, page: Page): number => {
    const k = m?.at.get(page);
    return m && k != null && m.list[k].book === book ? k : -1;
  };
  function timeOf(track: MediaPlayer | MediaFileRef): Seconds {
    const p = 'el' in track && track.el ? track : S.find(track.book, track.page);
    return p ? (S.api.time(p) ?? 0) : (S.times.get(track.page) ?? 0);
  }
  function view(m: MergeModel, n: number): MergedTimeline {
    let v = m.views.get(n);
    if (!v) {
      v = {
        spans: m.segs[n].spans.map((s) => ({
          book: m.list[s.index].book,
          page: m.list[s.index].page,
          a: s.a,
          b: s.b!,
        })),
        index: n,
        count: m.segs.length,
      };
      m.views.set(n, v);
    }
    return v;
  }
  function timelineOf(track: MediaPlayer | MediaFileRef | null | undefined, t?: Seconds): MergedTimeline | null {
    const m = model();
    if (!m || !track?.book || !track.page) return null;
    const k = indexIn(m, track.book, track.page);
    if (k < 0) return null;
    const n = m.find(k, t ?? timeOf(track)),
      seg = m.segs[n];
    return !seg || seg.alone ? null : view(m, n);
  }

  // ---- 读时长：合并开着且播放器面板开着（有按钮在用）时。
  let watchers = 0,
    kickTimer = 0;
  const reading = () => pref.on && watchers > 0;
  function kickSoon(): void {
    if (!kickTimer) kickTimer = setTimeout(kick, 0);
  }
  function kick(): void {
    kickTimer = 0;
    if (!reading()) {
      D.stop();
      return;
    }
    const m = model();
    if (!m) return;
    const p = S.track,
      c = p ? indexIn(m, p.book, p.page) : -1,
      want = m.list.filter((_, k) => !m.ranges[k]),
      center = c < 0 ? 0 : m.list.slice(0, c).filter((_, k) => !m.ranges[k]).length;
    D.need(want, center);
    if (D.busy()) emit();
  }
  ctx.on('media', (k) => {
    if (k === 'deck') kickSoon();
    else if (k === 'track') {
      seen = null;
      if (warm && warm !== S.track) dropWarm();
      if (pref.on) emit();
    } else if (k === 'time') tick();
  });

  // ---- 重算的时机
  ctx.on('queue', (k) => k === 'list' && dirty());
  const touches = (book: Book) => !!M?.list.some((e) => e.book === book) || (pref.on && !M);
  ctx.on('synced', (book, keys) => keys?.some?.((x) => x === 'pages') && touches(book) && dirty());
  // 播放器读到了时长（player.ts）。
  S.onDuration = () => pref.on && dirty(true);

  // ---- 偏好
  function apply(v: PlayMerge): void {
    if (v.on === pref.on && v.minutes === pref.minutes && v.force === pref.force) return;
    pref = v;
    ctx.put(KEY, v);
    M = null;
    if (!v.on) {
      D.stop();
      dropWarm();
    }
    seen = null;
    emit();
    kickSoon();
  }

  // ---- 播放：所在的段变了即派发；强制切分 + 单文件循环时到切点回到段首；段内预备下一项。
  let seen: { p: MediaPlayer; n: number; t: Seconds } | null = null; // 当前曲目上一次所在的段 {p, n}
  const loopFile = () => Q()?.scope === 'file';
  // 段内某一项之后的那一项（循环当前段时最后一项之后回到第一项）：{book, page, time}，没有为 null。
  function after(m: MergeModel, n: number, k: number, wrap: boolean): MergeNextTarget | null {
    const s = nextSpan(m.segs[n] as Segment | undefined, k, wrap);
    return s && { book: m.list[s.index].book, page: m.list[s.index].page, time: s.a, same: s.same };
  }
  // queue.ts proceed：当前曲目播完、循环范围为单文件时去哪（循环当前合并段）；不在合并段里为 null（照旧重播它自己）。
  S.mergeNext = (p) => {
    const m = model(),
      k = m ? indexIn(m, p.book, p.page) : -1;
    return !m || k < 0 ? null : after(m, m.find(k, Infinity), k, true);
  };
  function go(to: { book: Book; page: Page; time: Seconds }, p: MediaPlayer): void {
    if (to.book === p.book && to.page === p.page) S.seek(p, to.time);
    else S.playItem(to.book, to.page, { time: to.time, play: S.on(p), hop: true });
  }
  function tick(): void {
    if (!pref.on) return;
    const p = S.track,
      m = p ? model() : null,
      k = p && m ? indexIn(m, p.book, p.page) : -1;
    if (!p || !m || k < 0) {
      seen = null;
      return;
    }
    const t = S.api.time(p) ?? 0,
      n = m.find(k, t),
      seg = m.segs[n];
    // 强制切分 + 单文件循环：本段在这个文件中间结束（切点），播到切点即回到段首。
    if (pref.force && loopFile() && seen?.p === p && S.on(p)) {
      const first = cutBack(
        m.segs[seen.n] as Segment | undefined,
        k,
        m.ranges[k]?.at(-1)?.b ?? Infinity,
        t,
        seen.t,
        LOOP,
      );
      if (first) {
        go({ book: m.list[first.index].book, page: m.list[first.index].page, time: first.a }, p);
        seen = { p, n: seen.n, t: first.a };
        return;
      }
    }
    if (!seen || seen.p !== p || seen.n !== n) emit();
    seen = { p, n, t };
    // 段内预备下一项。
    const own = m.ranges[k]?.at(-1)?.b;
    if (seg && !seg.alone && S.on(p) && own != null && own - t < WARM) {
      const to = after(m, loopFile() ? m.find(k, Infinity) : n, k, loopFile());
      if (to && !to.same) warmUp(to);
    }
  }
  // ---- 预备的播放器（见文件开头）
  let warm: MediaPlayer | null = null;
  function warmUp({ book, page, time }: { book: Book; page: Page; time: Seconds }): void {
    if (S.find(book, page) || (warm?.book === book && warm.page === page)) return;
    dropWarm();
    if (!S.playable(page)) return;
    warm = S.build(null, book, page, pageKind(page) as MediaKind);
    S.rest(page, time); // 挂上源后从这里开始
    S.load(warm);
  }
  function dropWarm(): void {
    const w = warm;
    warm = null;
    if (w && w !== S.track) S.dispose(w);
  }
  S.takeWarm = (book, page) => {
    if (!warm || warm.book !== book || warm.page !== page || warm.state === 'failed') return null;
    const w = warm;
    warm = null;
    // 预备期间音量、速率可能变了（它不在 S.all() 里，没跟着改）。
    w.el.volume = S.volume;
    w.el.muted = S.muted;
    w.el.defaultPlaybackRate = w.el.playbackRate = ctx.transport.playRate;
    return w;
  };

  ctx.media.merge = {
    get on() {
      return pref.on;
    },
    get minutes() {
      return pref.minutes;
    },
    get force() {
      return pref.force;
    },
    set: (v = {}) => apply(mergeOf({ ...pref, ...v })),
    timelineOf,
    seek(span, t) {
      if (!span?.book || !span.page || !Number.isFinite(t)) return;
      const p = S.track;
      if (p && p.book === span.book && p.page === span.page) return S.seek(p, t);
      S.playItem(span.book, span.page, { time: t, play: p ? S.on(p) : true });
    },
    get pending() {
      const m = model();
      if (!m || !D.busy()) return null;
      return { known: m.ranges.filter(Boolean).length, total: m.list.length };
    },
    watch() {
      watchers++;
      kickSoon();
      let done = false;
      return () => {
        if (done) return;
        done = true;
        watchers--;
        if (!reading()) D.stop();
      };
    },
    // 预备好的下一项 {book, page}（调试与测试用），没有为 null。
    prepared: () => (warm ? { book: warm.book, page: warm.page } : null),
    join(book, page) {
      const m = model(),
        k = indexIn(m, book, page),
        v = !m || k < 0 ? 0 : (m.links.get(k) ?? 0);
      return joinName(v);
    },
  };
}
