// 缩略图栏与保险区封面（图片化列表，规范 {HiBako_H}/pwa/docs/guide/ui/tile-ui.md）的一致性测试：页节点就是格子根、槽位象限、hot / bad / load 状态与组合、几何不变、节点预算、减少动态效果、
// 档位、窗口化与只更新受影响的格子；保险区封面的 cur / hot 环与 BR 槽。通用断言在 tests/tilecheck.mjs。
// 夹具现场生成（OPFS 里的 SVG、wav / webm、一个读不出的 png、书签与前置标记），不碰真实数据。观感自查：MV_SHOTS=<目录> 截图（tiles-strip-*.png）。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';
import * as tc from './tilecheck.mjs';
import { BUDGET, tierOf } from '../src/core/tilespec.ts';

await browserTest({ name: 'tilesstrip', media: true, lang: 'en-US', size: '1100,900' }, async (t) => {
  const { js, wait, delay, shot, cdp, move, settled } = t;
  await js("localStorage.setItem('mv2:preview','true');localStorage.setItem('mv2:focusMode','false');");
  await cdp('Page.reload');
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
  // 高频条纹的第一张图（做封面，保险区封面在上面也要看得出环）、几张彩色图、一段视频、一段音频、一个读不出的 png。
  const svg = (i, stripes) =>
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="840"><rect width="100%" height="100%" fill="hsl(' +
    i * 47 +
    ',60%,45%)"/>' +
    (stripes
      ? '<defs><pattern id="p" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="4" height="8" fill="#fff"/><rect x="4" width="4" height="8" fill="#000"/></pattern></defs><rect width="100%" height="100%" fill="url(#p)"/>'
      : '') +
    '<text x="50%" y="55%" font-size="240" text-anchor="middle" fill="white" font-family="sans-serif">' +
    i +
    '</text></svg>';
  const pics = Array.from({ length: 10 }, (_, i) => [String(i).padStart(2, '0') + '.svg', svg(i, i === 0)]);
  const HELP = `window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.addBook=async(name,files,extra)=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(name,{create:true});
      for(const [n,body] of files)await mvMedia.write(dir,n,new Blob([body],{type:'image/svg+xml'}));
      if(extra)await extra(dir);
      window.showDirectoryPicker=async()=>dir;const empty=document.querySelector('#empty');
      (empty.hidden?document.querySelectorAll('[data-act="folder"]')[1]:empty.querySelector('[data-act="folder"]')).click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();};`;
  await js(HELP);
  await js(
    `addBook('Mix',${JSON.stringify(pics)},async dir=>{
      await mvMedia.write(dir,'a clip.webm',await mvMedia.webm({seconds:1,width:320,height:180}));
      await mvMedia.write(dir,'b song.wav',mvMedia.wav({seconds:2}));
      await mvMedia.write(dir,'bad.png',new Blob(['not an image'],{type:'image/png'}));})`,
  );
  await wait(() => js("bookTitle.textContent==='Mix'&&mvCtx.current?.pages.length===13"), 'the book Mix');
  // 书签：一个、两个（同一页的两个位置）、一个音频书签。
  await js(`import('./src/core/store.ts').then(async({storage})=>{const b=(await storage().books.getAll()).find(b=>b.title==='Mix');b.bookmarks=[
    {id:'i1',page:'03.svg',f:0.25,created:1},{id:'i2',page:'05.svg',f:0.5,created:2},{id:'i3',page:'05.svg',f:0.8,created:3},
    {id:'m1',page:'b song.wav',t:1,created:4,name:'Bookmark1'}];await storage().books.put(b);})`);
  await cdp('Page.reload');
  await wait(() => js("bookTitle.textContent==='Mix'&&!!document.querySelector('#preview .page')"), 'reload');
  await js(HELP);
  await tc.install(t);
  const S = (name) => '#preview .page[data-name="' + name + '"]';
  // 把缩略图栏滚到某页（先发一个 wheel：读者在自己浏览缩略图，正文不会把栏拉回去），等节点与画面出现。
  const toStrip = async (name, picture = true) => {
    await js(`(async(n)=>{preview.dispatchEvent(new WheelEvent('wheel'));const s=mvCtx.view.panes[1].starts,i=mvCtx.current.pages.findIndex(p=>p.name===n);
      preview.scrollTop=Math.max(0,s[i]-40);for(let k=0;k<60&&!document.querySelector('#preview .page[data-name="'+n+'"]');k++)await frame();})(${JSON.stringify(name)})`);
    await wait(
      () =>
        js(
          `!!document.querySelector('#preview .page[data-name="${name}"]${picture ? ' .t-bk>:is(img,canvas,.mv-tile)' : ''}')`,
        ),
      name + ' is in the strip',
    );
  };
  const rectOf = (sel) =>
    js(
      `(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height,x:r.left+r.width/2,y:r.top+r.height/2}})()`,
    );
  const hover = async (sel) => {
    const r = await rectOf(sel);
    await move(r.x, r.y);
  };
  const has = (sel, cls) =>
    js(`document.querySelector(${JSON.stringify(sel)})?.classList.contains(${JSON.stringify(cls)})`);

  // ---- 1. 页节点就是格子根：.tile、数据属性、画面在 .t-bk 里，列表根有档位与悬停跟踪 ----
  await toStrip('03.svg');
  assert.deepEqual(
    await js(`(()=>{const n=document.querySelector('#preview .page[data-name="03.svg"]');return [n.classList.contains('tile'),n.dataset.kind,n.dataset.profile,n.dataset.av??null,
      n.firstElementChild.className,!!n.querySelector(':scope>.t-bk>:is(canvas,img)'),n.classList.contains('is-load'),preview.classList.contains('tile-list')]})()`),
    [true, 'page', 'lite', null, 't-bk', true, false, true],
    'The page node is the tile root; the picture is in .t-bk; no :empty placeholder is involved',
  );
  const width = await js('mvCtx.view.panes[1].el.clientWidth');
  assert.equal(await js('preview.dataset.tier'), tierOf(width), 'The tier follows the strip width: ' + width);

  // ---- 2. 槽位：书签数在 BL，页内刻线在页内的位置，节点预算，槽位不相交 ----
  await toStrip('05.svg');
  await tc.quadrants(t, S('05.svg'), ['bl']);
  assert.equal(
    await js(`document.querySelector('${S('05.svg')}>.t-bl').textContent`),
    '2',
    'Two bookmarks on the page',
  );
  assert.equal(await js(`document.querySelector('${S('05.svg')}>.t-bl use').getAttribute('href')`), '#i-bookmark');
  const ticks =
    await js(`(()=>{const n=document.querySelector('${S('05.svg')}'),k=n.querySelector(':scope>.t-tk'),h=n.getBoundingClientRect().height,ys=getComputedStyle(k).backgroundPositionY.split(',').map(parseFloat);
    return {n:ys.length/2,at:ys.slice(0,ys.length/2).map(y=>Math.round((y+1.5)/h*100)),cover:Math.abs(k.getBoundingClientRect().height-h)<=1.5}})()`);
  assert.deepEqual(
    [ticks.n, ticks.at, ticks.cover],
    [2, [50, 80], true],
    'Two tick layers at 50% and 80% of the page, in one element',
  );
  await tc.nodeBudget(t, S('05.svg'), BUDGET.lite);
  await tc.noOverlap(t, S('05.svg'));
  assert.equal(
    await js(`document.querySelector('${S('05.svg')}').children.length`),
    3,
    'bk + count + ticks: one element per kind of mark, however many bookmarks the page has',
  );

  // ---- 3. 媒体页：占位小块在 .t-bk 里（类型胶囊 BR、名称条常驻），书签数在 BL 且在名称条上方；视频同样 ----
  await toStrip('b song.wav');
  const song = S('b song.wav');
  await tc.quadrants(t, song, ['bl', 'br', 'nm']);
  await tc.noOverlap(t, song);
  await tc.nodeBudget(t, song, BUDGET.lite);
  assert.deepEqual(
    await js(
      `(()=>{const n=document.querySelector('${song}');return [n.dataset.av,n.classList.contains('t-nm-on'),!!n.querySelector(':scope>.t-bk>.mv-tile.audio'),n.querySelector('.t-bl').textContent]})()`,
    ),
    ['audio', true, true, '1'],
    'An audio page: tile root + media placeholder inside .t-bk, the count above the name bar',
  );
  await toStrip('a clip.webm');
  await tc.quadrants(t, S('a clip.webm'), ['br', 'nm']);
  await tc.noOverlap(t, S('a clip.webm'));

  // ---- 4. 读不出的页：is-bad（TR 警示，画面里仍是文件名，不灰化），加载完成后没有 is-load ----
  await toStrip('bad.png', false);
  await wait(() => has(S('bad.png'), 'is-bad'), 'the unreadable page is bad');
  const bad =
    await js(`(()=>{const n=document.querySelector('${S('bad.png')}'),w=n.querySelector(':scope>.t-warn'),T=n.getBoundingClientRect(),r=w.getBoundingClientRect(),bk=getComputedStyle(n.querySelector(':scope>.t-bk'));
    return {warn:r.left+r.width/2>T.left+T.width/2&&r.top+r.height/2<T.top+T.height/2,load:n.classList.contains('is-load'),failed:n.classList.contains('failed'),name:n.querySelector('.mid-name')?.textContent,filter:bk.filter,opacity:bk.opacity}})()`);
  assert.deepEqual(
    bad,
    { warn: true, load: false, failed: true, name: 'bad.png', filter: 'none', opacity: '1' },
    'bad: warning in TR, the name readable',
  );
  await tc.nodeBudget(t, S('bad.png'), BUDGET.lite);

  // ---- 5. 悬停：委托在列表根上，hot 环 = 全应用同一个值；几何不变 ----
  await toStrip('05.svg');
  await hover(S('05.svg'));
  await wait(() => has(S('05.svg'), 'is-hot'), 'hot follows the pointer');
  assert.equal(await js("document.querySelectorAll('#preview .is-hot').length"), 1, 'One hot tile');
  await settled();
  const stripHot = await tc.ringStyle(t, S('05.svg'));
  assert.notEqual(stripHot.ring, 'none');
  assert.equal(stripHot.opacity, '1');
  assert.equal(stripHot.tf, 'none', 'The tile is not scaled while hot');
  await shot('tiles-strip-hot');
  await tc.geometry(t, S('05.svg'), `document.querySelector('${S('05.svg')}').classList.toggle('is-bad')`, [
    S('03.svg'),
    S('b song.wav'),
  ]);
  await js(`document.querySelector('${S('05.svg')}').classList.remove('is-bad')`);
  // 离开栏：hot 清除。
  await move(5, 450);
  await wait(() => js("!document.querySelector('#preview .is-hot')"), 'hot clears when the pointer leaves');

  // ---- 6. 前置标记：落点处一条 --virt 横线（.t-el），随 range 事件出现 / 消失，只动那一页 ----
  await js(
    `(async()=>{const s=mvCtx.view.panes[0].starts,i=mvCtx.current.pages.findIndex(p=>p.name==='04.svg');mvCtx.view.top=(s[i]+s[i+1])/2-reader.clientHeight/2;await frame();await frame();await mvCtx.range.mark();})()`,
  );
  await wait(() => js("!!document.querySelector('#preview .t-el')"), 'the front mark line');
  const front =
    await js(`(()=>{const e=document.querySelector('#preview .t-el'),n=e.parentElement,r=e.getBoundingClientRect(),T=n.getBoundingClientRect(),cs=getComputedStyle(e),p=document.createElement('i');p.style.color='var(--virt)';document.body.append(p);const virt=getComputedStyle(p).color;p.remove();
    return {page:n.dataset.name,count:document.querySelectorAll('#preview .t-el').length,wide:Math.abs(r.width-T.width)<=1,thin:r.height<=3,inside:r.top>=T.top&&r.bottom<=T.bottom,colour:cs.borderTopColor===virt}})()`);
  assert.deepEqual(
    front,
    { page: '04.svg', count: 1, wide: true, thin: true, inside: true, colour: true },
    'A thin --virt line across the page',
  );
  await toStrip('04.svg');
  await tc.nodeBudget(t, S('04.svg'), BUDGET.lite);
  await shot('tiles-strip-marks');
  await js('mvCtx.range.clear()');
  await wait(() => js("!document.querySelector('#preview .t-el')"), 'the line goes with the mark');

  // ---- 7. 只更新受影响的格子：书签 / 排版 / 前置标记事件不重建图，也不重建别页的标记 ----
  await toStrip('05.svg');
  await js(`window.__keep=[document.querySelector('${S('05.svg')}>.t-bk>:is(img,canvas)'),document.querySelector('${S('05.svg')}>.t-bl>.t-chip'),document.querySelector('${S('05.svg')}>.t-tk')];
    mvCtx.emit('marks',mvCtx.current);mvCtx.emit('layout');mvCtx.emit('range')`);
  await delay(100);
  assert.equal(
    await js('window.__keep.every(e=>e.isConnected)'),
    true,
    'Nothing is rebuilt when nothing changed (picture, count, ticks keep their nodes)',
  );

  // ---- 8. 加载中：is-load（不是 :empty），读到图后撤掉；读文件被挂起时占位保持 ----
  await js(
    `window.__hold=new Promise(r=>window.__release=r);const gf=FileSystemFileHandle.prototype.getFile;FileSystemFileHandle.prototype.getFile=async function(){await __hold;return gf.call(this)};`,
  );
  await js(
    `(async()=>{preview.dispatchEvent(new WheelEvent('wheel'));const s=mvCtx.view.panes[1].starts,i=mvCtx.current.pages.findIndex(p=>p.name==='09.svg');preview.scrollTop=s[i];await frame()})()`,
  );
  await wait(() => js("!!document.querySelector('#preview .page.is-load')"), 'a page that is still loading');
  const loading = await js(
    `(()=>{const n=document.querySelector('#preview .page.is-load');return [n.querySelector('.t-bk').children.length,getComputedStyle(n.querySelector('.t-bk'),'::after').animationName,n.matches(':empty')]})()`,
  );
  assert.deepEqual(loading, [0, 't-shimmer', false], 'Loading: empty .t-bk with the shared sweep, not :empty');
  await shot('tiles-strip-load');
  await js('window.__release()');
  await wait(() => js("!document.querySelector('#preview .page.is-load')"), 'loading ends');

  // ---- 9. 减少动态效果：环层过渡为 0，切换状态不产生动画 ----
  await toStrip('05.svg');
  await tc.reducedMotion(t, S('05.svg'), `document.querySelector('${S('05.svg')}').classList.toggle('is-hot')`);

  // ---- 10. 窗口化：长书只为可见范围建页格子，每格节点数在预算内 ----
  await js(
    `addBook('Long',${JSON.stringify(Array.from({ length: 150 }, (_, i) => [String(i).padStart(3, '0') + '.svg', svg(i)]))})`,
  );
  await wait(
    () =>
      js(
        "bookTitle.textContent==='Long'&&mvCtx.current?.pages.length===150&&document.querySelectorAll('#preview .page').length>0",
      ),
    'the long book',
  );
  await wait(() => js("!!document.querySelector('#preview .page .t-bk>:is(img,canvas)')"), 'strip pictures');
  const win = await js(
    `(()=>{const ns=[...document.querySelectorAll('#preview .page')];return {n:ns.length,max:Math.max(...ns.map(n=>n.children.length))}})()`,
  );
  assert.ok(win.n > 0 && win.n < 40, 'Only the visible range (and a little around it) has tile nodes: ' + win.n);
  assert.ok(win.max <= BUDGET.lite, 'Within the node budget: ' + win.max);

  // ---- 11. 保险区封面：S 档、lite 轮廓，当前书 = cur 环（不缩放）+ aria-current，hot = 白环，组合不糊成粗框 ----
  await js(`mvCtx.select([...mvCtx.books.values()].find(b=>mvCtx.title(b)==='Mix'))`);
  await wait(() => js("bookTitle.textContent==='Mix'"), 'back to Mix');
  await js('reader.scrollTop=0');
  await wait(
    () => js("document.querySelectorAll('.edge-zone.top .zone-book').length>=2"),
    'the top zone with the neighbour',
  );
  const Z = '.edge-zone.top .zone-book';
  assert.deepEqual(
    await js(`(()=>{const z=document.querySelector('.edge-zone.top');const c=document.querySelector('${Z}.cur'),o=document.querySelector('${Z}:not(.cur)');
      return [z.dataset.tier,z.classList.contains('tile-list'),c.classList.contains('tile'),c.dataset.profile,c.classList.contains('is-cur'),c.getAttribute('aria-current'),o.classList.contains('is-cur'),
        c.getBoundingClientRect().width===o.getBoundingClientRect().width&&c.getBoundingClientRect().height===o.getBoundingClientRect().height]})()`),
    ['s', true, true, 'lite', true, 'true', false, true],
  );
  await tc.nodeBudget(t, Z + '.cur', BUDGET.lite);
  await tc.noOverlap(t, Z + '.cur');
  // cur 环：强调色；cur + hot 保持一个强调环并加一条白线；任何状态下不缩放。
  await settled();
  const cur = await tc.ringStyle(t, Z + '.cur');
  assert.ok(
    cur.ring.includes('rgb(255, 122, 89)') && cur.opacity === '1' && cur.tf === 'none',
    'The current cover has the accent ring: ' + cur.ring,
  );
  await hover(Z + '.cur');
  await wait(() => has(Z + '.cur', 'is-hot'), 'the current cover is hot as well');
  await settled();
  const both = await tc.ringStyle(t, Z + '.cur');
  assert.ok(
    both.ring.includes('rgb(255, 122, 89)') && both.ring.includes('rgb(255, 255, 255)'),
    'cur + hot: accent ring with a white line inside: ' + both.ring,
  );
  assert.notEqual(both.ring, cur.ring);
  assert.equal((both.ring.match(/rgb\(255, 122, 89\)/g) ?? []).length, 1, 'One accent ring, not two stacked rings');
  await shot('tiles-strip-zone-cur-hot');
  // 邻书：hot = 与缩略图栏同一个白环；几何不变。
  await hover(Z + ':not(.cur)');
  await wait(() => has(Z + ':not(.cur)', 'is-hot'), 'the neighbour is hot');
  await settled();
  const zoneHot = await tc.ringStyle(t, Z + ':not(.cur)');
  assert.equal(zoneHot.ring, stripHot.ring, 'The same hot ring as in the thumbnail strip');
  assert.equal(zoneHot.lift, stripHot.lift, 'The same lift');
  assert.equal(await js('document.querySelectorAll(".edge-zone .is-hot").length'), 1, 'One hot cover');
  await shot('tiles-strip-zone-hot');
  // 离开：hot 清除（下面的几何、减少动态效果两项手动切换类，放在最后）。
  await move(5, 450);
  await wait(() => js("!document.querySelector('.edge-zone .is-hot')"), 'hot clears');
  await tc.geometry(t, Z + ':not(.cur)', `document.querySelector('${Z}:not(.cur)').classList.toggle('is-hot')`, [
    Z + '.cur',
  ]);
  await tc.reducedMotion(t, Z + '.cur', `document.querySelector('${Z}.cur').classList.toggle('is-hot')`);
  return 'The strip page is the tile root (slots, hot / bad / load, front line, ticks in one element, windowed, budget); zone covers (cur ring + hot ring + combination, S tier)';
});
