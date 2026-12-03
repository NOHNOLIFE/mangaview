// 老音轨兜底（AC-3 / E-AC-3 / DTS）的判定规则：纯函数，不碰 DOM，可在 Node 里单测。流程与实现在 media/audiofix.ts。
// - 只看视频页、常见容器（MKV / MP4 / M4V / MOV，按扩展名与 MIME 过滤，WebM 等直接跳过）：其余格式不探测、不加载任何模块。
// - 页记录 page.ac（@derived）：`${文件 stamp}=${主音轨编码名}`，编码名是 Mediabunny 的名字（'aac'、'opus'、'ac3'、'eac3'、'dts'…），
//   没有音轨记 NO_AUDIO，读不出编码记 UNKNOWN；stamp（大小 + 修改时间，沿用 page.bad 的记法）不变就不再探测，文件变了即失效。
//   记的是编码名而不是「要不要兜底」的结论：是否需要兜底每次挂源时由编码名与本机的解码能力现算（needsFallback）。
// - 能兜底的编码只有 FALLBACK_CODECS（有对应的 WASM 解码器）；其余编码（含浏览器本来就能解的）一律不加载解码模块。
export const FALLBACK_CODECS = ['ac3', 'eac3', 'dts'] as const;
export type FallbackCodec = (typeof FALLBACK_CODECS)[number];
/** 容器里没有音轨。 */
export const NO_AUDIO = 'none';
/** 有音轨但认不出编码。 */
export const UNKNOWN = 'unknown';

const SNIFF = /\.(?:mkv|mp4|m4v|mov)$/i;
/** 值得探测音轨的文件：常见容器的扩展名，且 MIME（有的话）不是 WebM。 */
export const sniffable = (name: string, mime?: string): boolean => SNIFF.test(name) && !/webm/i.test(mime ?? '');

const TOKEN = /^[a-z0-9-]+$/;
/** 页记录的值：`${stamp}=${codec}`。 */
export const acRecord = (stamp: string, codec: string): string => stamp + '=' + codec;
/** 页记录里 stamp 与给定的一致时的编码名；没有记录、文件变了（stamp 不同）或记录损坏为 null（需要探测）。 */
export function recordedCodec(ac: unknown, stamp: string | null | undefined): string | null {
  if (typeof ac !== 'string' || !stamp) return null;
  const at = ac.lastIndexOf('=');
  if (at < 1 || ac.slice(0, at) !== stamp) return null;
  const codec = ac.slice(at + 1);
  return TOKEN.test(codec) ? codec : null;
}
export const isFallbackCodec = (codec: string | null | undefined): codec is FallbackCodec =>
  !!codec && (FALLBACK_CODECS as readonly string[]).includes(codec);

/** 每次挂源时的第一步：'skip' 什么都不做（无音轨、浏览器能解的常见编码、认不出）、'probe' 还没探测过、'prepare' 是兜底候选（预加载解码器）。 */
export function firstStep(codec: string | null): 'skip' | 'probe' | 'prepare' {
  if (codec === null) return 'probe';
  return isFallbackCodec(codec) ? 'prepare' : 'skip';
}
/** 兜底候选的编码在本机能不能直接解（Mediabunny 的 canDecodeAudio，即 WebCodecs）：能就不兜底。 */
export const needsFallback = (codec: string | null, decodable: boolean): boolean =>
  isFallbackCodec(codec) && !decodable;
