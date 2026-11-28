// 压力测试：单本巨量页与媒体（tests/stress/util.mjs 的 stress）。只量数据、不设通过门槛，结果打印成表。
// 量什么：
//   1. 巨型书：OPFS 里现场生成 pages 个小图（竖页、横页、方页与少量超长条），经真实的添加入口（工具栏「添加」→ 添加对话框「添加为多个作品」，
//      showDirectoryPicker 桩成返回该 OPFS 目录）导入，量生成、扫描 + 导入用时；重新载入打开这本书到第一页显示的耗时、启动时的自动检查（列目录）、JS 堆与 DOM 节点数；
//      关掉自动检查再载入一次作对照；正文长条按页算出的高度与浏览器实际的 scrollHeight（超出浏览器的布局高度上限时后面的页滚不到）。
//   2. 阅读窗口（reader/view.mjs）：两种速度的连续滚动、拖到书中、End 到书尾的帧间隔与长任务；图片解码后重算各页位置（view.layout，
//      在页面里包一层计时，含其中同步派发的 'layout' 事件如缩略图栏的书签标记）的次数与单次耗时；滚完一大段后的节点数、堆、正文槽位数。
//   3. 右侧缩略图栏：打开（工具栏「固定缩略图栏」）、滚动的帧间隔与节点数；全屏缩略图（V）：打开耗时、节点数、从头滚到尾的帧间隔、
//      按文件名搜索每输入一个字的耗时、三种显示模式的切换与滚动；逐屏翻过整本（每屏等可见项显示）后 pageCacheSize（应被 64 MB 封住）、堆、进程内存。
//   4. 同一本书 bookmarks 个书签（直接写库，带缩略图，其中约 5% 是区段）：重新载入、右键呼出书签面板的耗时与节点数、面板开着时滚动正文、
//      F 跳到下一个书签的耗时、缩略图栏的书签标记数与带书签时的重排耗时、全屏缩略图的书签角标。
//   5. 巨型书上的其他操作：页面排序对话框换成「文件名反序」与「修改时间正序」（后者要读全部文件的修改时间）、工具栏「刷新」（列 pages 个文件的目录）、
//      ctx.persist 一次保存的耗时。
//   6. 媒体书：media 个短 WAV（复用同一个 Blob）+ 12 个短 WebM（生成一个、复用），经添加入口导入；整本滚一遍期间持有源（对象 URL / src）的媒体元素数量、
//      播放器总数、堆与进程内存前后，滚完后堆里还活着的 audio 元素（Runtime.queryObjects）、window 上的 keydown 监听数与一次无关按键的处理耗时；
//      全屏缩略图滚到第一个视频所在的行后生成的视频画面数与可见视频数；Z 打开画中画（播放列表 media+12 项）的耗时、列表渲染的行数与滚动帧间隔。
//   7. 单个大文件：OPFS 里分块写一个 bigmb MB 的 WAV，作为一本书导入；不打开任何书重新载入作基线，再打开这本书：读到元数据的耗时、播放 / 定位的耗时与
//      进程内存增量（应远小于文件大小）。
// 参数（--键=值）：pages=20000、bookmarks=2000、media=2000、bigmb=512；scenes=huge,marks,ops,media,big（逗号分隔，marks / ops 依赖 huge）；
//   traverse=1（全屏缩略图逐屏翻过整本，0 跳过）；out=结果.json。小规模试跑：--pages=300 --bookmarks=60 --media=60 --bigmb=16。
// 运行：node tests/stress/book.mjs "<浏览器路径>" [--pages=5000] …（默认规模约 11 分钟，其中生成图约 2 分钟、逐屏翻过整本约 5 分钟；--traverse=0 约 6 分钟）
// 只用测试生成的临时数据（开发约定第 0 节）：临时浏览器配置 + OPFS 里现场生成的文件 + 直接写进 IndexedDB 的合成记录。
import { stress, num, args } from './util.mjs';

const PAGES = num('pages', 20000),
  MARKS = num('bookmarks', 2000),
  MEDIA = num('media', 2000),
  BIGMB = num('bigmb', 512),
  TRAVERSE = num('traverse', 1),
  SCENES = new Set(String(args.scenes ?? 'huge,marks,ops,media,big').split(','));

// Worker：用 createSyncAccessHandle 批量写 OPFS（items：[文件名, 第几个缓冲区]，同一个缓冲区写成多个文件），或分块写一个大文件（big）。
const WORKER = `onmessage=async({data:m})=>{try{const root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle(m.dir,{create:true});
  const put=async(name,parts)=>{const h=await (await d.getFileHandle(name,{create:true})).createSyncAccessHandle();h.truncate(0);let at=0;for(const p of parts){h.write(p,{at});at+=p.byteLength;}h.flush();h.close();};
  if(m.items){const v=m.bufs.map(b=>new Uint8Array(b));for(let i=0;i<m.items.length;i+=64)await Promise.all(m.items.slice(i,i+64).map(([n,k])=>put(n,[v[k]])));}
  if(m.big){const h=await (await d.getFileHandle(m.big.name,{create:true})).createSyncAccessHandle();h.truncate(0);h.write(new Uint8Array(m.big.head),{at:0});
    const c=new Uint8Array(m.big.chunk);let at=m.big.head.byteLength;while(at<m.big.total){const n=Math.min(c.byteLength,m.big.total-at);h.write(n===c.byteLength?c:c.subarray(0,n),{at});at+=n;}h.flush();h.close();}
  postMessage({id:m.id});}catch(e){postMessage({id:m.id,error:String(e)});}};`;
// 页面里的辅助（每次载入注入）：写 OPFS、等条件成立、经添加入口导入、给 view.layout 计时、判断视窗里的图是否都已显示、列出 IndexedDB 的键。
const HELP = `window.mvB=(()=>{
  const frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0))),sleep=ms=>new Promise(r=>setTimeout(r,ms));
  async function waitFor(fn,ms=600000){const end=performance.now()+ms;for(;;){let v;try{v=fn();}catch{}if(v)return performance.now();if(performance.now()>end)throw Error('waitFor timed out: '+fn);await sleep(16);}}
  let w;
  function gen(m){w??=new Worker(URL.createObjectURL(new Blob([${JSON.stringify(WORKER)}],{type:'text/javascript'})));
    return new Promise((ok,no)=>{const id=Math.random(),h=({data})=>{if(data.id!==id)return;w.removeEventListener('message',h);data.error?no(Error(data.error)):ok();};w.addEventListener('message',h);w.postMessage({...m,id});});}
  const dir=async n=>(await navigator.storage.getDirectory()).getDirectoryHandle(n,{create:true});
  // 真实的添加入口：工具栏「添加」→ 系统选择框（桩成 OPFS 目录）→ 添加对话框「添加为多个作品」；返回从点下「添加为多个作品」到这本书成为当前书、页数齐全的毫秒数。
  async function add(name,n){const d=await dir(name);window.showDirectoryPicker=async()=>d;document.querySelector('#bar [data-act="folder"]').click();
    await waitFor(()=>addDialog.open,20000);const t0=performance.now();addMany.click();
    const t1=await waitFor(()=>mvCtx.current?.title===name&&mvCtx.current.pages.length===n);return Math.round(t1-t0);}
  const L={n:0,ms:0,max:0};
  function patch(){const v=mvCtx.view;if(v.__mvTimed)return;v.__mvTimed=1;const orig=Object.getPrototypeOf(v).layout;
    v.layout=function(...a){const t=performance.now();try{return orig.apply(this,a);}finally{const d=performance.now()-t;L.n++;L.ms+=d;L.max=Math.max(L.max,d);}};}
  function took(){const s={n:L.n,ms:Math.round(L.ms),avg:L.n?Math.round(L.ms/L.n*100)/100:0,max:Math.round(L.max*10)/10};L.n=L.ms=L.max=0;return s;}
  // 正文视窗里的图片页都已显示（或失败）。
  function mainReady(){const m=reader,top=m.scrollTop,H=m.clientHeight;let n=0;
    for(const el of m.querySelectorAll('.strip>.page')){const t=parseFloat(el.style.top),h=parseFloat(el.style.height);if(t+h<top||t>top+H)continue;
      n++;if(el.classList.contains('failed')||el.querySelector('.mv-shell,.mv-tile,audio,video'))continue;const i=el.querySelector('img');if(!i||!i.complete||!i.naturalWidth)return false;}return n>0;}
  // 全屏缩略图可见范围里的图片格子都已显示。
  function ovReady(){const sc=overview.querySelector('.ov-scroll'),top=sc.scrollTop,H=sc.clientHeight;let n=0;
    for(const el of overview.querySelectorAll('.ov-item')){const t=parseFloat(el.style.top),h=parseFloat(el.style.height);if(t+h<top||t>top+H)continue;
      n++;if(el.classList.contains('failed')||el.querySelector('.mv-tile'))continue;if(!el.querySelector('.ov-img>canvas,.ov-img>img'))return false;}return n>0;}
  async function keys(store){const d=await new Promise((ok,no)=>{const r=indexedDB.open('mangaview-reader-v2');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
    try{return await new Promise((ok,no)=>{const q=d.transaction(store).objectStore(store).getAllKeys();q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);});}finally{d.close();}}
  return {frame,sleep,waitFor,gen,dir,add,patch,took,mainReady,ovReady,keys};
})();`;

await stress('book', async ({ js, cdp, key, delay, until, startup, heap, procMem, row }) => {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: HELP });
  await js(HELP);
  await until(() => js('!!window.mvCtx&&document.readyState==="complete"'), 'the app loads');
  const T0 = Date.now();
  const phase = (s) => console.log('# ' + s + '（' + Math.round((Date.now() - T0) / 1000) + ' s）');
  const r1 = (x) => Math.round(x * 10) / 10;
  // 帧统计记一行：值为帧间隔 p95，其余放备注。
  const fr = (scene, metric, r, extra = '') =>
    row(
      scene,
      metric + ' 帧间隔 p95',
      r.p95,
      'ms',
      'p50 ' +
        r.p50 +
        ' / max ' +
        r.max +
        ' / >50ms ' +
        r.over50 +
        ' 帧 / 长任务 ' +
        r.longTasks +
        ' 个（最长 ' +
        r.longMax +
        'ms）/ ' +
        r.frames +
        ' 帧 ' +
        r.ms +
        'ms' +
        (extra ? '；' + extra : ''),
    );
  const lay = (scene, metric, s) =>
    row(scene, metric + ' 重排（view.layout）', s.avg, 'ms/次', s.n + ' 次，合计 ' + s.ms + 'ms，最长 ' + s.max + 'ms');
  const mem = async (scene, metric) => {
    const [h, p] = await Promise.all([heap(), procMem()]);
    h.attached = await js('document.getElementsByTagName("*").length');
    row(
      scene,
      metric + ' JS 堆',
      h.heapMB,
      'MB',
      'DOM 节点 ' + h.nodes + '（文档里 ' + h.attached + '）/ 监听 ' + h.listeners,
    );
    if (p)
      row(scene, metric + ' 进程内存', p.privateMB, 'MB 私有', '工作集 ' + p.workingMB + 'MB / ' + p.procs + ' 个进程');
    return { ...h, ...p };
  };
  const grow = (scene, metric, a, b) => {
    if (a.privateMB && b.privateMB)
      row(
        scene,
        metric + ' 进程内存增量',
        r1(b.privateMB - a.privateMB),
        'MB',
        '堆增量 ' + r1(b.heapMB - a.heapMB) + 'MB，节点增量 ' + (b.nodes - a.nodes),
      );
  };
  // 真实输入（CDP 键鼠）触发、在页面里计时：从第一个键鼠事件（捕获阶段）到 cond 成立的毫秒数（frames 的 out），以及期间的帧统计。
  const real = async (cond, trigger, settle = 300, ms = 120000) => {
    const p = js(`(()=>{window.__kt=0;const on=()=>{if(!window.__kt)window.__kt=performance.now();};
      for(const t of ['keydown','mousedown','contextmenu','pointerdown'])addEventListener(t,on,{capture:true,once:true});
      return mvStress.frames(async()=>{await mvB.waitFor(()=>window.__kt,20000);const t=await mvB.waitFor(()=>(${cond}),${ms});const r=Math.round(t-window.__kt);await mvB.sleep(${settle});return r;});})()`);
    await delay(60);
    await trigger();
    return p;
  };
  // 页面里触发（按钮的 click()）并计时：从触发到 cond 成立的毫秒数（out）与帧统计。
  const inPage = (act, cond, settle = 300) =>
    js(
      `mvStress.frames(async()=>{const t0=performance.now();${act};const t=await mvB.waitFor(()=>(${cond}));const r=Math.round(t-t0);await mvB.sleep(${settle});return r;})`,
    );
  const rightClick = async (x, y) => {
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, button: 'right', buttons: 2, clickCount: 1, x, y });
  };
  // 堆里还活着的某类元素（Runtime.queryObjects，先做一次回收）：{all, out: 不在任何文档里的}。
  const alive = async (proto) => {
    const { result } = await cdp('Runtime.evaluate', { expression: proto + '.prototype' });
    const { objects } = await cdp('Runtime.queryObjects', { prototypeObjectId: result.objectId });
    const r = await cdp('Runtime.callFunctionOn', {
      objectId: objects.objectId,
      functionDeclaration: 'function(){return {all:this.length,out:this.filter(e=>!e.isConnected).length};}',
      returnByValue: true,
    });
    await cdp('Runtime.releaseObject', { objectId: objects.objectId });
    await cdp('Runtime.releaseObject', { objectId: result.objectId });
    return r.result.value;
  };
  // window 上的 keydown 监听数（DOMDebugger.getEventListeners）。
  const winKeys = async () => {
    const { result } = await cdp('Runtime.evaluate', { expression: 'window' });
    const { listeners } = await cdp('DOMDebugger.getEventListeners', { objectId: result.objectId });
    await cdp('Runtime.releaseObject', { objectId: result.objectId });
    return listeners.filter((l) => l.type === 'keydown').length;
  };
  // 一次没有绑定功能的按键（F9，派发在 body 上）的平均处理耗时：window 上的 keydown 监听都会跑一遍。
  const keyCost = () =>
    js(
      `(()=>{const t=performance.now();for(let i=0;i<50;i++)document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'F9',code:'F9',bubbles:true}));return Math.round((performance.now()-t)/50*1000)/1000;})()`,
    );
  // Esc 要带键码，原生对话框才会收到 cancel。
  const esc = async () => {
    for (const type of ['rawKeyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  };
  const idleRefresh = () =>
    js(`mvB.waitFor(()=>!document.querySelector('[data-act="refresh"].busy')).then(Math.round)`);
  const S = 'n=' + PAGES;

  if (SCENES.has('huge')) {
    // ---- 1. 生成与导入
    phase('生成 ' + PAGES + ' 张图');
    const g = await js(`(async()=>{const t0=performance.now();
      const V=[[800,1120],[800,1120],[800,1120],[800,1120],[1120,800],[1120,800],[900,900],[800,6400]];
      const bufs=await Promise.all(V.map(([w,h],k)=>mvStress.picture(w,h,k+1).then(b=>b.arrayBuffer())));
      const items=[];for(let i=0;i<${PAGES};i++)items.push(['p'+String(i+1).padStart(5,'0')+'.webp',i%97===50?7:i%11===3?4+(i&1):i%13===5?6:i%4]);
      await mvB.gen({dir:'Huge',items,bufs});
      return {ms:Math.round(performance.now()-t0),kb:Math.round(bufs.reduce((a,b)=>a+b.byteLength,0)/bufs.length/1024)};})()`);
    row('巨型书 ' + S, '生成 OPFS 文件', g.ms, 'ms', '8 种图平均 ' + g.kb + ' KB，Worker + createSyncAccessHandle');
    phase('导入');
    row('巨型书 ' + S, '扫描 + 导入（「添加为多个作品」→ 成为当前书）', await js(`mvB.add('Huge',${PAGES})`), 'ms');
    await until(() => js('mvB.mainReady()'), 'first page after import');
    await idleRefresh();

    // ---- 打开（重新载入，打开上次读的书）
    phase('打开');
    const s = await startup();
    const first = await js('mvB.waitFor(()=>mvB.mainReady()).then(Math.round)');
    row('巨型书 ' + S, '重新载入到 ctx.started', s.started, 'ms', '从导航开始，含读出全部书目');
    row('巨型书 ' + S, '重新载入到第一页显示', first, 'ms', '从导航开始');
    row('巨型书 ' + S, '启动时自动检查（列目录）结束', await idleRefresh(), 'ms', '从导航开始');
    await mem('巨型书 ' + S, '打开后');
    // 对照：关掉「启动时检查文件夹」（偏好 autoCheck）重新载入，看第一页是否在等列目录。
    await js(`localStorage.setItem('mv2:autoCheck','false')`);
    await startup();
    row(
      '巨型书 ' + S,
      '关闭自动检查时重新载入到第一页显示',
      await js('mvB.waitFor(()=>mvB.mainReady()).then(Math.round)'),
      'ms',
      '从导航开始；对照上一行',
    );
    await js(`localStorage.removeItem('mv2:autoCheck')`);
    const geo = await js(
      '({set:parseFloat(reader.firstElementChild.style.height),real:reader.scrollHeight,n:mvCtx.current.pages.length,w:reader.clientWidth})',
    );
    row(
      '巨型书 ' + S,
      '正文长条高度（按页算出的）',
      geo.set,
      'px',
      '浏览器实际 scrollHeight ' + geo.real + 'px；正文宽 ' + geo.w + 'px，' + geo.n + ' 页',
    );

    // ---- 2. 阅读窗口
    phase('阅读窗口');
    const V = '阅读窗口 ' + S;
    await js('mvB.patch();mvB.took();reader.focus()');
    fr(V, '慢速连续滚动（600 帧 × 30px）', await js('mvStress.scroll(reader,{steps:600,step:30})'));
    lay(V, '慢速滚动期间', await js('mvB.took()'));
    fr(V, '快速连续滚动（300 帧 × 300px）', await js('mvStress.scroll(reader,{steps:300,step:300})'));
    lay(V, '快速滚动期间', await js('mvB.took()'));
    await js('mvB.waitFor(()=>mvB.mainReady(),20000).catch(()=>0)');
    await js('mvB.took()');
    const mid = await inPage('reader.scrollTop=reader.scrollHeight/2', 'mvB.mainReady()', 800);
    fr(V, '拖到书中（scrollTop 设到一半）', mid, '到视窗内图片显示 ' + mid.out + 'ms');
    lay(V, '拖到书中之后', await js('mvB.took()'));
    let end = null;
    try {
      end = await real(
        'reader.scrollTop>=reader.scrollHeight-reader.clientHeight-2&&mvB.mainReady()',
        () => key('End', { code: 'End' }),
        800,
        30000,
      );
      fr(V, 'End 到书尾', end, '按键到视窗内图片显示 ' + end.out + 'ms');
    } catch {
      const at = await js(
        '({top:Math.round(reader.scrollTop),h:reader.scrollHeight,p:mvCtx.view.position(),last:[...reader.querySelectorAll(".strip>.page")].map(e=>+e.dataset.n)})',
      );
      row(
        V,
        'End 到书尾',
        '未到达',
        '',
        '30 秒内视窗里没有页；scrollTop ' +
          at.top +
          ' / scrollHeight ' +
          at.h +
          '，视窗中心按页表在第 ' +
          ((at.p?.i ?? -1) + 1) +
          '/' +
          at.p?.n +
          ' 页，已建的页 ' +
          at.last.join(','),
      );
    }
    lay(V, 'End 之后', await js('mvB.took()'));
    await key('Home', { code: 'Home' });
    await js('mvB.waitFor(()=>mvB.mainReady(),20000).catch(()=>0)');
    const slots = await js('[mvCtx.view.panes[0].slots.size,reader.querySelectorAll(".strip>.page").length]');
    row(V, '滚完后正文槽位', slots[0], '个', '.page 节点 ' + slots[1] + ' 个');
    await mem(V, '滚完后');

    // ---- 3. 缩略图栏
    phase('缩略图栏');
    const P = '缩略图栏 ' + S;
    const pv = await inPage(
      `document.querySelector('#bar [data-act="preview"]').click()`,
      '!panel.hidden&&preview.querySelector(".page canvas,.page img")',
      500,
    );
    fr(P, '打开（固定缩略图栏）', pv, '到第一张小图显示 ' + pv.out + 'ms');
    row(P, '打开后 .page 节点', await js('preview.querySelectorAll(".strip>.page").length'), '个');
    await js('mvB.took()');
    fr(P, '滚动（300 帧 × 60px）', await js('mvStress.scroll(preview,{steps:300,step:60})'));
    fr(P, '慢速滚动（300 帧 × 10px，小图边滚边读）', await js('mvStress.scroll(preview,{steps:300,step:10})'));
    lay(P, '滚动期间', await js('mvB.took()'));
    row(P, '滚动后 .page 节点', await js('preview.querySelectorAll(".strip>.page").length'), '个');
    await js(`document.querySelector('#bar [data-act="preview"]').click()`);

    // ---- 全屏缩略图
    phase('全屏缩略图');
    const O = '全屏缩略图 ' + S;
    await js('reader.focus()');
    const ov = await real('overview.open&&overview.querySelector(".ov-item")', () => key('v'), 300);
    fr(O, '打开（V）', ov, '按键到格子出现 ' + ov.out + 'ms');
    row(
      O,
      '首屏小图全部显示',
      await js('mvB.waitFor(()=>mvB.ovReady(),30000).then(t=>Math.round(t-window.__kt),()=>-1)'),
      'ms',
      '从按键开始',
    );
    row(
      O,
      '打开后 .ov-item 节点',
      await js('overview.querySelectorAll(".ov-item").length'),
      '个',
      'DOM 节点总数 ' + (await heap()).nodes,
    );
    fr(
      O,
      '从头滚到尾（600 帧，高速，不读图）',
      await js(
        `(()=>{const sc=overview.querySelector('.ov-scroll');sc.scrollTop=0;const n=600;return mvStress.scroll(sc,{steps:n,step:Math.ceil((sc.scrollHeight-sc.clientHeight)/n)});})()`,
      ),
    );
    await js('mvB.took()');
    fr(
      O,
      '慢速滚动（300 帧 × 20px，边滚边读）',
      await js(
        `(()=>{const sc=overview.querySelector('.ov-scroll');sc.scrollTop=sc.scrollHeight/3;return mvStress.scroll(sc,{steps:300,step:20});})()`,
      ),
    );
    lay(O, '慢速滚动期间正文', await js('mvB.took()'));
    // 搜索：逐字输入（input 事件，与键盘输入同一处理），每个字的同步处理与到下一帧的耗时。
    const typed = await js(`(async()=>{const q=overview.querySelector('.ov-find input'),out=[];q.focus();
      for(const c of 'p1234'){const t=performance.now();q.value+=c;q.dispatchEvent(new Event('input',{bubbles:true}));const sync=performance.now()-t;await mvB.frame();out.push([Math.round(sync*10)/10,Math.round(performance.now()-t)]);}
      const n=overview.querySelectorAll('.ov-item').length,t=performance.now();q.value='';q.dispatchEvent(new Event('input',{bubbles:true}));await mvB.frame();
      overview.querySelector('.ov-scroll').focus();return {out,n,clear:Math.round(performance.now()-t)};})()`);
    row(
      O,
      '搜索逐字输入「p1234」（同步处理/到下一帧）',
      typed.out.map((x) => x.join('/')).join('，'),
      'ms',
      '首字建索引；最后结果 ' + typed.n + ' 格',
    );
    row(O, '清空搜索回到全部', typed.clear, 'ms', '到下一帧');
    for (const m of ['填充', '瀑布流', '全图显示']) {
      const r =
        await js(`(async()=>{const t=performance.now();overview.querySelector('.ov-layout').click();const sync=performance.now()-t;await mvB.frame();
        return {sync:Math.round(sync*10)/10,ms:Math.round(performance.now()-t),mode:overview.dataset.view};})()`);
      row(O, '切到' + m + '（同步/到下一帧）', r.sync + '/' + r.ms, 'ms', r.mode);
      fr(
        O,
        m + '模式滚动（200 帧 × 200px）',
        await js(`mvStress.scroll(overview.querySelector('.ov-scroll'),{steps:200,step:200})`),
      );
    }
    if (TRAVERSE) {
      // ---- 4. 逐屏翻过整本：每屏等可见的小图都显示了再翻下一屏，期间采样会话缓存。先派发一次 wheel：用户滚动过之后全屏缩略图不再把视图拉回选中项
      //      （搜索时的选中会让它跟随，overview-pages.mjs follow），程序设置 scrollTop 不算用户滚动。
      phase('全屏缩略图逐屏翻过整本');
      const before = await mem(O, '逐屏翻页前');
      const tr =
        await js(`(async()=>{const {pageCacheSize}=await import('./src/reader/thumbs.mjs');const sc=overview.querySelector('.ov-scroll');sc.dispatchEvent(new WheelEvent('wheel',{bubbles:true}));sc.scrollTop=0;
        const t0=performance.now();let screens=0,stuck=0,max=0;
        for(;;){await mvB.frame();await mvB.frame();await mvB.waitFor(()=>mvB.ovReady(),5000).catch(()=>stuck++);screens++;max=Math.max(max,pageCacheSize().bytes);
          if(sc.scrollTop>=sc.scrollHeight-sc.clientHeight-1)break;sc.scrollTop+=sc.clientHeight;}
        await mvB.sleep(1000);const c=pageCacheSize();return {ms:Math.round(performance.now()-t0),screens,stuck,max,count:c.count,bytes:c.bytes};})()`);
      row(O, '逐屏翻过整本', tr.ms, 'ms', tr.screens + ' 屏，' + tr.stuck + ' 屏 5 秒内没显示完');
      row(
        O,
        '翻完后 pageCacheSize',
        r1(tr.bytes / 1048576),
        'MB',
        tr.count + ' 项，过程中最大 ' + r1(tr.max / 1048576) + 'MB（上限 64MB）',
      );
      grow(O, '逐屏翻页', before, await mem(O, '逐屏翻页后'));
    }
    await esc();
    await until(() => js('!overview.open'), 'overview closes', 30000);
  }

  if (SCENES.has('huge') && SCENES.has('marks')) {
    // ---- 5. 书签：直接写库（带缩略图，约 5% 为区段），并去掉后一半页的尺寸（之前读过的页已记下尺寸，去掉后滚到那里才会边读边重排），重新载入。
    phase('书签 ' + MARKS);
    const M = '书签 ' + MARKS + ' / ' + S;
    await js(`(async()=>{const {library}=await import('./src/core/store.mjs');const b=(await library('getAll')).find(x=>x.title==='Huge');
      const blob=await mvStress.picture(240,336,3),marks=[],th=[],n=b.pages.length,step=Math.max(1,Math.floor(n/${MARKS}));
      for(let k=0;k<${MARKS};k++){const id='bm'+k,i=(k*step)%n,m={id,name:b.pages[i].name,f:0.2+(k%4)*0.2,at:k+1};
        if(k%20===7&&i+1<n){m.end={name:b.pages[i+1].name,f:0.5,at:k+1};th.push({key:b.id+':bm:'+id+':end',value:{blob,w:240,h:336}});}
        marks.push(m);th.push({key:b.id+':bm:'+id,value:{blob,w:240,h:336}});}
      for(let i=Math.floor(n/2);i<n;i++){delete b.pages[i].w;delete b.pages[i].h;}
      b.bookmarks=marks;await mvStress.putAll('books',[b]);await mvStress.putAll('thumbs',th);})()`);
    const s = await startup();
    row(M, '重新载入到 ctx.started', s.started, 'ms');
    row(M, '重新载入到第一页显示', await js('mvB.waitFor(()=>mvB.mainReady()).then(Math.round)'), 'ms', '从导航开始');
    await idleRefresh();
    await js('mvB.patch();mvB.took();reader.focus()');
    const m0 = await mem(M, '载入后');
    // 书签面板（右键）
    const pn = await real(
      `!document.querySelector('.bm-panel').hidden&&document.querySelector('.bm-panel .bm-item')`,
      () => rightClick(700, 450),
      300,
    );
    fr(M, '右键呼出书签面板', pn, '按下到列表出现 ' + pn.out + 'ms');
    row(
      M,
      '面板缩略图全部显示',
      await js(
        `mvB.waitFor(()=>[...document.querySelectorAll('.bm-panel .bm-item img')].every(i=>i.complete),30000).then(t=>Math.round(t-window.__kt),()=>-1)`,
      ),
      'ms',
      '从右键开始',
    );
    row(
      M,
      '面板 .bm-item',
      await js(`document.querySelectorAll('.bm-panel .bm-item').length`),
      '项',
      '面板内节点 ' + (await js(`document.querySelectorAll('.bm-panel *').length`)),
    );
    grow(M, '打开面板', m0, await mem(M, '面板打开后'));
    fr(
      M,
      '面板内滚动（200 帧 × 60px）',
      await js(`mvStress.scroll(document.querySelector('.bm-panel .bm-grid'),{steps:200,step:60})`),
    );
    await js('reader.scrollTop=reader.scrollHeight*0.6');
    await js('mvB.waitFor(()=>mvB.mainReady(),20000).catch(()=>0)');
    await js('mvB.took()');
    fr(M, '面板开着时滚动正文（从 60% 处，300 帧 × 30px）', await js('mvStress.scroll(reader,{steps:300,step:30})'));
    lay(M, '面板开着时滚动正文', await js('mvB.took()'));
    await esc();
    await until(() => js(`document.querySelector('.bm-panel').hidden`), 'panel closes', 30000);
    // F：跳到下一个书签（短按）
    await js('reader.focus()');
    const hops = [];
    for (let k = 0; k < 10; k++) {
      const top = await js('reader.scrollTop');
      hops.push(await real('reader.scrollTop!==' + top, () => key('f'), 150));
    }
    const outs = hops.map((h) => h.out);
    row(
      M,
      'F 跳到下一个书签（10 次）',
      Math.round(outs.reduce((a, b) => a + b, 0) / outs.length),
      'ms 平均',
      '最长 ' + Math.max(...outs) + 'ms，长任务最长 ' + Math.max(...hops.map((h) => h.longMax)) + 'ms',
    );
    lay(M, 'F 跳转期间', await js('mvB.took()'));
    // 缩略图栏的书签标记，带书签时的重排
    await js(`document.querySelector('#bar [data-act="preview"]').click()`);
    await until(() => js('!panel.hidden&&!!preview.querySelector(".page canvas,.page img")'), 'thumb bar', 30000);
    row(
      M,
      '缩略图栏书签标记 .pv-mk',
      await js(`document.querySelectorAll('#preview .pv-mk').length`),
      '个',
      '缩略图栏 .page ' + (await js('preview.querySelectorAll(".strip>.page").length')) + ' 个',
    );
    await js('reader.scrollTop=reader.scrollHeight*0.8');
    await js('mvB.waitFor(()=>mvB.mainReady(),20000).catch(()=>0)');
    await js('mvB.took()');
    fr(
      M,
      '缩略图栏开着慢速滚动正文（从 80% 处，600 帧 × 30px）',
      await js('mvStress.scroll(reader,{steps:600,step:30})'),
    );
    lay(M, '缩略图栏开着滚动正文', await js('mvB.took()'));
    await js(`document.querySelector('#bar [data-act="preview"]').click()`);
    // 全屏缩略图的角标
    await js('reader.focus()');
    const ov = await real('overview.open&&overview.querySelector(".ov-item")', () => key('v'), 500);
    fr(M, '打开全屏缩略图（V）', ov, '按键到格子出现 ' + ov.out + 'ms');
    row(
      M,
      '全屏缩略图角标 .mk',
      await js('overview.querySelectorAll(".ov-item>.mk").length'),
      '个',
      (await js('overview.querySelectorAll(".ov-item").length')) + ' 格',
    );
    fr(
      M,
      '全屏缩略图滚动（200 帧 × 200px）',
      await js(`mvStress.scroll(overview.querySelector('.ov-scroll'),{steps:200,step:200})`),
    );
    await esc();
    await until(() => js('!overview.open'), 'overview closes', 30000);
    await mem(M, '结束时');
  }

  if (SCENES.has('huge') && SCENES.has('ops')) {
    // ---- 6. 排序、刷新、保存
    phase('排序、刷新、保存');
    const O = '巨型书操作 ' + S;
    await js('mvB.patch();mvB.took()');
    for (const [mode, name] of [
      ['nameDesc', '文件名反序'],
      ['timeAsc', '修改时间正序'],
      ['nameAsc', '文件名正序（还原）'],
    ]) {
      await js(`document.querySelector('#bar [data-act="sort"]').click()`);
      await until(() => js('sortOptions.open'), 'sort dialog', 30000);
      const r = await inPage(
        `sortOptions.querySelector('[data-mode="${mode}"]').click()`,
        `mvCtx.current.sortMode==='${mode}'&&mvB.mainReady()`,
        300,
      );
      fr(O, '页面排序换成' + name, r, '点击到正文重新显示 ' + r.out + 'ms');
    }
    lay(O, '排序期间', await js('mvB.took()'));
    const rf = await inPage(
      `const rb=document.querySelector('#bar [data-act="refresh"]');rb.click();await mvB.waitFor(()=>rb.classList.contains('busy'),3000).catch(()=>0)`,
      `!document.querySelector('#bar [data-act="refresh"]').classList.contains('busy')`,
      300,
    );
    fr(O, '工具栏「刷新」（列 ' + PAGES + ' 个文件）', rf, '点击到刷新结束 ' + rf.out + 'ms');
    const ps = await js(
      `(async()=>{const b=mvCtx.current,out=[];for(let k=0;k<5;k++){if(k%2)b.pages[0].w=(b.pages[0].w||800)+1;const t=performance.now();await mvCtx.persist(b);out.push(Math.round(performance.now()-t));}return out;})()`,
    );
    row(
      O,
      'ctx.persist 保存一次（5 次，第 2、4 次页表有改动）',
      Math.round(ps.reduce((a, b) => a + b, 0) / ps.length),
      'ms 平均',
      ps.join('，') + ' ms',
    );
  }

  if (SCENES.has('media')) {
    // ---- 7. 媒体书
    phase('媒体书 ' + MEDIA);
    const D = '媒体书 ' + MEDIA + '+12';
    const g =
      await js(`(async()=>{const t0=performance.now();const wav=await mvMedia.wav({seconds:0.5}).arrayBuffer(),webm=await (await mvMedia.webm({seconds:1.2})).arrayBuffer();
      const items=[],gap=Math.max(1,Math.floor(${MEDIA}/12));let v=0;
      for(let i=0;i<${MEDIA};i++){items.push(['a'+String(i+1).padStart(5,'0')+'.wav',0]);if(i%gap===gap>>1&&v<12){v++;items.push(['a'+String(i+1).padStart(5,'0')+'v.webm',1]);}}
      while(v<12)items.push(['z'+String(v++)+'.webm',1]);
      await mvB.gen({dir:'Media',items,bufs:[wav,webm]});return {ms:Math.round(performance.now()-t0),n:items.length,wav:wav.byteLength,webm:webm.byteLength};})()`);
    row(D, '生成 OPFS 文件（含录制 WebM）', g.ms, 'ms', g.n + ' 个；WAV ' + g.wav + ' B，WebM ' + g.webm + ' B');
    row(D, '扫描 + 导入', await js(`mvB.add('Media',${g.n})`), 'ms');
    await until(() => js('mvCtx.player.list().some(p=>p.state==="ready")'), 'a media page is ready');
    await idleRefresh();
    const before = await mem(D, '滚动前');
    const k0 = await winKeys(),
      c0 = await keyCost();
    const sw =
      await js(`(async()=>{const m=reader;m.scrollTop=0;await mvB.sleep(300);const total=m.scrollHeight-m.clientHeight,steps=1200,step=Math.ceil(total/steps);
      let maxSrc=0,maxEl=0,maxPlayers=0,samples=0;
      const r=await mvStress.frames(async()=>{for(let i=0;i<steps;i++){m.scrollTop+=step;await new Promise(r=>requestAnimationFrame(r));
        if(i%5===0){samples++;const ps=mvCtx.player.list();maxPlayers=Math.max(maxPlayers,ps.length);maxSrc=Math.max(maxSrc,ps.filter(p=>p.url||p.el.getAttribute('src')).length);
          maxEl=Math.max(maxEl,document.querySelectorAll('audio[src],video[src]').length);}}});
      await mvB.sleep(1500);const ps=mvCtx.player.list();
      return {r,step,maxSrc,maxEl,maxPlayers,samples,endPlayers:ps.length,endSrc:ps.filter(p=>p.url||p.el.getAttribute('src')).length,
        known:mvCtx.current.pages.filter(p=>p.d!=null).length};})()`);
    fr(D, '整本滚一遍（1200 帧 × ' + sw.step + 'px）', sw.r);
    row(
      D,
      '滚动中持有源的播放器（最多）',
      sw.maxSrc,
      '个',
      sw.samples + ' 次采样；文档里带 src 的媒体元素最多 ' + sw.maxEl + ' 个；播放器最多 ' + sw.maxPlayers + ' 个',
    );
    row(D, '滚完后播放器', sw.endPlayers, '个', '其中持有源 ' + sw.endSrc + ' 个；已记下时长的页 ' + sw.known);
    grow(D, '整本滚动', before, await mem(D, '滚动后'));
    const au = await alive('HTMLAudioElement'),
      cards = await js('document.querySelectorAll(".page.media").length');
    row(
      D,
      '滚完后堆里的 audio 元素',
      au.all,
      '个',
      '其中不在文档里 ' + au.out + ' 个；文档里的媒体页 ' + cards + ' 个',
    );
    row(D, '滚完后 window 的 keydown 监听', await winKeys(), '个', '滚动前 ' + k0 + ' 个');
    row(D, '滚完后一次无关按键的处理耗时', await keyCost(), 'ms', '滚动前 ' + c0 + 'ms（50 次平均）');
    // 视频画面只为可见项生成：书首打开全屏缩略图，等 4 秒，比较生成的画面与可见的视频格子。
    await js('reader.focus()');
    await key('Home', { code: 'Home' });
    await delay(500);
    const vt0 = await js(`mvB.keys('thumbs').then(k=>k.filter(x=>String(x).includes(':vt:')).length)`);
    await key('v');
    await until(() => js('overview.open&&!!overview.querySelector(".ov-item")'), 'overview', 30000);
    // 滚到第一个视频所在的行（网格：同一行的格子 top 相同）。
    await js(`(()=>{const b=mvCtx.current,i0=b.pages.findIndex(p=>/webm$/.test(p.name)),sc=overview.querySelector('.ov-scroll'),first=overview.querySelector('.ov-item');
      const cols=[...overview.querySelectorAll('.ov-item')].filter(e=>e.style.top===first.style.top).length;sc.scrollTop=Math.floor(i0/cols)*(parseFloat(first.style.height)+6);})()`);
    await delay(4000);
    const vt =
      await js(`(async()=>{const sc=overview.querySelector('.ov-scroll'),top=sc.scrollTop,H=sc.clientHeight,b=mvCtx.current;let vis=0,built=0;
      for(const el of overview.querySelectorAll('.ov-item')){const p=b.pages[+el.dataset.i];if(!/webm$/.test(p.name))continue;built++;const t=parseFloat(el.style.top);if(t+parseFloat(el.style.height)>=top&&t<=top+H)vis++;}
      const keys=(await mvB.keys('thumbs')).filter(x=>String(x).includes(':vt:'));return {vis,built,made:keys.length};})()`);
    row(
      D,
      '全屏缩略图滚到第一个视频后 4 秒内新生成的视频画面',
      vt.made - vt0,
      '张',
      '可见视频格子 ' + vt.vis + '，已建的视频格子 ' + vt.built + '，全书视频 12；之前已有 ' + vt0,
    );
    await esc();
    await until(() => js('!overview.open'), 'overview closes', 30000);
    // 画中画：Z（真实按键，带用户手势）
    await js('reader.focus()');
    let pip = null;
    try {
      pip = await real(
        `mvCtx.pip.window()&&mvCtx.pip.window().document.querySelectorAll('.pip-item').length>0`,
        () => key('z'),
        500,
      );
    } catch (e) {
      row(D, 'Z 打开画中画', '未打开', '', String(e.message).slice(0, 80));
    }
    if (pip) {
      fr(D, 'Z 打开画中画', pip, '按键到列表行出现 ' + pip.out + 'ms');
      const pl =
        await js(`(async()=>{const W=mvCtx.pip.window(),d=W.document,tr=mvCtx.media.track();if(tr)mvCtx.player.api.pause(tr);
        const l=d.querySelector('.pip-list');const r=await mvStress.scroll(l,{steps:300,step:96});
        return {r,items:mvCtx.media.queue.items().length,rows:d.querySelectorAll('.pip-item').length,nodes:d.getElementsByTagName('*').length,h:l.scrollHeight,ch:l.clientHeight};})()`);
      row(
        D,
        '画中画播放列表项',
        pl.items,
        '项',
        '渲染 ' + pl.rows + ' 行；窗口文档节点 ' + pl.nodes + '；列表高 ' + pl.h + 'px，可视 ' + pl.ch + 'px',
      );
      fr(D, '画中画列表滚动（300 帧 × 96px）', pl.r);
      await js('mvCtx.pip.close()');
    }
    await js('{const tr=mvCtx.media.track();if(tr)mvCtx.player.api.pause(tr);}');
    await mem(D, '结束时');
  }

  if (SCENES.has('big')) {
    // ---- 8. 单个大 WAV
    phase('大文件 ' + BIGMB + ' MB');
    const B = '大 WAV ' + BIGMB + 'MB';
    const g =
      await js(`(async()=>{const t0=performance.now(),total=${BIGMB}*1048576,rate=8000,head=new ArrayBuffer(44),v=new DataView(head),s=(o,x)=>{for(let i=0;i<x.length;i++)v.setUint8(o+i,x.charCodeAt(i));};
      s(0,'RIFF');v.setUint32(4,total-8,true);s(8,'WAVE');s(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);
      v.setUint16(32,2,true);v.setUint16(34,16,true);s(36,'data');v.setUint32(40,total-44,true);
      const chunk=new ArrayBuffer(4*1048576),c=new Int16Array(chunk);for(let i=0;i<c.length;i++)c[i]=Math.round(Math.sin(2*Math.PI*440*i/rate)*6000);
      await mvB.gen({dir:'Big',big:{name:'big.wav',head,chunk,total}});return Math.round(performance.now()-t0);})()`);
    row(B, '分块写进 OPFS', g, 'ms');
    row(B, '导入', await js(`mvB.add('Big',1)`), 'ms');
    await idleRefresh();
    // 干净的基线：不打开任何书重新载入，量内存后再打开这本书（session.select）。
    await js(`localStorage.setItem('mv2:last','null')`);
    await startup();
    await delay(1500);
    const m00 = await mem(B, '载入（未打开书）');
    const ready =
      await js(`(async()=>{const {select}=await import('./src/reader/session.mjs');const b=[...mvCtx.books.values()].find(b=>b.title==='Big');const t=performance.now();select(b);
      return Math.round(await mvB.waitFor(()=>mvCtx.player.list().some(p=>p.state==='ready'),60000)-t);})()`);
    row(B, '打开到读到元数据', ready, 'ms', 'session.select 起算');
    await delay(1000);
    const m0 = await mem(B, '挂源后');
    const pl =
      await js(`(async()=>{const p=mvCtx.player.list().find(p=>p.state==='ready'),el=p.el,api=mvCtx.player.api,d=el.duration;
      api.play(p);await mvB.waitFor(()=>!el.paused&&el.currentTime>0.3,10000).catch(()=>0);
      const seek=async s=>{const t=performance.now();const done=new Promise(r=>el.addEventListener('seeked',r,{once:true}));api.seek(p,s);await done;const ms=performance.now()-t;await mvB.sleep(500);return Math.round(ms);};
      const mid=await seek(d/2),end=await seek(d-5),back=await seek(d/4);for(let k=1;k<10;k++)await seek(d*k/10);api.pause(p);return {d:Math.round(d),mid,end,back,url:String(el.currentSrc).slice(0,5)};})()`);
    row(
      B,
      '定位耗时（到 1/2 / 结尾前 5 秒 / 回到 1/4，之后另定位 9 处）',
      pl.mid + '/' + pl.end + '/' + pl.back,
      'ms',
      '时长 ' + pl.d + ' 秒，源 ' + pl.url + '…',
    );
    grow(B, '挂源（相对未打开书）', m00, m0);
    grow(B, '播放与定位（相对挂源后）', m0, await mem(B, '播放与定位后'));
  }
  phase('完成');
});
