// 音频卡片无字幕时的阶梯音柱（优先采集真实音频流，不可用或静默时退回随机波形）。
interface CaptureMediaElement extends HTMLMediaElement {
  captureStream?(): MediaStream;
  mozCaptureStream?(): MediaStream;
}
export interface WavePlayer {
  el: CaptureMediaElement;
  node: HTMLElement;
  card: HTMLElement | null;
}
interface AudioTap {
  read(out: number[]): boolean;
  close(): void;
}
export interface WaveController {
  kick(): void;
  seen(v: boolean): void;
  resized(): void;
}
type AudioContextSinkOptions = AudioContextOptions & { sinkId?: { type: 'none' } };
const asHtml = (el: Element): HTMLElement => el as HTMLElement;

const BAR = 6,
  GAP = 3,
  CELL = 6,
  QUIET = 1500;
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const shown = new Set<WaveController>();
const owner = new WeakMap<Element, WaveController>();
let audio: AudioContext | null = null;
const io = new IntersectionObserver((es) => {
  for (const e of es) owner.get(e.target)?.seen(e.isIntersecting);
});
const ro = new ResizeObserver((es) => {
  for (const e of es) owner.get(e.target)?.resized();
});
const again = (): void => {
  for (const w of [...shown]) w.kick();
};
reduce.addEventListener?.('change', again);
document.addEventListener('visibilitychange', again);

// 不接输出设备（sinkId none），避免打开硬件输出带来几十毫秒延迟。
function create(): AudioContext | null {
  const opts: readonly (AudioContextSinkOptions | undefined)[] = [{ sinkId: { type: 'none' } }, undefined];
  for (const o of opts)
    try {
      return (audio ??= new AudioContext(o));
    } catch {}
  return null;
}

// 旁路采集（captureStream + AnalyserNode），不走 createMediaElementSource 以免影响正常播放输出。
function tap(el: CaptureMediaElement): AudioTap | null {
  const ctx = audio;
  if (!ctx) return null;
  let stream: MediaStream | null = null;
  try {
    stream = (el.captureStream ?? el.mozCaptureStream)?.call(el) ?? null;
    if (!stream) return null;
    const s = stream;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const an = ctx.createAnalyser();
    an.fftSize = 2048;
    an.smoothingTimeConstant = 0.6;
    an.minDecibels = -90;
    an.maxDecibels = -20;
    const data = new Uint8Array(an.frequencyBinCount),
      bin = ctx.sampleRate / an.fftSize;
    let node: MediaStreamAudioSourceNode | null = null;
    const attach = (): void => {
      if (node || !s.getAudioTracks().length) return;
      try {
        node = ctx.createMediaStreamSource(s);
        node.connect(an);
      } catch {
        node = null;
      }
    };
    attach();
    s.addEventListener('addtrack', attach);
    let edges: number[] | null = null;
    return {
      // 频率按对数映射分到各柱（60 Hz – 14 kHz）。
      read(out: number[]): boolean {
        if (!node || ctx.state !== 'running') return false;
        an.getByteFrequencyData(data);
        const n = out.length;
        if (edges?.length !== n + 1) {
          edges = [];
          for (let k = 0; k <= n; k++)
            edges.push(Math.min(data.length - 1, Math.round((60 * (14000 / 60) ** (k / n)) / bin)));
        }
        let loud = 0;
        for (let k = 0; k < n; k++) {
          let m = 0;
          for (let j = edges[k]; j <= Math.max(edges[k], edges[k + 1] - 1); j++) m = Math.max(m, data[j]);
          loud = Math.max(loud, m);
          out[k] = (m / 255) ** 1.4;
        }
        return loud > 8;
      },
      close(): void {
        s.removeEventListener('addtrack', attach);
        try {
          node?.disconnect();
        } catch {}
        for (const t of s.getTracks()) t.stop();
      },
    };
  } catch {
    for (const t of stream?.getTracks() ?? []) t.stop();
    return null;
  }
}

function noise(): (out: number[], now: number, dt: number) => void {
  let env = 0.5,
    envTo = 0.6,
    envAt = 0,
    tilt: number[] = [],
    tiltTo: number[] = [],
    tiltAt = 0,
    to: number[] = [],
    at: number[] = [];
  return (out, now, dt) => {
    const n = out.length;
    if (tilt.length !== n) {
      tilt = Array.from({ length: n }, () => 0.5 + Math.random() * 0.5);
      tiltTo = tilt.slice();
      to = Array(n).fill(0);
      at = Array(n).fill(0);
    }
    if (now >= envAt) {
      envTo = Math.random() < 0.25 ? 0.85 + Math.random() * 0.15 : 0.2 + Math.random() * 0.65;
      envAt = now + 90 + Math.random() * 650;
    }
    env += (envTo - env) * Math.min(1, dt / 140);
    if (now >= tiltAt) {
      const peaks = 1 + Math.floor(Math.random() * 3),
        centres = Array.from({ length: peaks }, () => Math.random());
      for (let i = 0; i < n; i++) {
        const x = i / Math.max(1, n - 1),
          near = Math.max(...centres.map((c) => 1 - Math.min(1, Math.abs(x - c) * 2.2)));
        tiltTo[i] = 0.35 + 0.65 * near * (0.6 + Math.random() * 0.4);
      }
      tiltAt = now + 1200 + Math.random() * 2600;
    }
    for (let i = 0; i < n; i++) {
      tilt[i] += (tiltTo[i] - tilt[i]) * Math.min(1, dt / 900);
      if (now >= at[i]) {
        to[i] = Math.min(1, env * tilt[i] * (0.3 + Math.random() * 0.95));
        at[i] = now + 50 + Math.random() * 280;
      }
      out[i] += (to[i] - out[i]) * Math.min(1, dt / (to[i] > out[i] ? 50 : 170));
    }
  };
}

export function wave(p: WavePlayer, bars: HTMLElement): WaveController {
  let on = false,
    visible = false,
    frame = 0,
    source: AudioTap | null | undefined = undefined,
    random: ((out: number[], now: number, dt: number) => void) | null = null,
    levels: number[] = [],
    cells: number[] = [],
    rows = 0,
    height = 0,
    drawn = false,
    loudAt = -Infinity,
    last = 0,
    pending: (() => void) | null = null,
    watched: HTMLElement | null = null;
  const mo = new MutationObserver(() => kick());
  const setMode = (m: 'live' | 'random' | 'still'): void => {
    if (bars.dataset.wave !== m) bars.dataset.wave = m;
  };
  function layout(): boolean {
    const w = bars.clientWidth;
    if (!w) return false;
    const n = Math.max(1, Math.floor((w + GAP) / (BAR + GAP)));
    if (bars.children.length !== n) {
      const list: Element[] = [];
      for (let i = 0; i < n; i++) list.push(bars.children[i] ?? document.createElement('i'));
      bars.replaceChildren(...list);
      levels = Array.from({ length: n }, (_, i) => levels[i] ?? 0);
      cells = Array(n).fill(-1);
    }
    const h = bars.firstElementChild!.clientHeight;
    if (h !== height) {
      height = h;
      rows = Math.max(1, Math.floor((h + CELL - 4) / CELL)); // 最上面一格只要放得下 4px 色块即计入
      cells.fill(-1);
    }
    return true;
  }
  function paint(): void {
    const list = bars.children;
    for (let i = 0; i < list.length; i++) {
      const k = Math.max(1, Math.min(rows, Math.round(levels[i] * rows)));
      if (cells[i] === k) continue;
      cells[i] = k;
      asHtml(list[i]).style.setProperty('--h', Math.max(0, height - k * CELL) + 'px');
    }
    drawn = true;
  }
  function still(): void {
    for (let i = 0; i < levels.length; i++)
      levels[i] = 0.2 + 0.35 * (0.5 + 0.5 * Math.sin(i * 0.55)) * (0.6 + (0.4 * i) / Math.max(1, levels.length - 1));
    paint();
  }
  function tick(now: number): void {
    frame = requestAnimationFrame(tick);
    const dt = Math.min(100, last ? now - last : 16);
    last = now;
    if (source === undefined) {
      if (audio) source = tap(p.el);
      else if (!(p.el.captureStream ?? p.el.mozCaptureStream)) source = null;
      else
        pending ??= later(() => {
          pending = null;
          if (!create()) source = null;
        });
    }
    let live = false;
    if (source) {
      const got = levels.slice();
      if (source.read(got)) loudAt = now;
      if (now - loudAt < QUIET) {
        live = true;
        // 上升立即跟上，下落稍慢以防闪烁。
        for (let i = 0; i < levels.length; i++) levels[i] = Math.max(got[i], levels[i] - dt * 0.0016);
      }
    }
    if (!live) (random ??= noise())(levels, now, dt);
    setMode(live ? 'live' : 'random');
    paint();
  }
  // 调度到空闲期创建 AudioContext，避免在动画帧中阻塞。
  function later(fn: () => void): () => void {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(fn, { timeout: 500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(fn, 50);
    return () => clearTimeout(id);
  }
  function start(): void {
    if (frame) return;
    source = undefined;
    loudAt = -Infinity;
    last = 0;
    frame = requestAnimationFrame(tick);
  }
  function stop(): void {
    if (!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
    pending?.();
    pending = null;
    source?.close();
    source = undefined;
  }
  function kick(): void {
    if (p.node !== watched) {
      mo.disconnect();
      watched = p.node;
      mo.observe(watched, { attributes: true, attributeFilter: ['class'] });
    }
    const c = p.node.classList,
      show =
        c.contains('selected') &&
        c.contains('mv-nosubs') &&
        !c.contains('mv-out') &&
        bars.isConnected &&
        !!p.card?.contains(bars);
    if (show !== on) {
      on = show;
      if (on) {
        shown.add(api);
        io.observe(bars);
        ro.observe(bars);
      } else {
        shown.delete(api);
        io.unobserve(bars);
        ro.unobserve(bars);
        visible = false;
      }
    }
    if (on) layout();
    const run = on && visible && c.contains('playing') && !reduce.matches && document.visibilityState !== 'hidden';
    if (run) return start();
    stop();
    setMode('still');
    if (on && height && (reduce.matches || !drawn)) still();
  }
  const api: WaveController = {
    kick,
    seen(v: boolean) {
      visible = v;
      kick();
    },
    resized() {
      if (on && layout() && !frame) {
        if (drawn && !reduce.matches) paint();
        else still();
      }
    },
  };
  owner.set(bars, api);
  return api;
}
