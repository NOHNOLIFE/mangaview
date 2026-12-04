// 启动 local_run.bat 的 vite preview 前的清理：
// - Vite 8.4 的 vite:command-lock 在发现同项目仍有 preview 进程（或进程被强关后遗留的锁）时会拒绝启动；
// - 这里只停掉确认属于本项目的旧 vite preview 进程、清掉失效锁文件，绝不误杀其他程序；
// - 若 127.0.0.1:4173 被其他程序占用，直接给出明确提示。
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface LockRecord {
  command?: unknown;
  root?: unknown;
  pid?: unknown;
  startTime?: unknown;
}

export interface PortOwner {
  pid: number;
  name: string;
  cmd: string;
}

export interface PrepareDeps {
  platform: NodeJS.Platform;
  selfPid: number;
  isAlive(pid: number): boolean;
  getStartTime(pid: number): Promise<string | undefined>;
  getProcessInfo(pid: number): Promise<PortOwner | undefined>;
  getPortOwner(host: string, port: number): Promise<PortOwner | undefined>;
  isPortFree(host: string, port: number): Promise<boolean>;
  killProcess(pid: number): 'killed' | 'missing' | 'denied';
  sleep(ms: number): Promise<void>;
  log(msg: string): void;
  error(msg: string): void;
}

export interface PrepareOptions {
  root: string;
  lockDir?: string;
  host?: string;
  port?: number;
  waitMs?: number;
  pollMs?: number;
  deps?: Partial<PrepareDeps>;
}

export function normalizeRoot(p: string, platform: NodeJS.Platform = process.platform): string {
  let out = p.replaceAll('\\', '/');
  if (out.length > 1 && !/^[a-zA-Z]:\/$/.test(out)) out = out.replace(/\/+$/, '');
  return platform === 'win32' ? out.toLowerCase() : out;
}

export function sameRoot(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  return normalizeRoot(a, platform) === normalizeRoot(b, platform);
}

export function isProjectPreviewCommand(
  owner: PortOwner,
  root: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!/^node(?:\.exe)?$/i.test(owner.name.trim())) return false;
  const cmd = owner.cmd.replaceAll('\\', '/');
  const normCmd = platform === 'win32' ? cmd.toLowerCase() : cmd;
  const needle = normalizeRoot(root, platform) + '/node_modules/vite/';
  return normCmd.includes(needle) && /(?:^|\s)preview(?:\s|$)/i.test(cmd);
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

function killProcess(pid: number): 'killed' | 'missing' | 'denied' {
  try {
    process.kill(pid, 'SIGTERM');
    return 'killed';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return 'missing';
    return 'denied';
  }
}

async function runPowerShell(command: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
      { timeout: 5000, windowsHide: true },
    );
    const trimmed = stdout.trim();
    return trimmed || undefined;
  } catch {
    return undefined;
  }
}

async function getWindowsStartTime(pid: number): Promise<string | undefined> {
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  const ticks = await runPowerShell(`(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`);
  return ticks && /^\d+$/.test(ticks) ? `win32:${ticks}` : undefined;
}

function parseOwnerJson(raw: string | undefined): PortOwner | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<PortOwner>;
    if (typeof parsed.pid === 'number' && Number.isInteger(parsed.pid) && parsed.pid > 0) {
      return {
        pid: parsed.pid,
        name: typeof parsed.name === 'string' ? parsed.name : '',
        cmd: typeof parsed.cmd === 'string' ? parsed.cmd : '',
      };
    }
  } catch {
    // ignore malformed output
  }
  return undefined;
}

async function getWindowsProcessInfo(pid: number): Promise<PortOwner | undefined> {
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  const raw = await runPowerShell(
    `$p = Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}' -ErrorAction SilentlyContinue; ` +
      `if ($p) { [PSCustomObject]@{ pid = [int]$p.ProcessId; name = [string]$p.Name; cmd = [string]$p.CommandLine } | ConvertTo-Json -Compress }`,
  );
  return parseOwnerJson(raw);
}

async function getWindowsPortOwner(host: string, port: number): Promise<PortOwner | undefined> {
  if (!/^[\d.]+$/.test(host) || !Number.isInteger(port) || port <= 0) return undefined;
  const raw = await runPowerShell(
    `$c = Get-NetTCPConnection -LocalAddress '${host}' -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; ` +
      `if ($c) { $p = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + [int]$c.OwningProcess) -ErrorAction SilentlyContinue; ` +
      `if ($p) { [PSCustomObject]@{ pid = [int]$p.ProcessId; name = [string]$p.Name; cmd = [string]$p.CommandLine } | ConvertTo-Json -Compress } ` +
      `else { [PSCustomObject]@{ pid = [int]$c.OwningProcess; name = ''; cmd = '' } | ConvertTo-Json -Compress } }`,
  );
  return parseOwnerJson(raw);
}

function checkPortFree(host: string, port: number): Promise<boolean> {
  return new Promise((done) => {
    const srv = createServer();
    srv.once('error', () => done(false));
    srv.listen({ host, port, exclusive: true }, () => {
      srv.close(() => done(true));
    });
  });
}

function defaultDeps(): PrepareDeps {
  return {
    platform: process.platform,
    selfPid: process.pid,
    isAlive: isProcessAlive,
    getStartTime: (pid) => (process.platform === 'win32' ? getWindowsStartTime(pid) : Promise.resolve(undefined)),
    getProcessInfo: (pid) => (process.platform === 'win32' ? getWindowsProcessInfo(pid) : Promise.resolve(undefined)),
    getPortOwner: (host, port) =>
      process.platform === 'win32' ? getWindowsPortOwner(host, port) : Promise.resolve(undefined),
    isPortFree: checkPortFree,
    killProcess,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    log: (msg) => console.log(msg),
    error: (msg) => console.error(msg),
  };
}

function removeFile(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // ignore
  }
}

async function waitUntil(check: () => Promise<boolean> | boolean, waitMs: number, pollMs: number, sleep: (ms: number) => Promise<void>): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  while (true) {
    if (await check()) return true;
    if (Date.now() >= deadline) return false;
    await sleep(pollMs);
  }
}

function isValidPreviewLock(value: unknown, root: string, selfPid: number, platform: NodeJS.Platform): value is {
  pid: number;
  startTime?: string;
} {
  if (!value || typeof value !== 'object') return false;
  const r = value as LockRecord;
  return (
    r.command === 'preview' &&
    typeof r.root === 'string' &&
    sameRoot(r.root, root, platform) &&
    typeof r.pid === 'number' &&
    Number.isInteger(r.pid) &&
    r.pid > 0 &&
    r.pid !== selfPid &&
    (r.startTime === undefined || (typeof r.startTime === 'string' && r.startTime.length > 0))
  );
}

export async function preparePreview(options: PrepareOptions): Promise<boolean> {
  const root = resolve(options.root);
  const lockDir = options.lockDir ?? resolve(root, 'node_modules', '.vite', 'lock');
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4173;
  const waitMs = options.waitMs ?? 3000;
  const pollMs = options.pollMs ?? 100;
  const deps: PrepareDeps = { ...defaultDeps(), ...options.deps };

  const stopPid = async (pid: number): Promise<boolean> => {
    deps.log(`Stopping previous MangaView preview server (PID ${pid})...`);
    const res = deps.killProcess(pid);
    if (res === 'denied') {
      deps.error(`Could not stop previous MangaView preview server (PID ${pid}). Close its window and try again.`);
      return false;
    }
    if (res === 'killed') {
      const exited = await waitUntil(() => !deps.isAlive(pid), waitMs, pollMs, deps.sleep);
      if (!exited) {
        deps.error(`Previous MangaView preview server (PID ${pid}) did not exit in time. Close its window and try again.`);
        return false;
      }
    }
    return true;
  };

  let lockFiles: string[] = [];
  try {
    lockFiles = readdirSync(lockDir).filter((f) => f.endsWith('.json'));
  } catch {
    lockFiles = [];
  }

  const unresolvedLocks: string[] = [];
  let stoppedAny = false;

  for (const file of lockFiles) {
    const lockPath = resolve(lockDir, file);
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(lockPath, 'utf8'));
    } catch {
      continue;
    }
    if (!isValidPreviewLock(parsed, root, deps.selfPid, deps.platform)) continue;

    if (!deps.isAlive(parsed.pid)) {
      removeFile(lockPath);
      continue;
    }

    let isSamePreview = false;
    let confirmedDifferent = false;

    if (parsed.startTime) {
      const actual = await deps.getStartTime(parsed.pid);
      if (actual) {
        if (actual === parsed.startTime) isSamePreview = true;
        else confirmedDifferent = true;
      } else if (!deps.isAlive(parsed.pid)) {
        removeFile(lockPath);
        continue;
      }
    } else {
      const info = await deps.getProcessInfo(parsed.pid);
      if (info) {
        if (isProjectPreviewCommand(info, root, deps.platform)) isSamePreview = true;
        else confirmedDifferent = true;
      } else if (!deps.isAlive(parsed.pid)) {
        removeFile(lockPath);
        continue;
      }
    }

    if (confirmedDifferent) {
      // PID 已被其他进程复用，只清掉过期的锁文件，不碰该进程。
      removeFile(lockPath);
      continue;
    }

    if (isSamePreview) {
      if (!(await stopPid(parsed.pid))) return false;
      removeFile(lockPath);
      stoppedAny = true;
      continue;
    }

    unresolvedLocks.push(lockPath);
  }

  let portFree = stoppedAny
    ? await waitUntil(() => deps.isPortFree(host, port), waitMs, pollMs, deps.sleep)
    : await deps.isPortFree(host, port);

  if (portFree) {
    // 端口空闲说明无法校验的锁（例如 PID 被高权限系统进程复用）必然过期，安全清理。
    for (const lockPath of unresolvedLocks) removeFile(lockPath);
    return true;
  }

  // 端口仍被占用：排查是否为未留锁的本项目旧 preview 进程。
  const owner = await deps.getPortOwner(host, port);
  if (owner && owner.pid !== deps.selfPid && isProjectPreviewCommand(owner, root, deps.platform)) {
    if (!(await stopPid(owner.pid))) return false;
    portFree = await waitUntil(() => deps.isPortFree(host, port), waitMs, pollMs, deps.sleep);
    if (portFree) {
      for (const lockPath of unresolvedLocks) removeFile(lockPath);
      return true;
    }
  }

  const who = owner
    ? owner.name
      ? ` (PID ${owner.pid}, ${owner.name})`
      : ` (PID ${owner.pid})`
    : '';
  deps.error(`Port ${port} is already in use by another process${who}. Close it and run local_run.bat again.`);
  return false;
}

const isEntry =
  Boolean(process.argv[1]) && sameRoot(resolve(process.argv[1]), fileURLToPath(import.meta.url));
if (isEntry) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const ok = await preparePreview({ root });
  if (!ok) process.exit(1);
}
