// 正文首尾的保险区（reader/view.mjs 的「保险区」，内容在 reader/session.mjs）：首页之前、末页之后各 96px，随正文滚动；
// 顶部显示书名、底部显示「已看完」，两端是上一本 / 下一本的小封面（点击切书，与上一本 / 下一本一致，没有可切的书时不显示）；
// 「书首」露出顶部保险区、「书尾」露出底部保险区，进度到末页即 100%；单文件模式没有保险区；窗口化的长书在书尾同样有。
// 独立临时配置 + OPFS 里现场生成的测试图（同 fold.browser.mjs），不碰任何真实数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

const LIMIT = 20000;
const serve = (path, data) =>
  path === 'src/reader/limits.mjs' ? String(data).replace('strip: 6000000', 'strip: ' + LIMIT) : null;

await browserTest({ name: 'zones', media: true, serve }, async ({ js, wait, click, delay, shot }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
  // 缩略图栏常驻，保存的宽度比下限还窄：读入时夹到下限（SIDE_MIN）。
  await js(`localStorage.setItem('mv2:preview','true');localStorage.setItem('mv2:width','1');location.reload()`);
  await delay(300);
  await wait(
    () => js('document.readyState==="complete"&&!!window.mvCtx&&document.querySelector("#empty")?.hidden===false'),
    'reloaded',
  );
  await js(`window.addBook=async(name,n,h=1400)=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(name,{create:true});
    for(let i=0;i<n;i++){const f=await dir.getFileHandle(String(i).padStart(3,'0')+'.svg',{create:true}),w=await f.createWritable();
      await w.write(new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="'+h+'"><rect width="100%" height="100%" fill="hsl('+(i*47%360)+',50%,40%)"/></svg>'],{type:'image/svg+xml'}));await w.close();}
    window.showDirectoryPicker=async()=>dir;const empty=document.querySelector('#empty');
    (empty.hidden?document.querySelectorAll('[data-act="folder"]')[1]:empty.querySelector('[data-act="folder"]')).click();
    const t0=Date.now();await new Promise((r,no)=>{const w=()=>addDialog.open?r():Date.now()-t0>8000?no(Error('no add dialog')):setTimeout(w,10);w();});addMany.click();};
    window.sized=async(h=1400)=>{const b=mvCtx.current;for(const p of b.pages){p.w=600;p.h=h;}await mvCtx.persist(b);mvCtx.view.layout();};
    window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));`);
  const V = 'mvCtx.view';
  await js(`addBook('Solo',3)`);
  await wait(() => js(`bookTitle.textContent==='Solo'&&mvCtx.current?.pages.length===3`), 'the book Solo');
  await js('sized()');
  await js('frame()');
  const zone = (w) =>
    js(`(()=>{const z=reader.querySelector('.edge-zone.${w}');if(!z||z.hidden)return null;const r=z.getBoundingClientRect(),m=reader.getBoundingClientRect();
      return {top:Math.round(r.top-m.top),h:Math.round(r.height),text:z.querySelector('.zone-text').textContent,
        books:[...z.querySelectorAll('.zone-book')].map(b=>b.classList.contains('none')?null:b.title)};})()`);
  // 打开新书从最顶开始：顶部保险区在视窗顶，首页在它下面；只有一本书时两端都不显示。
  assert.deepEqual(
    await js(`[${V}.top,${V}.panes[0].starts[0]]`),
    [0, 96],
    'A new book opens at the very top, its first page below the 96px zone',
  );
  assert.deepEqual(await zone('top'), { top: 0, h: 96, text: 'Solo', books: [null, null] }, 'Top zone: the title');
  // 另两本书：阅读列表里新添加的排在最前（Tri、Duo、Solo）；回到 Duo，前后各有一本。
  await js(`addBook('Duo',3)`);
  await wait(() => js(`bookTitle.textContent==='Duo'`), 'the book Duo');
  await js(`addBook('Tri',3)`);
  await wait(() => js(`bookTitle.textContent==='Tri'`), 'the book Tri');
  assert.deepEqual(await js('mvCtx.readingList().map(b=>b.title)'), ['Tri', 'Duo', 'Solo']);
  await js(`mvCtx.select([...mvCtx.books.values()].find(b=>b.title==='Duo'))`);
  await wait(() => js(`bookTitle.textContent==='Duo'`), 'Duo again');
  await js('sized()');
  await js('frame()');
  assert.deepEqual(
    await zone('top'),
    { top: 0, h: 96, text: 'Duo', books: ['Tri', 'Solo'] },
    'Both neighbours as small covers (previous on the left, next on the right)',
  );
  await shot('zones-top');
  // 书名单行、过长省略末尾（作品名的规则），完整书名在提示里。
  assert.deepEqual(
    await js(
      `(e=>[e.title,getComputedStyle(e).whiteSpace,getComputedStyle(e).textOverflow,getComputedStyle(e).overflow])(reader.querySelector('.edge-zone.top .zone-title'))`,
    ),
    ['Duo', 'nowrap', 'ellipsis', 'hidden'],
  );
  assert.deepEqual(
    await js(
      `[...reader.querySelectorAll('.edge-zone.top .zone-book')].map(b=>[b.getAttribute('aria-label'),b.tabIndex,b.getBoundingClientRect().height<=96])`,
    ),
    [
      ['上一本：Tri', 0, true],
      ['下一本：Solo', 0, true],
    ],
    'The covers are focusable buttons that fit in the zone',
  );
  // 书尾：露出底部保险区「已看完」；进度到末页即 100%，与保险区无关。
  await js("import('./src/reader/nav.mjs').then((m) => m.toEnd())");
  await wait(() => js(`!mvCtx.motion.sliding&&Math.abs(${V}.top-${V}.max)<1`), 'at the end');
  const H = await js('reader.clientHeight');
  assert.deepEqual(
    await zone('end'),
    { top: H - 96, h: 96, text: '已看完', books: ['Tri', 'Solo'] },
    'The end shows the bottom zone',
  );
  await shot('zones-end');
  assert.equal(await js(`${V}.position().ratio`), 1);
  await js(`${V}.top=${V}.panes[0].starts[3]-reader.clientHeight`);
  assert.equal(await js(`${V}.position().ratio`), 1, 'The last page fully in view is 100%');
  await js(`${V}.top=${V}.panes[0].starts[0]`);
  assert.equal(await js(`${V}.position().ratio`), 0, 'The first page at the top is 0%');
  // 书首：回到最顶（露出顶部保险区）。
  await js("import('./src/reader/nav.mjs').then((m) => m.toStart())");
  await wait(() => js(`!mvCtx.motion.sliding&&${V}.top===0`), 'back at the very top');
  // 阅读位置仍按页：跳到第 2 页再重排，位置不变。
  await js(`${V}.jump({i:1,f:0.25})`);
  assert.deepEqual(await js(`(a=>[a.name,Math.round(a.f*100)])(${V}.anchor())`), ['001.svg', 25]);
  // 点小封面切书（同下一本）。
  await js(`${V}.jump({i:2,f:1})`);
  await js('frame()');
  const next = await js(
    `(()=>{const r=reader.querySelector('.edge-zone.end .zone-book.next').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
  );
  await click(next[0], next[1]);
  await wait(() => js(`bookTitle.textContent==='Solo'`), 'a click on the next cover opens it');
  // 单文件模式：没有保险区。
  await js('mvCtx.transport.setSingle(true)');
  await wait(() => js(`${V}.single`), 'single file mode');
  assert.deepEqual(
    await js(`[${V}.panes[0].starts[0],[...reader.querySelectorAll('.edge-zone')].every(z=>z.hidden)]`),
    [0, true],
    'No zones in single file mode',
  );
  await js('mvCtx.transport.setSingle(false)');
  await wait(() => js(`!${V}.single&&${V}.panes[0].starts[0]===96`), 'back to the strip');
  // 窗口化的长书：书尾的保险区与书坐标一致。
  await js(`addBook('Long',50,1800)`);
  await wait(() => js(`bookTitle.textContent==='Long'&&mvCtx.current?.pages.length===50`), 'the long book');
  await js('sized(1800)');
  await wait(() => js(`${V}.panes[0].starts.at(-1)>3*${LIMIT}`), 'several windows long');
  await js(`${V}.top=${V}.height`);
  await js('frame()');
  assert.ok(await js(`${V}.base>0`), 'Windowed at the end');
  assert.deepEqual(
    await js(
      `(()=>{const v=${V},z=reader.querySelector('.edge-zone.end'),r=z.getBoundingClientRect(),m=reader.getBoundingClientRect();
      return [z.hidden,Math.round(r.top-m.top-(v.panes[0].starts.at(-1)-v.top)),Math.round(v.height-v.panes[0].starts.at(-1)),Math.round(v.top-v.max)];})()`,
    ),
    [false, 0, 96, 0],
    'The bottom zone sits right after the last page in a windowed book',
  );
  // 缩略图栏：宽度夹到 SIDE_MIN，缩略图的宽度与书架书签栏单列格子相同（SIDE_MIN − 左边框 1 − 左侧 5 − 细滚动条）；
  // 视频、音频格子上的文件名不带扩展名（完整的在 aria-label）。
  await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Clips',{create:true});
    await mvMedia.write(dir,'a clip.webm',await mvMedia.webm({seconds:1,width:320,height:180}));await mvMedia.write(dir,'b song.wav',mvMedia.wav({seconds:1}));
    window.showDirectoryPicker=async()=>dir;document.querySelectorAll('[data-act="folder"]')[1].click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(
    () => js(`bookTitle.textContent==='Clips'&&preview.querySelectorAll('.page .mv-tile').length===2`),
    'the media book',
  );
  const side =
    await js(`import('./src/core/tilegrid.mjs').then(m=>({min:m.SIDE_MIN,panel:document.getElementById('panel').offsetWidth,
    cell:preview.querySelector('.page').getBoundingClientRect().width,
    names:[...preview.querySelectorAll('.page .mv-tile')].map(t=>[t.querySelector('.mid-name').textContent,t.getAttribute('aria-label').endsWith(t.closest('.page').dataset.name)])}))`);
  assert.equal(side.panel, side.min, 'A saved width below the minimum is clamped: ' + JSON.stringify(side));
  assert.ok(
    Math.abs(side.cell - (side.min - 17)) <= 1.5,
    'Thumbnails as wide as a shelf bookmark cell: ' + JSON.stringify(side),
  );
  assert.deepEqual(
    side.names,
    [
      ['a clip', true],
      ['b song', true],
    ],
    'Media names without extensions in the thumbnail bar',
  );
  return 'zones of 96px before the first and after the last page (title / "the end", previous and next covers that switch books, hidden without neighbours), to the very top / end, progress by pages, reading position by pages, none in single file mode, windowed books; thumbnail bar minimum width (clamped, thumbnails as wide as a shelf bookmark cell) and media names without extensions';
});
