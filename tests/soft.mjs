// 断言失败不中止（node tests/run.mjs … --soft 时经 --import 预先载入）：把 node:assert/strict 的各个断言方法包一层，
// 失败时打印「SOFT FAIL n: 信息 + 测试文件里的位置」并继续往下跑，进程结束时有失败则退出码为 1。
// 用来一次看全一个文件里失败的断言（例如排版变了一处、几十条断言跟着失败）；非断言的异常照常中止。最终确认时不用它。
import assert from 'node:assert/strict';
let fails = 0;
for (const k of Object.keys(assert)) {
  const f = assert[k];
  if (typeof f !== 'function' || k === 'AssertionError' || k === 'strict' || k === 'CallTracker') continue;
  assert[k] = (...a) => {
    let r;
    try {
      r = f(...a);
    } catch (e) {
      if (e?.code !== 'ERR_ASSERTION') throw e;
      return report(e);
    }
    return typeof r?.then === 'function'
      ? r.catch((e) => (e?.code === 'ERR_ASSERTION' ? report(e) : Promise.reject(e)))
      : r;
  };
}
function report(e) {
  const where = e.stack?.split('\n').find((l) => /tests[\\/][^)]*\.mjs/.test(l) && !l.includes('soft.mjs'));
  console.log(
    'SOFT FAIL ' +
      ++fails +
      ': ' +
      String(e.message).split('\n').slice(0, 8).join('\n') +
      (where ? '\n  ' + where.trim() : ''),
  );
}
process.on('exit', (code) => {
  if (!fails) return;
  console.log('SOFT: ' + fails + ' assertion(s) failed');
  if (!code) process.exitCode = 1;
});
