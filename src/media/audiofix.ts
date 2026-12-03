// 老音轨兜底的控制（视频页，AC-3 / E-AC-3 / DTS）：<video> 照常播放、放画面，浏览器解不了的音轨由 Mediabunny 按需读盘、流式解码，经 Web Audio 输出，跟随 <video> 的播放 / 暂停 / 定位 / 倍速。
// 规则（判定、同步）在 core/audiofix.ts、core/audiosync.ts；探测与加载模块在 audioprobe.ts，解码与输出在 audioengine.ts；本文件只做流程与生命周期，依赖都经 FixDeps 传入（核心测试用替身）。
// 流程（meta：<video> 读到元数据时，player.ts 调用）——全程异步，不阻塞也不延迟起播，<video> 保持原样：
//   1. 只处理常见容器里的视频（sniffable）；页记录 page.ac 与文件 stamp 对得上就直接用记下的编码名，否则探测一次（只读容器头，限时，结果记入页记录；读不出的本次会话不再试，也不记录）。
//   2. 编码名不是 ac3 / eac3 / dts（无音轨、AAC、Opus…）→ 到此为止，不加载任何模块；是 → 加载 Mediabunny 核心，本机能直接解就到此为止，否则再加载对应的解码器，打开输入。
//   3. 就绪后按 <video> 此刻的状态对齐（sync）：在播就从当前时间接入，暂停 / 定位中 / 缓冲中则等；探测与加载期间的暂停、定位、换源、卸载都不需要特殊处理——
//      每个异步步骤之后核对世代令牌（gate），已作废的丢掉自己的结果、关闭自己打开的东西，就绪时读的是视频当下的状态。
//   4. 接入后 <video> 静音（volumechange 里保持），声音由引擎出，增益 = 统一音量 S.volume / S.muted；之后 <video> 的事件与 timeupdate 逐次对齐（syncAction：停 / 重新开始 / 保持，漂移超限重新开始）。
//   5. 保险：<video> 若自己解出了声音（webkitAudioDecodedByteCount 增长，如平台带解码器）就撤掉兜底、取消静音，不重复出声。
//   6. 卸载 / 换源（release）：作废令牌、关闭引擎（含 AudioContext 与输入）、恢复静音状态。任何一步失败都静默退回（保持现状，不弹窗）。
// 对外：createFix(deps) → {meta(p), release(p), volume()}；media.ts 以 S.fix 提供给 player.ts（meta / release）与音量变化（volume）。
import type { Anchor } from '../core/audiosync.ts';
import { gate, syncAction } from '../core/audiosync.ts';
import type { FallbackCodec } from '../core/audiofix.ts';
import { acRecord, firstStep, isFallbackCodec, recordedCodec, sniffable } from '../core/audiofix.ts';

/** 控制用到的媒体元素的那一部分（<video> 满足它；核心测试用替身）。 */
export interface FixEl extends EventTarget {
  currentTime: number;
  playbackRate: number;
  paused: boolean;
  seeking: boolean;
  ended: boolean;
  readyState: number;
  muted: boolean;
  webkitAudioDecodedByteCount?: number;
}
export interface FixPlayer {
  el: FixEl;
  kind: string;
  page: { ac?: string };
  res: { name: string; mime?: string } | null;
  stamp: string | null;
}
/** 引擎：start 从 <video> 此刻的时间开始出声（重复调用即重新对齐），stop 停声但保留解码状态，close 释放一切。 */
export interface FixEngine {
  start(): void;
  stop(): void;
  running(): boolean;
  anchor(): Anchor | null;
  clock(): number;
  gain(v: number): void;
  close(): void;
}
export interface EngineHooks {
  time(): number;
  rate(): number;
  fail(e: unknown): void;
}
export interface FixDeps<P extends FixPlayer = FixPlayer> {
  /** 读容器头，返回主音轨的编码名（无音轨 NO_AUDIO，认不出 UNKNOWN）；失败 / 超时 null。 */
  probe(p: P, signal: AbortSignal): Promise<string | null>;
  /** 加载 Mediabunny 核心；本机能直接解该编码（或加载失败）返回 null，否则再加载并注册解码器。 */
  prepare(codec: FallbackCodec, signal: AbortSignal): Promise<unknown | null>;
  /** 打开输入、建好引擎（尚未出声）；失败 null。 */
  open(p: P, prepared: unknown, hooks: EngineHooks, signal: AbortSignal): Promise<FixEngine | null>;
  /** 页记录变了（page.ac）：去抖保存。 */
  save(p: P): void;
  /** 统一音量折合的增益：静音为 0。 */
  gain(): number;
  /** 统一静音状态（撤掉兜底时 <video> 恢复成它）。 */
  muted(): boolean;
}

const EVENTS = [
  'play',
  'playing',
  'pause',
  'waiting',
  'seeking',
  'seeked',
  'ratechange',
  'ended',
  'emptied',
  'timeupdate',
  'volumechange',
];
interface State<P> {
  p: P;
  g: ReturnType<typeof gate>;
  ctl: AbortController;
  engine: FixEngine | null;
  quiet: boolean; // <video> 已被静音、声音由引擎出
  stop: (() => void) | null; // 摘掉元素上的监听
}

export function createFix<P extends FixPlayer>(deps: FixDeps<P>) {
  const states = new WeakMap<P, State<P>>();
  const live = new Set<State<P>>(); // 有引擎的（音量变化时同步增益）
  const failed = new WeakSet<object>(); // 本次会话探测不出的页（不反复试）
  const gone = new WeakSet<object>(); // 本次会话撤掉了兜底的页（不再接入）

  function release(p: P): void {
    const st = states.get(p);
    if (!st) return;
    states.delete(p);
    st.g.cancel();
    st.ctl.abort();
    drop(st);
  }
  // 关掉引擎、摘监听、恢复 <video> 的静音状态（不改令牌与 states）。
  function drop(st: State<P>): void {
    st.stop?.();
    st.stop = null;
    const e = st.engine;
    st.engine = null;
    live.delete(st);
    try {
      e?.close();
    } catch {}
    if (st.quiet) {
      st.quiet = false;
      st.p.el.muted = deps.muted();
    }
  }
  // 撤掉兜底（出错，或 <video> 自己有声音）：保持现状。
  function giveUp(st: State<P>): void {
    gone.add(st.p.page);
    drop(st);
  }
  function sync(st: State<P>): void {
    const { p, engine } = st,
      el = p.el;
    if (!engine) return;
    if (st.quiet && (el.webkitAudioDecodedByteCount ?? 0) > 0) return giveUp(st);
    const act = syncAction(
      {
        time: el.currentTime,
        rate: el.playbackRate,
        paused: el.paused,
        seeking: el.seeking,
        ended: el.ended,
        ready: el.readyState >= 3,
      },
      { running: engine.running(), anchor: engine.anchor(), now: engine.clock() },
    );
    if (act === 'stop') engine.stop();
    else if (act === 'start') {
      if (!st.quiet) {
        st.quiet = true;
        el.muted = true;
      }
      engine.gain(deps.gain());
      engine.start();
    }
  }
  function attach(st: State<P>): void {
    const el = st.p.el,
      on = (e: Event): void => {
        if (e.type === 'volumechange') {
          if (st.quiet && !el.muted) el.muted = true;
          return;
        }
        sync(st);
      };
    for (const type of EVENTS) el.addEventListener(type, on);
    st.stop = () => {
      for (const type of EVENTS) el.removeEventListener(type, on);
    };
  }
  async function run(st: State<P>, token: number): Promise<void> {
    const { p } = st,
      signal = st.ctl.signal,
      alive = (): boolean => st.g.live(token);
    let codec = recordedCodec(p.page.ac, p.stamp);
    if (firstStep(codec) === 'probe') {
      if (failed.has(p.page)) return;
      codec = await deps.probe(p, signal);
      if (!alive()) return;
      if (codec === null) return void failed.add(p.page);
      if (p.stamp) {
        p.page.ac = acRecord(p.stamp, codec);
        deps.save(p);
      }
    }
    if (!isFallbackCodec(codec) || gone.has(p.page)) return;
    const prepared = await deps.prepare(codec, signal);
    if (!alive() || prepared === null) return;
    const engine = await deps.open(
      p,
      prepared,
      {
        time: () => p.el.currentTime,
        rate: () => p.el.playbackRate,
        fail: () => {
          if (alive()) giveUp(st);
        },
      },
      signal,
    );
    if (!engine) return;
    if (!alive()) return engine.close();
    st.engine = engine;
    live.add(st);
    attach(st);
    sync(st); // 就绪时视频已经在播就从当前时间接入
  }
  return {
    /** <video> 读到元数据：开始（异步）判定。 */
    meta(p: P): void {
      release(p);
      if (p.kind !== 'video' || !p.res || !sniffable(p.res.name, p.res.mime)) return;
      const st: State<P> = { p, g: gate(), ctl: new AbortController(), engine: null, quiet: false, stop: null };
      states.set(p, st);
      run(st, st.g.next()).catch(() => {
        if (states.get(p) === st) giveUp(st); // 静默退回（已释放的任务出错不算）
      });
    },
    /** 卸载 / 换源 / 释放：作废进行中的任务、关闭引擎。 */
    release,
    /** 统一音量变化：同步各引擎的增益。 */
    volume(): void {
      const v = deps.gain();
      for (const st of live) st.engine?.gain(v);
    },
  };
}
