// 正文首尾的保险区（reader/view.mjs 的 ZONE_H = BAR_H + 2 × BAR_GAP，内容在 reader/zones.mjs）：首页之前、末页之后各一段，随正文滚动；
// 里面是一整行书的封面，当前书在正中，两侧是往前 / 往后的书（点击切书；悬停 / 键盘聚焦弹书详情框 ctx.bookPeek）；
// 「书首」露出顶部保险区、「书尾」露出底部保险区（当前书的封面上沿有「已看完」，不被底部居中的页码浮标盖住），进度到末页即 100%；单文件模式没有保险区；窗口化的长书在书尾同样有。
// 独立临时配置 + OPFS 里现场生成的测试图（同 fold.browser.mjs），不碰任何真实数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';
import { BAR_H, BAR_GAP } from '../src/reader/limits.mjs';
import { COVER_RATIO } from '../src/shelf/bookcover.mjs';

const Z = BAR_H + 2 * BAR_GAP; // 保险区的高度，等于总控栏 / 顶部工具栏的高度加上下各一份边距
const COVER_W = Math.round(BAR_H / COVER_RATIO);

const LIMIT = 20000;
const serve = (path, data) =>
  path === 'src/reader/limits.mjs' ? String(data).replace('strip: 6000000', 'strip: ' + LIMIT) : null;

await browserTest({ name: 'zones', media: true, serve }, async ({ js, wait, click, delay, shot, cdp, move, key }) => {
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
  // 保险区里的封面：从左到右的书名（当前书记在 cur）、空位个数、当前书的「已看完」、位置与尺寸。
  const zone = (w) =>
    js(`(()=>{const z=reader.querySelector('.edge-zone.${w}');if(!z||z.hidden)return null;const r=z.getBoundingClientRect(),m=reader.getBoundingClientRect();
      const bs=[...z.querySelectorAll('.zone-book')],rs=bs.map(b=>b.getBoundingClientRect());
      return {top:Math.round(r.top-m.top),h:Math.round(r.height),gaps:z.querySelectorAll('.zone-gap').length,
        names:bs.map(b=>mvCtx.title(mvCtx.books.get(b.dataset.book))),cur:bs.findIndex(b=>b.classList.contains('cur')),
        done:z.querySelector('.zone-done')?.textContent??null,
        sizes:[...new Set(rs.map(x=>Math.round(x.width)+'x'+Math.round(x.height)))],tops:[...new Set(rs.map(x=>Math.round(x.top-r.top)))],
        center:Math.round((r.left+r.width/2)*2)/2,curCenter:Math.round(rs[bs.findIndex(b=>b.classList.contains('cur'))].left*2+rs[bs.findIndex(b=>b.classList.contains('cur'))].width)/2,
        step:Math.round(rs.length>1?rs[1].left-rs[0].right:0)};})()`);
  // 打开新书从最顶开始：顶部保险区在视窗顶，首页在它下面；只有一本书时只有当前书。
  assert.deepEqual(
    await js(`[${V}.top,${V}.panes[0].starts[0]]`),
    [0, Z],
    'A new book opens at the very top, its first page below the zone',
  );
  const solo = await zone('top');
  assert.deepEqual(
    [solo.top, solo.h, solo.names, solo.cur, solo.gaps, solo.done],
    [0, Z, ['Solo'], 0, 0, null],
    'Top zone: just the current book when it is the only one',
  );
  assert.deepEqual(
    solo.sizes,
    [COVER_W + 'x' + BAR_H],
    'Covers are BAR_H tall and as wide as the shelf cover ratio gives',
  );
  assert.deepEqual(solo.tops, [BAR_GAP], 'Covers sit BAR_GAP below the top of the zone, centred in it');
  // 另两本书：阅读列表里新添加的排在最前（Tri、Duo、Solo）；回到 Duo：Tri [Duo] Solo。
  await js(`addBook('Duo',3)`);
  await wait(() => js(`bookTitle.textContent==='Duo'`), 'the book Duo');
  await js(`addBook('Tri',3)`);
  await wait(() => js(`bookTitle.textContent==='Tri'`), 'the book Tri');
  assert.deepEqual(await js('mvCtx.readingList().map(b=>b.title)'), ['Tri', 'Duo', 'Solo']);
  await js(`mvCtx.select([...mvCtx.books.values()].find(b=>b.title==='Duo'))`);
  await wait(() => js(`bookTitle.textContent==='Duo'`), 'Duo again');
  await js('sized()');
  await js('frame()');
  const duo = await zone('top');
  assert.deepEqual(
    [duo.top, duo.h, duo.names, duo.cur, duo.gaps],
    [0, Z, ['Tri', 'Duo', 'Solo'], 1, 0],
    'The previous book on the left, the next on the right, the current one in the middle',
  );
  assert.equal(duo.step, 10, 'Covers are 10px apart');
  assert.equal(duo.curCenter, duo.center, 'The current book is exactly in the middle of the zone');
  await shot('zones-top');
  // 当前书不是按钮（不可点、不在 Tab 顺序里、不挡住边缘呼出）、没有 title；其余的是可聚焦的按钮，带书名的 aria-label（紧邻的带「上一本 / 下一本」）。
  assert.deepEqual(
    await js(
      `[...reader.querySelectorAll('.edge-zone.top .zone-book')].map(b=>[b.getAttribute('aria-label'),b.hasAttribute('title'),b.tabIndex,b.tagName,b.getAttribute('aria-current')])`,
    ),
    [
      ['上一本：Tri', false, 0, 'BUTTON', null],
      ['Duo', false, -1, 'SPAN', 'true'],
      ['下一本：Solo', false, 0, 'BUTTON', null],
    ],
  );
  // 当前书不缩放，用强调色的当前环（is-cur，样式一致性见 tiles.strip.browser.mjs）。
  assert.deepEqual(
    await js(`(()=>{const b=reader.querySelector('.edge-zone.top .zone-book.cur'),o=reader.querySelector('.edge-zone.top .zone-book:not(.cur)'),c=b.getBoundingClientRect(),d=o.getBoundingClientRect();
      return [c.height===d.height&&c.width===d.width,b.classList.contains('is-cur'),getComputedStyle(b,'::after').boxShadow.includes('rgb(255, 122, 89)'),o.classList.contains('is-cur')]})()`),
    [true, true, true, false],
  );
  // 五本书时的一整行：右边第 k 本是连按 k 次「下一本」会到的，左边同理，首尾循环；每本书整行只出现一次。
  await js(`addBook('Four',3)`);
  await wait(() => js(`bookTitle.textContent==='Four'`), 'the book Four');
  await js(`addBook('Five',3)`);
  await wait(() => js(`bookTitle.textContent==='Five'`), 'the book Five');
  const pick = async (title) => {
    await js(`mvCtx.select([...mvCtx.books.values()].find(b=>b.title==='${title}'))`);
    await wait(() => js(`bookTitle.textContent==='${title}'`), title);
    await js('sized()');
    await js('frame()');
    return zone('top');
  };
  assert.deepEqual(await js('mvCtx.readingList().map(b=>b.title)'), ['Five', 'Four', 'Tri', 'Duo', 'Solo']);
  const wide = await js(
    `import('./src/reader/zones.mjs').then(m=>m.sideCount(reader.querySelector('.edge-zone.top').clientWidth))`,
  );
  assert.ok(wide >= 2, 'The window has room for two books on each side: ' + wide);
  let z = await pick('Tri');
  assert.deepEqual([z.names.slice(0, 5), z.cur], [['Five', 'Four', 'Tri', 'Duo', 'Solo'], 2]);
  z = await pick('Solo');
  assert.deepEqual([z.names.slice(0, 5), z.cur], [['Tri', 'Duo', 'Solo', 'Five', 'Four'], 2], 'Wraps round at the end');
  // 与「下一本」同一规则：折叠规则生效时只放符合的书（图片模式下整本被折叠的书不在其中）。
  await js(`mvCtx.select([...mvCtx.books.values()].find(b=>b.title==='Tri'))`);
  await wait(() => js(`bookTitle.textContent==='Tri'`), 'Tri');
  // 书尾：露出底部保险区「已看完」；进度到末页即 100%，与保险区无关。
  await js("import('./src/reader/nav.mjs').then((m) => m.toEnd())");
  await wait(() => js(`!mvCtx.motion.sliding&&Math.abs(${V}.top-${V}.max)<1`), 'at the end');
  const H = await js('reader.clientHeight');
  const end = await zone('end');
  assert.deepEqual(
    [end.top, end.h, end.names, end.cur, end.done],
    [H - Z, Z, ['Five', 'Four', 'Tri', 'Duo', 'Solo'], 2, '已看完'],
    'The end shows the bottom zone, the current book labelled "the end"',
  );
  // 「已看完」在当前书封面的上沿（内侧），整个落在封面的上半部分，不会被底部居中的页码浮标（#hud，距窗口底 20px）盖住。
  const done =
    await js(`(()=>{const d=reader.querySelector('.edge-zone.end .zone-done').getBoundingClientRect(),c=reader.querySelector('.edge-zone.end .zone-book.cur .zone-cover').getBoundingClientRect(),
    hudTop=innerHeight-20-40;
    return {inside:d.left>=c.left&&d.right<=c.right,fromTop:Math.round(d.top-c.top),upper:d.bottom<=c.top+c.height/2,clearOfHud:d.bottom<hudTop};})()`);
  assert.deepEqual(
    [done.inside, done.fromTop >= 0 && done.fromTop <= 8, done.upper, done.clearOfHud],
    [true, true, true, true],
    'The "the end" label sits on the top edge of the current cover, inside it: ' + JSON.stringify(done),
  );
  assert.equal(end.names[end.cur], 'Tri', 'The current book is in the middle of the bottom zone as well');
  assert.equal(end.curCenter, end.center);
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
  // 点封面切书：点右边紧邻的（同下一本）；点当前书的封面不动。
  await js(`${V}.jump({i:2,f:1})`);
  await js('frame()');
  const at = (sel) =>
    js(
      `(()=>{const r=reader.querySelector('.edge-zone.end ${sel}').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
    );
  const here = await at('.zone-book.cur');
  await click(here[0], here[1]);
  await delay(300);
  assert.equal(await js('bookTitle.textContent'), 'Tri', 'The current cover does nothing');
  const next = await at('.zone-book.cur + .zone-book');
  await click(next[0], next[1]);
  await wait(() => js(`bookTitle.textContent==='Duo'`), 'a click on the next cover opens it');
  await js(`mvCtx.select([...mvCtx.books.values()].find(b=>b.title==='Solo'))`);
  await wait(() => js(`bookTitle.textContent==='Solo'`), 'Solo');
  // 单文件模式：没有保险区。
  await js('mvCtx.transport.setSingle(true)');
  await wait(() => js(`${V}.single`), 'single file mode');
  assert.deepEqual(
    await js(`[${V}.panes[0].starts[0],[...reader.querySelectorAll('.edge-zone')].every(z=>z.hidden)]`),
    [0, true],
    'No zones in single file mode',
  );
  await js('mvCtx.transport.setSingle(false)');
  await wait(() => js(`!${V}.single&&${V}.panes[0].starts[0]===${Z}`), 'back to the strip');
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
    [false, 0, Z, 0],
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
  // 悬停某本书的封面：稍等片刻弹出书详情框（没有 title）；封面图不会因悬停变成纯色块；移开、Esc、滚动收起；键盘聚焦立即弹。
  await js("import('./src/reader/nav.mjs').then((m) => m.toStart())");
  await wait(() => js(`!mvCtx.motion.sliding&&${V}.top===0`), 'top again');
  await wait(
    () => js("!!reader.querySelector('.edge-zone.top .zone-book:not(.cur) .zone-cover.has-cover')"),
    'a cover image in the zone',
    20000,
  );
  const center = (sel) =>
    js(
      `(()=>{const r=reader.querySelector('${sel}').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
    );
  const SEL = '.edge-zone.top .zone-book:not(.cur):has(.has-cover)';
  const [px, py] = await center(SEL);
  await move(px, py);
  const peek = () =>
    js(`(()=>{const c=document.querySelector('.bp');if(!c?.matches(':popover-open'))return null;const r=c.getBoundingClientRect();
      return {name:c.querySelector('.bp-name').textContent,pct:c.querySelector('.bp-pct').textContent,stats:c.querySelector('.bp-stats').textContent.trim(),
        left:r.left,right:r.right,top:r.top,w:Math.round(r.width),cover:getComputedStyle(c.querySelector('.bp-cover')).backgroundImage!=='none'}})()`);
  assert.equal(await peek(), null, 'Not shown at once: it waits for the pointer to rest');
  await wait(async () => (await peek()) !== null, 'the book card after a moment');
  const card = await peek();
  assert.equal(
    await js(`reader.querySelector('${SEL}').getAttribute('aria-label').endsWith(${JSON.stringify(card.name)})`),
    true,
    'The card is for the hovered book',
  );
  assert.deepEqual(
    [card.pct, card.stats, card.w, card.cover],
    ['0%', '3', 220, true],
    'Progress, the number of images (no zero counts), the large cover',
  );
  assert.ok(card.left >= 0 && card.right <= 800, 'Inside the window');
  const hot = await js(
    `(()=>{const c=reader.querySelector('${SEL} .zone-cover'),s=getComputedStyle(c);return [s.backgroundImage!=='none',getComputedStyle(c.parentElement).backgroundColor]})()`,
  );
  assert.deepEqual(hot, [true, 'rgba(0, 0, 0, 0)'], 'The cover picture stays on hover (no solid block over it)');
  await shot('zones-peek');
  await move(400, 500);
  await wait(async () => (await peek()) === null, 'the card goes away when the pointer leaves');
  // 评分、标签（最多 3 个，其余 +N）、书签数、说明一行：用 show 直接弹出（总控栏的按钮这样接入）。
  await js(`(()=>{const el=reader.querySelector('${SEL}'),b=mvCtx.books.get(el.dataset.book);b.rating=7.5;b.tags=['a','b','c','d'];
    window.__bk=b.bookmarks;b.bookmarks=[{id:'x',page:b.pages[0].name,f:0.5}];mvCtx.bookPeek.show(el,{book:b,note:'only among the filtered books'});})()`);
  assert.deepEqual(
    await js(`(()=>{const c=document.querySelector('.bp');return [c.matches(':popover-open'),c.querySelector('.bp-rate').textContent.trim(),
      [...c.querySelectorAll('.bp-tags .tag,.bp-more')].map(x=>x.textContent),[...c.querySelectorAll('.bp-stat')].map((x) => x.textContent),
        c.querySelector('.bp-note').textContent]})()`),
    [true, '7.5', ['a', 'b', 'c', '+1'], ['3', '1', '7.5'], 'only among the filtered books'],
    'Rating, three tags and "+N", counts without zeros, the note',
  );
  await shot('zones-peek-full');
  await js(
    `(()=>{const b=mvCtx.books.get(reader.querySelector('${SEL}').dataset.book);b.rating=undefined;b.tags=[];b.bookmarks=window.__bk;mvCtx.bookPeek.hide()})()`,
  );
  assert.equal(await peek(), null, 'hide() closes it');
  await move(px, py);
  await wait(async () => (await peek()) !== null, 'the card again');
  await key('Escape');
  await wait(async () => (await peek()) === null, 'Esc closes the card');
  await js('document.activeElement?.blur()');
  await js(`reader.querySelector('${SEL}').focus({focusVisible:true})`);
  await wait(async () => (await peek()) !== null, 'keyboard focus shows the card at once');
  await js('document.activeElement.blur()');
  await wait(async () => (await peek()) === null, 'blur hides it');
  // 窗口变窄：能放的本数随之减少（两侧对称）。
  const count = () => js("reader.querySelectorAll('.edge-zone.top .zone-book,.edge-zone.top .zone-gap').length");
  const before = await count();
  await cdp('Emulation.setDeviceMetricsOverride', { width: 520, height: 900, deviceScaleFactor: 1, mobile: false });
  await wait(async () => (await count()) < before, 'fewer covers in a narrower window');
  assert.equal((await count()) % 2, 1, 'An odd number of slots, the current book in the middle');
  assert.equal(
    await js(
      "import('./src/reader/zones.mjs').then(m=>1+2*m.sideCount(reader.querySelector('.edge-zone.top').clientWidth))",
    ),
    await count(),
  );
  await cdp('Emulation.clearDeviceMetricsOverride');
  await wait(async () => (await count()) === before, 'and back in a wide one');
  // 折叠规则生效时（图片模式折叠视频、音频）整本被折叠的书不在其中，与「下一本」一致。
  await js("mvCtx.select([...mvCtx.books.values()].find(b=>b.title==='Solo'))");
  await wait(() => js("bookTitle.textContent==='Solo'"), 'Solo');
  const names = () =>
    js(
      "[...reader.querySelectorAll('.edge-zone.top .zone-book')].map(b=>mvCtx.title(mvCtx.books.get(b.dataset.book)))",
    );
  await wait(async () => (await names()).includes('Clips'), 'Clips in the row (mixed mode)');
  await js("mvCtx.transport.setMode('comic')");
  await wait(async () => !(await names()).includes('Clips'), 'Clips folded entirely: not in the row');
  assert.equal(
    await js('mvCtx.fold.next(1).title'),
    (await names())[(await names()).indexOf('Solo') + 1],
    'The right neighbour is where "next book" goes',
  );
  await js("mvCtx.transport.setMode('mixed')");
  await wait(async () => (await names()).includes('Clips'), 'and back');
  return 'zones of BAR_H + 2 × BAR_GAP before the first and after the last page (a row of covers around the current book in the middle, wrapping, one per book, switching books on click; "the end" on the top edge of the current one), the book card on hover / focus, fewer covers in a narrow window, folded books left out, to the very top / end, progress by pages, reading position by pages, none in single file mode, windowed books; thumbnail bar minimum width (clamped, thumbnails as wide as a shelf bookmark cell) and media names without extensions';
});
