// 全机共用的浏览器名额：同一台机器上所有 tests/run.mjs 进程（不同的 worktree、不同的代理）合计至多同时跑 max 个浏览器测试，
// 多个代理同时各跑各的相关测试时不会把机器压到成批超时。名额是临时目录下的锁文件（内容为持有它的进程号），
// 持有者已经退出的锁（被强行结束的测试进程留下的）会被回收。
import { open, readFile, stat, unlink, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const dir = join(tmpdir(), 'mv-test-slots');
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
// 这个锁文件能不能回收：持有者的进程已不在；刚建出来还没写进程号的（另一个进程正在占它）不算。
async function stale(file) {
  const pid = Number(await readFile(file, 'utf8').catch(() => ''));
  if (pid) return !alive(pid);
  const s = await stat(file).catch(() => null);
  return !!s && Date.now() - s.mtimeMs > 5000;
}
// 等到一个名额，返回释放它的函数。
export async function slot(max) {
  await mkdir(dir, { recursive: true });
  for (;;) {
    for (let i = 0; i < max; i++) {
      const file = join(dir, i + '.lock');
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const fh = await open(file, 'wx');
          await fh.write(String(process.pid));
          await fh.close();
          return () => unlink(file).catch(() => {});
        } catch (e) {
          if (e.code !== 'EEXIST' && e.code !== 'EPERM' && e.code !== 'EBUSY') throw e;
          if (attempt || !(await stale(file))) break;
          await unlink(file).catch(() => {});
        }
      }
    }
    await delay(150 + Math.random() * 200);
  }
}
