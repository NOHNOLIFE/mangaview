// 已保存的文件夹 / 文件句柄的限时访问（timed）、失效探测（probe）与卡住判定（isStuck / isDead）。不依赖书目记录。
// 已保存的句柄可能整体失效：浏览器对它的操作挂起，既不返回也不报错（重新选择同一个文件夹得到的新句柄却正常）。
// 对已保存句柄的操作一律限时；超时的句柄记为卡住，一段时间内直接按“找不到”处理、不再等待（刷新时记为缺失，可用恢复或重新拖入接回原记录）。
// 第一次超时前留足机械硬盘唤醒的时间；出现过卡住之后，其余句柄多半同因，缩短等待。
export const limits = { first: 20000, next: 3000, retry: 60000, probe: 3000 };
const stuck = new WeakMap(),
  dead = new WeakSet();
let stalled = false;
// 失效（dead）与读得慢要分开：queryPermission 不碰磁盘，正常时立即返回，它都不返回才算句柄失效，本次会话内不再重试；
// 读文件、列目录超时可能只是硬盘慢或没唤醒，只在一段时间内按找不到处理（stuck）。
export const isDead = (h) => !!h && dead.has(h);
export const isStuck = (h) => !!h && (dead.has(h) || performance.now() - (stuck.get(h) ?? -Infinity) < limits.retry);
export function timed(h, fn) {
  if (isStuck(h)) return Promise.reject(new DOMException('', 'TimeoutError'));
  let t;
  return Promise.race([
    fn(),
    new Promise((_, no) => {
      t = setTimeout(
        () => {
          stuck.set(h, performance.now());
          stalled = true;
          no(new DOMException('', 'TimeoutError'));
        },
        stalled ? limits.next : limits.first,
      );
    }),
  ]).finally(() => clearTimeout(t));
}
// queryPermission 不碰磁盘：并行探测一批已保存的句柄，把卡住的一次标出，之后的刷新、读图不必逐个等待。
export async function probe(hs, files = []) {
  const ask = (list) =>
    Promise.all(
      [...new Set(list)]
        .filter((h) => h?.queryPermission && !dead.has(h))
        .map((h) => {
          let t;
          return Promise.race([
            h.queryPermission({ mode: 'read' }),
            new Promise((r) => {
              t = setTimeout(() => {
                dead.add(h);
                stalled = true;
                r();
              }, limits.probe);
            }),
          ])
            .catch(() => {})
            .finally(() => clearTimeout(t));
        }),
    );
  // 散图的文件句柄可能有上千个：先抽查几个，全部失效才逐个标记（同因，一起超时，不多花时间）。
  const step = Math.max(1, Math.floor(files.length / 8)),
    sample = files.filter((_, i) => i % step === 0).slice(0, 8);
  await ask([...hs, ...sample]);
  if (sample.length && sample.every(isDead)) await ask(files);
}
// 是否同一个文件夹 / 文件：都有 isSameEntry 的用它（经 timed 限时，卡住按不同处理）。
export const sameEntry = async (a, b) =>
  a === b || (!!a.isSameEntry && (await timed(a, () => a.isSameEntry(b)).catch(() => false)));
