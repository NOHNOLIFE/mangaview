// 统一的测试入口（无依赖）：
//   node tests/run.mjs                                  只跑核心测试（tests/core/*.test.mjs）
//   node tests/run.mjs "<浏览器路径>" [名称…] [选项]      先构建（npm run build:test）、跑核心测试，再并行跑浏览器测试（tests/browser.mjs 与 tests/*.browser.mjs），
//                                                       给了名称时只跑文件名包含其中任一名称的浏览器测试
// 选项：
//   --jobs=N   同时最多 N 个浏览器测试（默认为逻辑核数的一半、至多 8，也可用环境变量 MV_JOBS；--jobs=1 即串行）。
//   --failed   只重跑至今还没通过的文件（失败记录在 tests/.last/results.json，跑通一个去掉一个；没有记录时只跑核心测试）。
//              改完失败的测试用它复查，不必再跑全量。
//   --soft     断言失败不中止（tests/soft.mjs）：一次运行列出一个文件里全部失败的断言（「SOFT FAIL n: …」），有失败时该文件仍算失败。
//              排查「一处改动让很多断言一起失败」时用；最终确认不带它。
//   --verbose  把每个文件的完整输出打印到终端（默认只打印结果行与失败的片段）。
// 输出（默认精简，几十行以内，不必重定向）：每个文件结束时一行「ok / FAILED 名称 用时」，失败的另附它输出的结尾（断言信息与堆栈）；
// 完整输出一律写进 tests/.last/log.txt（含各文件的 PASS 说明），结果写进 tests/.last/results.json（通过 / 失败 / 重试 / 用时）。
// 并行：每个测试用自己的临时配置、端口，互不相干；每个浏览器测试开跑前先取一个全机共用的名额（tests/slots.mjs，
// 个数同 --jobs 的默认值，可用环境变量 MV_SLOTS 改）：几个代理在各自的 worktree 里同时跑测试时，全机的浏览器总数仍不超过它。按上次记录的用时从长到短开跑（tests/.last/times.json，没有记录的排最前），
// 慢文件不会落在最后单独拖长总用时。量性能的测试（SOLO）在其余都跑完之后单独跑；失败的最后逐个单独重跑一次（排除并行时偶发的时序超时）。
// 最后列出失败清单、重试过的文件、最慢的几个文件和总用时，有失败时退出码为 1。测试里的浏览器一律静音启动（tests/chrome.mjs）。
import { spawn, spawnSync } from 'node:child_process';
import { readdir, stat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';
import { slot } from './slots.mjs';
const root = fileURLToPath(new URL('../', import.meta.url)),
  lastDir = new URL('./.last/', import.meta.url);
const argv = process.argv.slice(2),
  flags = argv.filter((a) => a.startsWith('--')),
  [browser, ...names] = argv.filter((a) => !a.startsWith('--'));
const has = (f) => flags.includes(f),
  VERBOSE = has('--verbose'),
  SOFT = has('--soft'),
  ONLY_FAILED = has('--failed');
const known = ['--verbose', '--soft', '--failed'],
  unknown = flags.filter((f) => !known.includes(f) && !f.startsWith('--jobs='));
const USAGE =
  'Usage: node tests/run.mjs ["<chrome-or-edge-executable>" [name...] [--jobs=N] [--failed] [--soft] [--verbose]]';
if (unknown.length) {
  console.error('Unknown option: ' + unknown.join(' ') + '\n' + USAGE);
  process.exit(2);
}
const jobsArg = flags.find((a) => a.startsWith('--jobs='))?.slice(7) ?? process.env.MV_JOBS,
  AUTO = Math.max(2, Math.min(8, Math.floor(availableParallelism() / 2))),
  JOBS = Math.max(1, Math.floor(Number(jobsArg)) || AUTO),
  SLOTS = Math.max(1, Math.floor(Number(process.env.MV_SLOTS)) || AUTO);
if (
  browser &&
  !(await stat(browser).then(
    (s) => s.isFile(),
    () => false,
  ))
) {
  console.error('Browser not found: ' + browser + '\n' + USAGE);
  process.exit(2);
}
// 浏览器测试服务的是构建产物 build/（tests/harness.mjs）：开跑前先构建一次（mode=test：不压缩、保留 src/….ts 的文件名，见 vite.config.ts）。
// 环境变量 MV_SKIP_BUILD=1 跳过（刚构建过、或有意拿 npm run build 的正式产物来测）。
if (browser && !process.env.MV_SKIP_BUILD) {
  const t0 = Date.now(),
    r = spawnSync(
      process.execPath,
      ['node_modules/vite/bin/vite.js', 'build', '--mode', 'test', '--logLevel', 'warn'],
      {
        cwd: root,
        encoding: 'utf8',
      },
    );
  if (r.status !== 0) {
    console.error('Build failed (run npm install first?):\n' + (r.stdout + r.stderr).trim());
    process.exit(2);
  }
  console.log('Built build/ (mode=test) in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
}
const LIMIT = 10 * 60 * 1000; // 单个测试文件的时限
const SOLO = ['readinglist'];
const TAIL_LINES = 40,
  TAIL_CHARS = 4000; // 失败时附在结果行后面的输出片段的上限
const secs = (ms) => (ms / 1000).toFixed(1) + ' s';
const short = (f) => f.replace('.browser.mjs', '');
const readJson = (name, fallback) =>
  readFile(new URL(name, lastDir), 'utf8').then(
    (s) => JSON.parse(s),
    () => fallback,
  );
await mkdir(lastDir, { recursive: true });
const before = await readJson('results.json', null),
  durations = await readJson('times.json', {}),
  log = [];
// 失败的片段：从第一处报错（断言、异常、超时）起到结尾，过长时只留结尾。
function excerpt(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()),
    at = lines.findIndex((l) => /SOFT FAIL|AssertionError|Error[:\s[]|Timed out|timed out|✖/.test(l));
  let part = lines.slice(at < 0 ? -TAIL_LINES : at);
  if (part.length > TAIL_LINES) part = [...part.slice(0, 12), '  …', ...part.slice(12 - TAIL_LINES)];
  const out = part.join('\n');
  return out.length > TAIL_CHARS ? out.slice(0, 1200) + '\n  …\n' + out.slice(1200 - TAIL_CHARS) : out;
}
// 跑一个测试进程：输出攒起来，结束时写进完整日志，终端只打印结果行（失败时附片段）。→ {ok, ms}
function run(args, label, { core = false, brief = false } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now(),
      out = [];
    const child = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => out.push(d));
    let done = false;
    const finish = (ok, note = '') => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const ms = Date.now() - t0;
      const text = (Buffer.concat(out).toString().trimEnd() + (note ? '\n' + note : '')).trimEnd();
      log.push('=== ' + label + ' — ' + (ok ? 'ok' : 'FAILED') + ', ' + secs(ms) + ' ===\n' + text + '\n');
      let line = (ok ? 'ok      ' : 'FAILED  ') + label + '  ' + secs(ms);
      // 核心测试通过时附统计行。
      if (core && ok)
        line +=
          '  (' +
          text
            .split('\n')
            .filter((l) => /^ℹ (tests|pass|fail) /.test(l))
            .map((l) => l.slice(2))
            .join(', ') +
          ')';
      console.log(line);
      if (VERBOSE && text) console.log(text + '\n');
      else if (!ok && text) {
        // 之后还要单独重跑的（brief）先只给第一行原因，重跑仍失败再给完整片段。
        const part = excerpt(text);
        console.log((brief ? part.split('\n')[0] + '  (will retry alone)' : part).replace(/^/gm, '    '));
      }
      resolve({ ok, ms });
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(false, label + ': timed out after ' + LIMIT / 1000 + ' s');
    }, LIMIT);
    child.on('exit', (code) => finish(code === 0));
    child.on('error', (e) => finish(false, String(e)));
  });
}
const started = Date.now(),
  passed = [],
  failed = [],
  retried = [],
  times = [];
((await run(['--test', 'tests/core/*.test.mjs'], 'core', { core: true })).ok ? passed : failed).push('core');
if (browser) {
  const wanted = ONLY_FAILED ? (before?.failed ?? []).filter((f) => f !== 'core') : null;
  const all = (await readdir(new URL('./', import.meta.url)))
    .filter((f) => f === 'browser.mjs' || f.endsWith('.browser.mjs'))
    .sort();
  const files = all
    .filter((f) => (wanted ? wanted.includes(f) : true))
    .filter((f) => !names.length || names.some((n) => f.includes(n)))
    .sort((a, b) => (durations[b] ?? Infinity) - (durations[a] ?? Infinity) || a.localeCompare(b));
  if (ONLY_FAILED)
    console.log(
      before ? 'Re-running the ' + files.length + ' file(s) that failed last time' : 'No previous run recorded',
    );
  console.log('Browser tests: ' + files.length + ' file(s), ' + Math.min(JOBS, files.length || 1) + ' at a time');
  const pre = SOFT ? ['--import', './tests/soft.mjs'] : [];
  // SOLO 里的文件量的是性能（帧时间），并行时会被别的浏览器拖慢：其余都跑完之后单独跑。
  const queue = files.filter((f) => !SOLO.includes(short(f))),
    alone = files.filter((f) => !queue.includes(f)),
    again = [];
  // 一个浏览器测试：占一个全机名额再跑（等名额的时间不计入它的用时与时限）。
  const browserRun = async (args, label, opts) => {
    const release = await slot(SLOTS);
    try {
      return await run(args, label, opts);
    } finally {
      await release();
    }
  };
  const one = async (f) => {
    const r = await browserRun([...pre, 'tests/' + f, browser], f, { brief: files.length > 1 });
    times.push([f, r.ms]);
    if (r.ok) {
      passed.push(f);
      durations[f] = r.ms;
    } else again.push(f);
  };
  await Promise.all(
    Array.from({ length: Math.min(JOBS, queue.length) }, async () => {
      for (let f; (f = queue.shift());) await one(f);
    }),
  );
  for (const f of alone) await one(f);
  // 只跑一个文件时它本来就是单独跑的，不再重跑。
  for (const f of again) {
    if (files.length === 1) {
      failed.push(f);
      continue;
    }
    retried.push(f);
    const r = await browserRun([...pre, 'tests/' + f, browser], f + ' (retry, alone)');
    (r.ok ? passed : failed).push(f);
    if (r.ok) durations[f] = r.ms;
  }
}
const total = Date.now() - started;
// 这次没跑到的文件保留上次的失败记录（--failed 重跑的是「至今还没通过的」，中间单跑别的文件不会把清单冲掉）。
const ran = new Set([...passed, ...failed]),
  carried = (before?.failed ?? []).filter((f) => !ran.has(f));
console.log('\nPassed: ' + passed.length + (passed.length <= 12 ? ' (' + (passed.sort().join(', ') || '-') + ')' : ''));
console.log('Failed (' + failed.length + '): ' + (failed.sort().join(', ') || '-'));
if (retried.length) console.log('Retried alone: ' + retried.join(', '));
if (carried.length) console.log('Not run now, failed earlier (--failed re-runs them): ' + carried.join(', '));
if (times.length > 1)
  console.log(
    'Slowest: ' +
      times
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([f, ms]) => short(f) + ' ' + secs(ms))
        .join(', '),
  );
console.log('Total: ' + secs(total));
console.log('Full log: tests/.last/log.txt');
if (!browser) console.log('Browser tests skipped: ' + USAGE.slice(7));
await writeFile(new URL('log.txt', lastDir), log.join('\n'));
await writeFile(new URL('times.json', lastDir), JSON.stringify(durations, null, 1));
await writeFile(
  new URL('results.json', lastDir),
  JSON.stringify(
    {
      at: new Date().toISOString(),
      args: argv.slice(1),
      jobs: JOBS,
      totalMs: total,
      passed,
      failed: [...failed, ...carried],
      now: failed,
      retried,
    },
    null,
    1,
  ),
);
process.exit(failed.length ? 1 : 0);
