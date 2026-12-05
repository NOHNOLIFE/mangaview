// 压力测试的共用工具（tests/stress/*.mjs）。压力测试只量数据、不设通过门槛，文件名不是 *.browser.mjs，不进 tests/run.mjs 的全量。
// 只用测试自己生成的临时数据（开发文档 {HiBako_H}/pwa/docs/rules/principles.md 的红线）：独立的临时配置目录 + OPFS 里现场生成的文件 + 直接写进 IndexedDB 的合成记录。
// 用法：node tests/stress/<场景>.mjs "<浏览器路径>" [--键=值 …] [--out=结果.json]
//   import { stress, num } from './util.mjs';
//   await stress('lib', async ({ js, cdp, until, startup, heap, procMem, row }) => { … row('书架', '打开', 123, 'ms'); });
// 传给场景的工具（另含 tests/harness.mjs 的 js、cdp、wait、delay、key、tap 等）：
//   until(check, 说明, 毫秒上限=600000)：轮询到真值（大规模数据下比 harness 的 wait 等得久）；
//   startup()：重新载入页面，返回 {started}：从导航开始到 ctx.started 的毫秒数（含读出全部书目）；
//   heap()：强制回收后 {heapMB, nodes, listeners}（JS 堆、DOM 节点数、事件监听数）；
//   procMem()：本测试浏览器全部进程的 {procs, workingMB, privateMB}（按临时配置目录名筛选进程，仅 Windows，取不到为 null）；
//   row(场景, 指标, 值, 单位, 备注)：记一行结果，结束时打印成表（给了 --out 时另存 JSON）。
// 页面里的 window.mvStress（每次载入自动注入）：
//   frames(fn) → 运行 await fn() 期间的帧间隔统计 {ms, frames, p50, p95, max, over50, over100, longTasks, longMax, out}；
//   scroll(元素, {steps, step}) → 每帧滚动 step 像素、共 steps 帧的帧间隔统计；
//   putAll('books', 记录数组) / putAll('thumbs', [{key, value}])：分批直接写进应用的 IndexedDB（不发写入通知，写完要重新载入）；
//   picture(宽, 高, 序号) → 带色块与数字的 WebP Blob（当封面、缩略图用，大小接近真实的小图）；
//   idle() → 等一帧加一次空闲回调。
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { browserTest } from '../harness.mjs';

export const args = Object.fromEntries(
  process.argv
    .slice(3)
    .filter((a) => a.startsWith('--'))
    .map((a) => {
      const i = a.indexOf('=');
      return i < 0 ? [a.slice(2), 'true'] : [a.slice(2, i), a.slice(i + 1)];
    }),
);
export const num = (key, fallback) =>
  args[key] != null && Number.isFinite(Number(args[key])) ? Number(args[key]) : fallback;

const PAGE = `window.mvStress=(()=>{
  const stats=(gaps)=>{const s=[...gaps].sort((a,b)=>a-b),q=(p)=>s.length?Math.round(s[Math.min(s.length-1,Math.floor(s.length*p))]*10)/10:0;
    return {frames:s.length,p50:q(.5),p95:q(.95),max:q(1),over50:s.filter(g=>g>50).length,over100:s.filter(g=>g>100).length};};
  const idle=()=>new Promise(r=>requestAnimationFrame(()=>window.requestIdleCallback?requestIdleCallback(()=>r(),{timeout:500}):setTimeout(r,0)));
  async function frames(fn){
    const gaps=[],longs=[];let on=true,last=performance.now(),po;
    const tick=()=>{const n=performance.now();gaps.push(n-last);last=n;if(on)requestAnimationFrame(tick);};
    requestAnimationFrame(tick);
    try{po=new PerformanceObserver(l=>{for(const e of l.getEntries())longs.push(e.duration);});po.observe({entryTypes:['longtask']});}catch{}
    const t0=performance.now();let out;
    try{out=await fn();}finally{await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));on=false;po?.disconnect();}
    return {ms:Math.round(performance.now()-t0),...stats(gaps),longTasks:longs.length,longMax:Math.round(Math.max(0,...longs)),out};
  }
  const scroll=(el,{steps=120,step=600}={})=>frames(async()=>{for(let i=0;i<steps;i++){el.scrollTop+=step;await new Promise(r=>requestAnimationFrame(r));}});
  const open=()=>new Promise((res,rej)=>{const r=indexedDB.open('mangaview-reader-v2');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});
  async function putAll(store,items,chunk=200){
    const d=await open();
    try{for(let i=0;i<items.length;i+=chunk)await new Promise((res,rej)=>{const tx=d.transaction(store,'readwrite'),os=tx.objectStore(store);
      for(const it of items.slice(i,i+chunk))store==='books'?os.put(it):os.put(it.value,it.key);tx.oncomplete=res;tx.onabort=()=>rej(tx.error);});}
    finally{d.close();}
  }
  async function picture(w,h,n=0){
    const c=new OffscreenCanvas(w,h),g=c.getContext('2d');g.fillStyle='hsl('+(n*47%360)+',45%,40%)';g.fillRect(0,0,w,h);
    for(let i=0;i<60;i++){g.fillStyle='hsla('+((n*31+i*53)%360)+',60%,'+(30+i%50)+'%,.6)';g.fillRect((n*17+i*97)%w,(n*29+i*61)%h,20+(i*3)%90,10+(i*7)%120);}
    g.fillStyle='#fff';g.font='bold '+Math.round(w/5)+'px sans-serif';g.fillText(String(n),8,h/2);
    return c.convertToBlob({type:'image/webp',quality:.8});
  }
  return {frames,scroll,putAll,picture,idle,stats};
})();`;

const mb = (bytes) => Math.round((bytes / 1048576) * 10) / 10;
// 本测试浏览器的全部进程（命令行里带着临时配置目录名 mv-stress-<名称>-）的内存；查询在系统一侧按命令行筛选，不列出别的进程。
function procMemOf(name) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const cmd =
    '$p=@(Get-CimInstance Win32_Process -Filter "CommandLine LIKE \'%mv-stress-' +
    name +
    "-%' AND Name<>'powershell.exe'\");" +
    "[Console]::Out.Write($p.Count.ToString()+' '+(($p|Measure-Object WorkingSetSize -Sum).Sum)+' '+(($p|Measure-Object PrivatePageCount -Sum).Sum))";
  return new Promise((resolve) =>
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', cmd],
      { windowsHide: true },
      (err, out) => {
        const [n, ws, pv] = String(out).trim().split(' ').map(Number);
        resolve(err || !n ? null : { procs: n, workingMB: mb(ws), privateMB: mb(pv) });
      },
    ),
  );
}

export async function stress(name, body) {
  const rows = [];
  const row = (scene, metric, value, unit = '', note = '') => {
    rows.push({ scene, metric, value, unit, note });
    console.log(
      '  · ' +
        scene +
        ' / ' +
        metric +
        ': ' +
        (typeof value === 'object' ? JSON.stringify(value) : value) +
        (unit ? ' ' + unit : '') +
        (note ? '  (' + note + ')' : ''),
    );
  };
  const report = async () => {
    console.log('\n| 场景 | 指标 | 值 | 单位 | 备注 |\n| --- | --- | --- | --- | --- |');
    for (const r of rows)
      console.log(
        '| ' +
          [r.scene, r.metric, typeof r.value === 'object' ? JSON.stringify(r.value) : r.value, r.unit, r.note].join(
            ' | ',
          ) +
          ' |',
      );
    if (args.out)
      await writeFile(args.out, JSON.stringify({ name, args, at: new Date().toISOString(), rows }, null, 2));
  };
  await browserTest(
    { name: 'stress-' + name, size: args.size ?? '1400,900', media: true, autoplay: true },
    async (t) => {
      const { cdp, js } = t;
      await cdp('Page.addScriptToEvaluateOnNewDocument', { source: PAGE });
      await js(PAGE);
      await cdp('Performance.enable');
      await cdp('HeapProfiler.enable');
      const until = async (check, what = '', ms = 600000) => {
        const end = Date.now() + ms;
        let last;
        for (;;) {
          try {
            last = await check();
            if (last) return last;
          } catch (e) {
            last = e;
          }
          if (Date.now() > end) throw Error('Timed out: ' + what + '; last: ' + last);
          await delay(100);
        }
      };
      const startup = async () => {
        await cdp('Page.reload');
        const started = await until(
          () =>
            js(
              'new Promise(r=>{const w=()=>window.mvCtx?.started?r(Math.round(performance.now())):setTimeout(w,5);w();})',
            ),
          'the app starts',
        );
        return { started };
      };
      const heap = async () => {
        await cdp('HeapProfiler.collectGarbage');
        const { usedSize } = await cdp('Runtime.getHeapUsage'),
          m = Object.fromEntries((await cdp('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
        return { heapMB: mb(usedSize), nodes: m.Nodes, listeners: m.JSEventListeners };
      };
      try {
        await body({ ...t, until, startup, heap, procMem: () => procMemOf(name), row });
      } finally {
        await report();
      }
      return 'stress ' + name + ': ' + rows.length + ' measurements';
    },
  );
}
