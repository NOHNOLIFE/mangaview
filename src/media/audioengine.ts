// Web Audio 兜底输出引擎：流式解码 AudioBuffer 并按音画同步锚点排程。
import type { AudioBufferSink } from 'mediabunny';
import type { Anchor } from '../core/audiosync.ts';
import type { EngineHooks, FixEngine } from './audiofix.ts';

const AHEAD = 2; // 最多提前排程多少秒
const SLACK = 0.005; // 排程时留的余量（秒）
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function createEngine(o: { sink: AudioBufferSink; dispose(): void; hooks: EngineHooks }): FixEngine {
  const { sink, hooks } = o;
  let ac: AudioContext | null = null,
    out: GainNode | null = null,
    gainValue = 1,
    serial = 0, // 每次 start / stop / close 递增，旧泵据此退出
    running = false,
    anchor: Anchor | null = null,
    last = 0;
  const sources = new Set<AudioBufferSourceNode>();

  function context(): AudioContext {
    if (!ac) {
      ac = new AudioContext({ latencyHint: 'playback' });
      out = ac.createGain();
      out.gain.value = gainValue;
      out.connect(ac.destination);
    }
    return ac;
  }
  function clear(): void {
    for (const s of sources) {
      s.onended = null;
      try {
        s.stop();
        s.disconnect();
      } catch {}
    }
    sources.clear();
  }
  function place(c: AudioContext, a: Anchor, buffer: AudioBuffer, timestamp: number, duration: number): void {
    let when = a.ctx + (timestamp - a.media) / a.rate,
      skip = 0;
    const now = c.currentTime + SLACK;
    if (when < now) {
      skip = (now - when) * a.rate; // 已经晚了：从缓冲中间开始
      when = now;
      if (skip >= duration) return;
    }
    const s = c.createBufferSource();
    s.buffer = buffer;
    s.playbackRate.value = a.rate;
    s.connect(out!);
    s.onended = () => {
      sources.delete(s);
      s.disconnect();
    };
    s.start(when, skip);
    sources.add(s);
    last = Math.max(last, when + (duration - skip) / a.rate);
  }
  async function pump(my: number): Promise<void> {
    const c = context();
    const state = (): AudioContextState => c.state; // await 之后状态会变，每次重新读取
    if (state() !== 'running') {
      try {
        await c.resume(); // 没有用户操作时一直挂起，直到有操作
      } catch {}
      if (my !== serial) return;
      if (state() !== 'running') {
        running = false; // 恢复不了：下次事件再试
        return;
      }
    }
    const a: Anchor = {
      media: hooks.time(),
      ctx: c.currentTime - (c.outputLatency || c.baseLatency || 0),
      rate: hooks.rate(),
    };
    anchor = a;
    last = c.currentTime;
    try {
      for await (const wb of sink.buffers(a.media)) {
        if (my !== serial) return;
        place(c, a, wb.buffer, wb.timestamp, wb.duration);
        while (my === serial && last - c.currentTime > AHEAD) await sleep(100);
      }
    } catch (e) {
      if (my === serial) hooks.fail(e);
    }
  }
  const api: FixEngine = {
    start() {
      clear();
      anchor = null;
      running = true;
      void pump(++serial);
    },
    stop() {
      serial++;
      running = false;
      anchor = null;
      clear();
    },
    running: () => running,
    anchor: () => anchor,
    clock: () => ac?.currentTime ?? 0,
    gain(v) {
      gainValue = v;
      if (ac && out) out.gain.setTargetAtTime(v, ac.currentTime, 0.015);
    },
    close() {
      api.stop();
      const c = ac;
      ac = out = null;
      c?.close().catch(() => {});
      o.dispose();
    },
  };
  return api;
}
