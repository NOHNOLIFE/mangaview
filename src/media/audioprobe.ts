// 老音轨兜底的读盘与按需加载（控制在 audiofix.ts）：Mediabunny 核心与 WASM 解码器都用动态 import() 拆成独立块，只在命中兜底时才加载，
// 它们不进 Service Worker 的预缓存清单，首次用到时由 sw.ts 运行时缓存（scripts/mv-plugin.ts 生成清单）；普通视频与无声视频不会加载其中任何一块。
// 读盘：MediaResource 只给对象 URL，不给字节（guide/engineering/performance.md），所以输入源是按字节范围 fetch 这个 URL 的 CustomSource（Chromium 的 blob: URL 支持 Range），
//   不整文件读入内存；探测只读容器头（MKV 的 Tracks 在文件开头，MP4 的 moov 在末尾时多一次随机读），整个探测限时 limits.read（超时当作无需兜底）。
// probe：主音轨的编码名；prepare：加载核心，本机（WebCodecs）能直接解就返回 null，否则加载并注册 WASM 解码器；open：打开输入，建出引擎（audioengine.ts）。
import type * as Core from 'mediabunny';
import type { FallbackCodec } from '../core/audiofix.ts';
import { NO_AUDIO, UNKNOWN } from '../core/audiofix.ts';
import { withTimeout } from '../core/async.ts';
import { limits } from '../reader/limits.ts';
import type { EngineHooks, FixDeps, FixEngine, FixPlayer } from './audiofix.ts';
import { createEngine } from './audioengine.ts';

export interface ProbePlayer extends FixPlayer {
  res: { name: string; mime?: string; size?: number; url(): string } | null;
}
interface Prepared {
  core: typeof Core;
}

const loadCore = (): Promise<typeof Core> => import('mediabunny');
const registered = new Set<string>(); // 本次会话已注册的解码器（注册后 Mediabunny 的 canDecode 也会变成 true，不能再拿它判断「浏览器能不能直接解」）
async function register(codec: FallbackCodec): Promise<void> {
  if (registered.has(codec)) return;
  if (codec === 'dts') (await import('@mediabunny/dts')).registerDtsDecoder();
  else (await import('@mediabunny/ac3')).registerAc3Decoder();
  registered.add(codec);
}

// 按字节范围读对象 URL 的输入源。
function source(core: typeof Core, p: ProbePlayer, signal: AbortSignal): Core.Source {
  const url = p.res!.url();
  const get = async (range: string): Promise<Response> => {
    const r = await fetch(url, { headers: { Range: range }, signal });
    if (!r.ok) throw Error('range read failed');
    return r;
  };
  return new core.CustomSource({
    getSize: async () => {
      const size = p.res!.size;
      if (typeof size === 'number' && size > 0) return size;
      const r = await get('bytes=0-0'),
        total = Number(/\/(\d+)$/.exec(r.headers.get('content-range') ?? '')?.[1]);
      if (!total) throw Error('unknown size');
      return total;
    },
    read: async (start, end) => {
      const r = await get('bytes=' + start + '-' + (end - 1)),
        bytes = new Uint8Array(await r.arrayBuffer());
      return r.status === 206 ? bytes : bytes.subarray(start, end); // 不支持 Range 时回退成整份（本地对象 URL 不会发生）
    },
    prefetchProfile: 'fileSystem',
    maxCacheSize: 4 * 1024 * 1024,
    handleUnhandledError: () => {},
  });
}
function input(core: typeof Core, p: ProbePlayer, signal: AbortSignal): Core.Input {
  const inp = new core.Input({ source: source(core, p, signal), formats: core.ALL_FORMATS });
  signal.addEventListener('abort', () => inp.dispose(), { once: true });
  return inp;
}

async function probe(p: ProbePlayer, signal: AbortSignal): Promise<string | null> {
  try {
    const core = await loadCore();
    if (signal.aborted) return null;
    const inp = input(core, p, signal);
    try {
      const track = await withTimeout(inp.getPrimaryAudioTrack(), limits.read);
      return track ? ((await track.getCodec()) ?? UNKNOWN) : NO_AUDIO;
    } finally {
      inp.dispose();
    }
  } catch {
    return null; // 读不出、超时、容器不认识：当作无需兜底，不记录
  }
}
async function prepare(codec: FallbackCodec, signal: AbortSignal): Promise<Prepared | null> {
  try {
    const core = await loadCore();
    if (signal.aborted) return null;
    if (!registered.has(codec) && (await core.canDecodeAudio(codec))) return null; // 本机能直接解
    await register(codec);
    return signal.aborted ? null : { core };
  } catch {
    return null; // 离线且没缓存过解码模块等：静默退回
  }
}
async function open(
  p: ProbePlayer,
  prepared: unknown,
  hooks: EngineHooks,
  signal: AbortSignal,
): Promise<FixEngine | null> {
  const { core } = prepared as Prepared;
  const inp = input(core, p, signal);
  try {
    const track = await withTimeout(inp.getPrimaryAudioTrack(), limits.read);
    if (!track || !(await track.canDecode()) || signal.aborted) throw Error('no decodable audio');
    return createEngine({ sink: new core.AudioBufferSink(track), dispose: () => inp.dispose(), hooks });
  } catch {
    inp.dispose();
    return null;
  }
}

/** 兜底控制（audiofix.ts）的真实依赖；save / gain / muted 由 media.ts 补上。 */
export const audioIo = { probe, prepare, open } satisfies Pick<FixDeps<ProbePlayer>, 'probe' | 'prepare' | 'open'>;
