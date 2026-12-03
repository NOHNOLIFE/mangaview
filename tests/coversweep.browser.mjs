// 后台封面扫描（shelf/covercache.ts 的 sweep）按时间片让出主线程：数千本书（封面都已是最新）启动后的那一轮检查不产生长任务，
// 排在最后、还没有封面的书照样生成封面。独立临时配置 + OPFS 里现场生成的测试图 + 直接写进 IndexedDB 的合成记录，不读取用户数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

const N = 3000,
  PAGES = 200;
await browserTest({ name: 'coversweep', media: true, lang: 'en-US' }, async ({ js, wait, cdp, delay }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  await js(`localStorage.setItem('mv2:autoCheck','false')`);
  await js(`(async()=>{const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('L0',{create:true});
    for(const n of ['p0001.svg','p0002.svg'])await mvMedia.write(root,n,new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="100%" height="100%" fill="#469"/></svg>'],{type:'image/svg+xml'}));
    window.showDirectoryPicker=async()=>root;document.querySelector('[data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  const store = `import('./src/core/store.ts')`;
  await wait(
    () =>
      js(`${store}.then(async({storage})=>(await storage().books.getAll()).some(b=>b.fp?.thumb&&b.fp.cover?.hash))`),
    'the template book has its cover',
  );
  // 合成：N 本书各 PAGES 页（按文件名第一页是图片），指纹与封面都已是最新；另有一本排在最后、没有封面的书。
  await js(`${store}.then(async({storage})=>{const z=(await storage().books.getAll())[0],pages=Array.from({length:${PAGES}},(_,j)=>({name:'p'+String(${PAGES}-j).padStart(4,'0')+'.svg',w:300,h:420}));
    const recs=[];for(let i=0;i<${N};i++)recs.push({...structuredClone({...z,sources:[]}),sources:z.sources,id:'sb'+String(i).padStart(5,'0'),title:'S'+i,pages:pages.map(p=>({...p})),
      fp:{...z.fp,cover:{...z.fp.cover,name:'p0001.svg'},pic:'p0001.svg',thumb:true}});
    const last={...structuredClone({...z,sources:[]}),sources:z.sources,id:'sz-last',title:'Last',fp:undefined};delete last.fp;recs.push(last);
    for(let i=0;i<recs.length;i+=500)await Promise.all(recs.slice(i,i+500).map(r=>storage().books.put(r)));})`);
  // 长任务从页面一开始就记下（扫描在启动后 2.5 秒开始）。
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__lt=[];new PerformanceObserver(l=>{for(const e of l.getEntries())window.__lt.push([Math.round(e.startTime),Math.round(e.duration)]);}).observe({type:'longtask'});`,
  });
  await cdp('Page.reload');
  await wait(() => js('document.readyState==="complete"&&!!window.mvCtx?.started'), 'reloaded');
  assert.equal(await js('mvCtx.books.size'), N + 2);
  const from = await js('Math.round(performance.now())+1000');
  await wait(
    () => js(`!!mvCtx.books.get('sz-last')?.fp?.thumb`),
    'the last book gets its cover after the sweep went through all the others',
  );
  await delay(500);
  const long = await js(`__lt.filter(([t])=>t>=${from})`);
  assert.ok(
    long.every(([, d]) => d < 100),
    'No long task while the background sweep checks ' + N + ' books: ' + JSON.stringify(long),
  );
  return `the cover sweep over ${N} books yields (no long task) and still reaches the last book`;
});
