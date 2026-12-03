// 老音轨兜底（AC-3 / E-AC-3 / DTS）测试用的微型素材：用本机的 ffmpeg 现场生成到临时目录（几十 KB，画面 64x48 的测试图案，声音是按时间升调的啁啾：
// 瞬时频率 200 + 200 t Hz，所以任何时刻的音高都能反推出媒体时间，用来核对声音与画面的同步），不使用任何真实文件，也不入库。
// 没有 ffmpeg（环境变量 MV_FFMPEG 可指定路径）时 makeFixtures 返回 null，相关测试应跳过并说明（端到端部分改为人工验收）。
// makeFixtures() → Map<文件名, Buffer> | null：
//   ac3.mkv / eac3.mkv / dts.mkv（VP8 + 对应音轨）、ac3.mp4（VP9 + AC-3，moov 在文件末尾）、aac.mp4（VP9 + AAC）、opus.mkv、none.mkv（无音轨）、plain.webm（WebM）。
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ffmpeg = process.env.MV_FFMPEG || 'ffmpeg';
export const hasFfmpeg = () => spawnSync(ffmpeg, ['-version'], { stdio: 'ignore' }).status === 0;

const CHIRP = (seconds) => 'aevalsrc=0.3*sin(2*PI*(200+100*t)*t):s=48000:d=' + seconds;
const VIDEO = (seconds) => ['-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=10:duration=' + seconds];
const VP8 = ['-c:v', 'libvpx', '-b:v', '15k', '-g', '10'];
const VP9 = ['-c:v', 'libvpx-vp9', '-b:v', '15k', '-g', '10'];
const spec = {
  'ac3.mkv': { s: 6, v: VP8, a: ['-c:a', 'ac3', '-b:a', '32k'] },
  'eac3.mkv': { s: 6, v: VP8, a: ['-c:a', 'eac3', '-b:a', '32k'] },
  'dts.mkv': { s: 3, v: VP8, a: ['-strict', '-2', '-c:a', 'dca', '-b:a', '192k'] },
  'ac3.mp4': { s: 6, v: VP9, a: ['-c:a', 'ac3', '-b:a', '32k'] },
  'aac.mp4': { s: 6, v: VP9, a: ['-c:a', 'aac', '-b:a', '16k'] },
  'opus.mkv': { s: 6, v: VP8, a: ['-c:a', 'libopus', '-b:a', '16k'] },
  'plain.webm': { s: 6, v: VP8, a: ['-c:a', 'libopus', '-b:a', '16k'] },
  'none.mkv': { s: 6, v: VP8, a: null },
};

export async function makeFixtures(names = Object.keys(spec)) {
  if (!hasFfmpeg()) return null;
  const dir = await mkdtemp(join(process.env.MV_TEST_TEMP || tmpdir(), 'mv-audiofix-'));
  const out = new Map();
  try {
    for (const name of names) {
      const { s, v, a } = spec[name],
        args = ['-hide_banner', '-loglevel', 'error', '-y', ...VIDEO(s)];
      if (a) args.push('-f', 'lavfi', '-i', CHIRP(s), '-ac', '1');
      args.push(...v, ...(a ?? ['-an']), '-t', String(s), join(dir, name));
      const r = spawnSync(ffmpeg, args, { encoding: 'utf8' });
      if (r.status !== 0) throw Error('ffmpeg failed for ' + name + ': ' + r.stderr);
      out.set(name, await readFile(join(dir, name)));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return out;
}
