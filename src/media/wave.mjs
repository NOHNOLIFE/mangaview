// 音频卡片字幕区里的音柱（.mv-bars，容器由 shell.mjs 建在字幕区里）：没有字幕可显示（.mv-nosubs）的音频选中时显示（shell.css），横向铺满字幕区。
// - 柱子：每根 BAR 像素宽、间距 GAP（与 shell.css 一致），根数随字幕区的宽度；高度按整格（CELL：4px 色块 + 2px 空隙）变化，
//   经 --h（顶部裁掉的像素）设置，只在格数变了时写。
// - 数据：优先按真实音频：媒体元素 captureStream() 的音轨接一个 AnalyserNode（共用一个 AudioContext；只是旁路，
//   不经 createMediaElementSource、不连到输出，不改变播放与出声，任何一步失败都只退回随机波形）。取不到（不支持、抛错、没有音轨）
//   或连续 QUIET 毫秒读不到声音（静音、变速、媒体元素被搬动后失效等）时用随机波形：各柱随机的目标与节奏、整体随机起伏、
//   随机漂移的频谱轮廓，不是几种固定节奏；之后又读到声音即回到真实音频。
//   AudioContext 不接输出设备（sinkId none，不支持时照常创建），第一次要取真实音频时排到空闲时创建（requestIdleCallback，
//   带超时，没有时 setTimeout；每轮播放只排一次），不在动画帧里同步创建（打开输出设备要几十毫秒），在那之前用随机波形。
// - 只在显示中（选中、没有字幕、在卡片里——画面在画中画里时不算）、在视窗内（IntersectionObserver）、正在播放且窗口可见时
//   取数据、逐帧绘制；停下即断开旁路。暂停时停在最后一帧（从没画过时是静止的形状），系统设了减少动态效果时是静止的形状。
// - 当前的方式写在 .mv-bars 的 data-wave：'live' 真实音频、'random' 随机波形、'still' 静止。
// wave(播放器, .mv-bars) → {kick()}：状态可能变了时调用（shell.mjs render；页节点的类变化、可见性、尺寸变化自己监听）。
export const BAR = 6,
  GAP = 3,
  CELL = 6,
  QUIET = 1500;
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const shown = new Set(); // 正在显示的（随减少动态效果、窗口可见性的变化重新判断）
const owner = new WeakMap(); // .mv-bars → 控制器
let audio = null; // 共用的 AudioContext（第一次要取真实音频时在空闲时创建，create）
const io = new IntersectionObserver((es) => {
  for (const e of es) owner.get(e.target)?.seen(e.isIntersecting);
});
const ro = new ResizeObserver((es) => {
  for (const e of es) owner.get(e.target)?.resized();
});
const again = () => {
  for (const w of [...shown]) w.kick();
};
reduce.addEventListener?.('change', again);
document.addEventListener('visibilitychange', again);

// 创建共用的 AudioContext（只做分析，不接输出设备）；失败时 audio 仍为 null，下一轮播放再试。
function create() {
  for (const o of [{ sinkId: { type: 'none' } }, undefined])
    try {
      return (audio ??= new AudioContext(o));
    } catch {}
  return null;
}

// 真实音频的旁路（audio 已创建）：返回 {read(out) → 是否读到声音, close()}，取不到为 null。
function tap(el) {
  let stream = null;
  try {
    stream = (el.captureStream ?? el.mozCaptureStream)?.call(el) ?? null;
    if (!stream) return null;
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    const an = audio.createAnalyser();
    an.fftSize = 2048;
    an.smoothingTimeConstant = 0.6;
    an.minDecibels = -90;
    an.maxDecibels = -20;
    const data = new Uint8Array(an.frequencyBinCount),
      bin = audio.sampleRate / an.fftSize;
    let node = null;
    const attach = () => {
      if (node || !stream.getAudioTracks().length) return;
      try {
        node = audio.createMediaStreamSource(stream);
        node.connect(an);
      } catch {
        node = null;
      }
    };
    attach();
    stream.addEventListener('addtrack', attach);
    let edges = null;
    return {
      // out：各柱 0–1；频率按对数分到各柱（60 Hz – 14 kHz）。
      read(out) {
        if (!node || audio.state !== 'running') return false;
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
      close() {
        stream.removeEventListener('addtrack', attach);
        try {
          node?.disconnect();
        } catch {}
        for (const t of stream.getTracks()) t.stop();
      },
    };
  } catch {
    for (const t of stream?.getTracks() ?? []) t.stop();
    return null;
  }
}

// 随机波形：整体的起伏（env）随机变化、偶尔突起，各柱在随机的时刻取随机的目标，频谱轮廓（tilt）缓慢随机漂移。
function noise() {
  let env = 0.5,
    envTo = 0.6,
    envAt = 0,
    tilt = [],
    tiltTo = [],
    tiltAt = 0,
    to = [],
    at = [];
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
      // 新的轮廓：随机的几个峰，平滑过渡过去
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

export function wave(p, bars) {
  const win = bars.ownerDocument.defaultView;
  let on = false, // 显示中
    visible = false, // 在视窗内
    frame = 0,
    source = undefined, // 真实音频的旁路（undefined 为还没试过这一轮，null 为取不到）
    random = null,
    levels = [], // 各柱 0–1
    cells = [], // 已写入的格数
    rows = 0, // 柱子最多的格数
    height = 0,
    drawn = false,
    loudAt = -Infinity,
    last = 0,
    pending = null, // 排队中的创建 AudioContext 的回调（取消函数）
    watched = null;
  const mo = new MutationObserver(() => kick());
  const setMode = (m) => {
    if (bars.dataset.wave !== m) bars.dataset.wave = m;
  };
  // 根数与格数随字幕区的大小；变了才重建柱子。
  function layout() {
    const w = bars.clientWidth;
    if (!w) return false;
    const n = Math.max(1, Math.floor((w + GAP) / (BAR + GAP)));
    if (bars.children.length !== n) {
      const list = [];
      for (let i = 0; i < n; i++) list.push(bars.children[i] ?? bars.ownerDocument.createElement('i'));
      bars.replaceChildren(...list);
      levels = Array.from({ length: n }, (_, i) => levels[i] ?? 0);
      cells = Array(n).fill(-1);
    }
    const h = bars.firstElementChild.clientHeight;
    if (h !== height) {
      height = h;
      rows = Math.max(1, Math.floor((h + CELL - 4) / CELL)); // 最上面一格只要放得下 4px 的色块
      cells.fill(-1);
    }
    return true;
  }
  function paint() {
    const list = bars.children;
    for (let i = 0; i < list.length; i++) {
      const k = Math.max(1, Math.min(rows, Math.round(levels[i] * rows)));
      if (cells[i] === k) continue;
      cells[i] = k;
      list[i].style.setProperty('--h', Math.max(0, height - k * CELL) + 'px');
    }
    drawn = true;
  }
  // 静止的形状：起伏平缓、左低右高的一组台阶，不随时间变化。
  function still() {
    for (let i = 0; i < levels.length; i++)
      levels[i] = 0.2 + 0.35 * (0.5 + 0.5 * Math.sin(i * 0.55)) * (0.6 + (0.4 * i) / Math.max(1, levels.length - 1));
    paint();
  }
  function tick(now) {
    frame = win.requestAnimationFrame(tick);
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
        // 上升立即跟上，下落稍慢（看起来不闪）。
        for (let i = 0; i < levels.length; i++) levels[i] = Math.max(got[i], levels[i] - dt * 0.0016);
      }
    }
    if (!live) (random ??= noise())(levels, now, dt);
    setMode(live ? 'live' : 'random');
    paint();
  }
  // 排到空闲时（带超时；没有 requestIdleCallback 时 setTimeout），返回取消函数。用柱子所在窗口的，随它一起停。
  function later(fn) {
    if (win.requestIdleCallback) {
      const id = win.requestIdleCallback(fn, { timeout: 500 });
      return () => win.cancelIdleCallback(id);
    }
    const id = win.setTimeout(fn, 50);
    return () => win.clearTimeout(id);
  }
  function start() {
    if (frame) return;
    source = undefined;
    loudAt = -Infinity;
    last = 0;
    frame = win.requestAnimationFrame(tick);
  }
  function stop() {
    if (!frame) return;
    win.cancelAnimationFrame(frame);
    frame = 0;
    pending?.();
    pending = null;
    source?.close();
    source = undefined;
  }
  function kick() {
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
        !!p.card?.contains(bars) &&
        p.node.ownerDocument === bars.ownerDocument;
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
    const run =
      on && visible && c.contains('playing') && !reduce.matches && bars.ownerDocument.visibilityState !== 'hidden';
    if (run) return start();
    stop();
    setMode('still');
    if (on && height && (reduce.matches || !drawn)) still();
  }
  const api = {
    kick,
    seen(v) {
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
