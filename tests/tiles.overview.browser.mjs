// 全屏缩略图的格子一致性（{HiBako_H}/pwa/docs/guide/ui/tile-ui.md，ui/tilekit.*，tests/tilecheck.mjs）：槽位象限、hot / cur / pick / bad / load 的样式与组合（与同样状态的探针格子逐值比较）、
// 状态不改变几何、节点预算、减少动态效果、悬停经列表根的委托（格子上没有监听、不挂 pointermove、滚动中不更新悬停、键盘移动后静止的指针不抢选中）、
// 虚拟书页的「在原书中显示」在 TR 且按需创建、折叠块的状态画在 .fold-tile 上。
// 独立临时配置 + OPFS 里现场生成的「花哨」测试图（高频条纹、白、黑、强调色近色、渐变）与音频、视频，不读取用户的任何数据。
// 观感自查：MV_SHOTS=<目录> 时存 tiles-overview-*.png。
import assert from 'node:assert/strict';
import { browserTest, answerConfirm } from './harness.mjs';
import * as tc from './tilecheck.mjs';
import { BUDGET } from '../src/core/tilespec.ts';

await browserTest({ name: 'tiles-overview', media: true, lang: 'en-US', size: '1280,900' }, async (t) => {
  const { js, wait, delay, cdp, key, shot, settled } = t;
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
  await js(answerConfirm(true));
  await tc.install(t);
  // 书 Src A：i0–i7 八张花哨的图、i8.png 读不出的图、s.wav 音频、t.webm 视频；Long：120 张小图。
  await js(String.raw`window.fancy=i=>{const kinds=[
      '<defs><pattern id="p" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="2" height="4" fill="#fff"/><rect x="2" width="2" height="4" fill="#000"/></pattern></defs><rect width="100%" height="100%" fill="url(#p)"/>',
      '<rect width="100%" height="100%" fill="#fff"/>',
      '<rect width="100%" height="100%" fill="#000"/>',
      '<rect width="100%" height="100%" fill="#ff7a59"/><circle cx="300" cy="450" r="200" fill="#2f7dff"/>',
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fde68a"/><stop offset=".5" stop-color="#f97316"/><stop offset="1" stop-color="#1e3a8a"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>',
      '<defs><pattern id="c" width="12" height="12" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#fff"/><rect x="6" y="6" width="6" height="6" fill="#e33"/></pattern></defs><rect width="100%" height="100%" fill="url(#c)"/>'];
      return new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900">'+kinds[i%kinds.length]+'</svg>'],{type:'image/svg+xml'})};
    window.addBook=async(name,build)=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(name,{create:true});await build(dir);
      window.showDirectoryPicker=async()=>dir;const empty=document.querySelector('#empty');
      (empty.hidden?document.querySelectorAll('[data-act="folder"]')[1]:empty.querySelector('[data-act="folder"]')).click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();}`);
  await js(String.raw`addBook('Src A',async dir=>{for(let i=0;i<8;i++)await mvMedia.write(dir,'i'+i+'.svg',fancy(i));
    await mvMedia.write(dir,'i8.png',new Blob([new Uint8Array(512).fill(9)],{type:'image/png'}));
    await mvMedia.write(dir,'s.wav',mvMedia.wav({seconds:1}));await mvMedia.write(dir,'t.webm',await mvMedia.webm({seconds:1}))})`);
  await wait(() => js("bookTitle.textContent==='Src A'&&mvCtx.current.pages.length===11"), 'the book Src A');
  await js(
    String.raw`addBook('Long',async dir=>{for(let i=0;i<120;i++)await mvMedia.write(dir,'p'+String(i).padStart(3,'0')+'.svg',fancy(i))})`,
  );
  await wait(() => js("bookTitle.textContent==='Long'&&mvCtx.current.pages.length===120"), 'the book Long');
  const vm = (code) =>
    js(String.raw`(async()=>{const {books}=await import('./src/core/books.ts');const {select}=await import('./src/reader/session.ts');const ctx=window.mvCtx;
      const byTitle=(s)=>[...books.values()].find(b=>b.title===s);${code}})()`);
  // Src A 的 i2 上有一个书签；虚拟书 Mix：来自 Src A 的 i0、s.wav、t.webm、i3。
  await vm(String.raw`const A=byTitle('Src A'),pg=n=>A.pages.find(p=>p.name===n);
    A.bookmarks=[{id:'b1',page:'i2.svg',y:0.2,t:null,created:Date.now()}];await ctx.persist(A);ctx.emit('marks',A);
    ctx.virtual.create({title:'Mix',items:['i0.svg','s.wav','t.webm','i3.svg'].map(n=>({book:A,page:pg(n)}))});return 1`);
  const open = async (title, n) => {
    await vm('select(byTitle(' + JSON.stringify(title) + '));return 1');
    await wait(() => js('bookTitle.textContent===' + JSON.stringify(title)), 'the book ' + title);
    await js('mvCtx.overview.thumbs.open()');
    await wait(() => js('overview.open&&document.querySelectorAll(".ov-item").length>=' + n), 'the overview opens');
    await settled();
  };
  const close = () =>
    js(
      "new Promise(r=>{overview.addEventListener('close',()=>setTimeout(r),{once:true});mvCtx.overview.thumbs.close(true)})",
    );
  const Q = (sel) => 'document.querySelector(' + JSON.stringify(sel) + ')';
  const cell = (i) => '.ov-item[data-i="' + i + '"]';
  const listeners = async (sel) => {
    const { result } = await cdp('Runtime.evaluate', {
      expression: 'document.querySelector(' + JSON.stringify(sel) + ')',
    });
    return (await cdp('DOMDebugger.getEventListeners', { objectId: result.objectId })).listeners.map((l) => l.type);
  };
  const rclick = async (i, shift = false) => {
    const [x, y] = await js(
      "(()=>{const n=document.querySelector('" +
        cell(i) +
        "');n.scrollIntoView({block:'nearest'});const r=n.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()",
    );
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', {
        type,
        button: 'right',
        buttons: type === 'mousePressed' ? 2 : 0,
        clickCount: 1,
        x,
        y,
        modifiers: shift ? 8 : 0,
      });
    await delay(30);
  };
  const hotIdx = () =>
    js(
      '[...document.querySelectorAll(".ov-item.is-hot,.ov-item.fold>.is-hot")].map(n=>+n.closest(".ov-item").dataset.i)',
    );
  const curIdx = () =>
    js(
      '[...document.querySelectorAll(".ov-item.is-cur,.ov-item.fold>.is-cur")].map(n=>+n.closest(".ov-item").dataset.i)',
    );
  // 与格子同样状态的探针（tilekit 的格子，不经列表代码）：逐值比较环层与罩层的计算样式。
  const probe = async (name, classes) =>
    js(
      "(()=>{const g=document.querySelector('.ov-grid'),e=document.createElement('div');e.className='tile probe " +
        name +
        ' ' +
        classes +
        "';e.style.cssText='position:absolute;left:0;top:0;width:60px;height:80px;visibility:hidden';g.append(e)})()",
    );
  const same = (i, name, keys) => tc.sameStyle(t, { sel: cell(i) }, { sel: '.probe.' + name }, keys);

  // ===== Src A：槽位、状态、几何、预算 =====
  await open('Src A', 11);
  await wait(
    () =>
      js(
        'document.querySelectorAll(".ov-item .ov-img>:is(img,canvas)").length>=8&&!document.querySelector(".ov-item.is-load:not([data-av=video]):not([data-av=audio])")',
      ),
    'the images load',
  );
  assert.equal(await js('document.querySelector(".ov-grid").dataset.tier'), 'l', 'Full-screen cells are the l tier');
  // 悬停是列表根上的委托：格子上没有监听，列表根有 pointerover / focusin，没有 pointermove（锁住期间只临时挂一个，真的动一下鼠标即摘掉）。
  assert.deepEqual(await listeners(cell(1)), [], 'No listener on a cell');
  let gl = await listeners('.ov-grid');
  assert.ok(gl.includes('pointerover') && gl.includes('focusin'), 'Delegated hover on the list root: ' + gl);
  // 打开时选中项 = 阅读位置页 = i0：cur + hot 同时在这一格，aria-current。
  assert.deepEqual(await hotIdx(), [0]);
  assert.deepEqual(await curIdx(), [0]);
  assert.equal(await js('' + Q(cell(0)) + '.getAttribute("aria-current")'), 'page');
  await key('ArrowRight');
  await key('ArrowRight');
  assert.deepEqual(await hotIdx(), [2], 'Keyboard moves the selection (hot)');
  assert.deepEqual(await curIdx(), [0], 'The reading page keeps its cur ring');
  // 槽位：i2 有书签（BL 书签数）；hot 时名称条出现、BL 淡出；页码与书签数不重叠。
  await settled();
  await tc.quadrants(t, cell(2), ['bl', 'nm']);
  await tc.noOverlap(t, cell(2));
  assert.equal(await js('' + Q(cell(2) + ' .ov-mk') + '.textContent'), '1');
  // 状态样式与探针逐值相同：hot、cur、cur + hot。
  await probe('hot', 'is-hot');
  await probe('cur', 'is-cur');
  await probe('curhot', 'is-cur is-hot');
  await probe('pickcurhot', 'is-picked is-cur is-hot');
  await probe('pick', 'is-picked');
  await settled();
  await same(2, 'hot');
  await same(0, 'cur', ['ring', 'lift', 'tint']);
  // 点选：右键 i0（阅读位置页，同时是选中项）→ pick + cur + hot 三个通道同时可见；再选 i3、i4。
  await rclick(0);
  await rclick(3);
  await rclick(4);
  await settled();
  assert.deepEqual(await js('[...document.querySelectorAll(".ov-item.is-picked")].map(n=>+n.dataset.i)'), [0, 3, 4]);
  await rclick(0); // 取消 i0 再选回来，看选中项落在 i0 上
  await rclick(0);
  await wait(async () => (await hotIdx())[0] === 0, 'the pointer cell is selected');
  await settled();
  await same(0, 'pickcurhot');
  await tc.quadrants(t, cell(0), ['tl', 'bl', 'nm']);
  await tc.noOverlap(t, cell(0));
  assert.equal(
    await js('getComputedStyle(' + Q(cell(3) + ' .t-tick') + ').opacity'),
    '1',
    'The tick is shown on a picked cell',
  );
  await same(3, 'pick', ['tint']);
  // 几何：状态切换（含全部状态同时出现）不改变格子与邻居的矩形，也不缩放。
  await tc.geometry(
    t,
    cell(1),
    "document.querySelector('" + cell(1) + "').classList.add('is-hot','is-cur','is-picked')",
    [cell(0), cell(2), cell(1 + 7)],
  );
  await js("document.querySelector('" + cell(1) + "').classList.remove('is-hot','is-cur','is-picked')");
  // 节点预算：满配的格子（页码、书签数、勾、名称条、前置标记、异常标记）不超过 full 的上限。
  await js("mvCtx.range.front=()=>({book:mvCtx.current,page:mvCtx.current.pages[2]});mvCtx.emit('range')");
  await wait(() => js('!!' + Q(cell(2) + '>.t-el') + ''), 'the front mark');
  await tc.quadrants(t, cell(2), ['el']);
  await tc.nodeBudget(t, cell(2), BUDGET.full);
  await rclick(2);
  await tc.nodeBudget(t, cell(2), BUDGET.full);
  await js("mvCtx.range.front=()=>null;mvCtx.emit('range')");
  // 读不出的图（i8.png）：bad = 画面灰化 + TR 异常标记，没有 load。
  await wait(() => js('' + Q(cell(8)) + '.classList.contains("is-bad")'), 'the broken page is bad');
  assert.equal(await js('' + Q(cell(8)) + '.classList.contains("is-load")'), false);
  assert.equal(await js('getComputedStyle(' + Q(cell(8) + '>.t-bk') + ').filter'), 'grayscale(1)');
  assert.equal(
    await js(
      '(n=>{const w=n.querySelector(":scope>.t-warn").getBoundingClientRect(),r=n.getBoundingClientRect();return w.left+w.width/2>r.left+r.width/2&&w.top+w.height/2<r.top+r.height/2})(' +
        Q(cell(8)) +
        ')',
    ),
    true,
    'The warning mark is in the top-right quadrant',
  );
  // 音频、视频：类型胶囊与文件名条在占位小块里（BR + 常驻名称条），页码（BL）在名称条上方，hot 时出现，且互不重叠。
  await key('End');
  await wait(
    () => js("document.querySelector('" + cell(10) + "')?.classList.contains('is-hot')"),
    'the video cell is selected',
  );
  await key('ArrowLeft');
  await wait(
    () => js("document.querySelector('" + cell(9) + "')?.classList.contains('is-hot')"),
    'the audio cell is selected',
  );
  await settled();
  await tc.quadrants(t, cell(9), ['bl', 'br', 'nm']);
  await tc.noOverlap(t, cell(9));
  assert.equal(
    await js('getComputedStyle(' + Q(cell(9) + ' .ov-n') + ').opacity'),
    '1',
    'The page number shows on the selected media cell',
  );
  assert.equal(
    await js(
      '(n=>{const b=n.querySelector(":scope>.t-bl").getBoundingClientRect(),m=n.querySelector(".t-nm").getBoundingClientRect();return b.bottom<=m.top+0.5})(' +
        Q(cell(9)) +
        ')',
    ),
    true,
    'The page number sits above the media name bar',
  );
  await tc.nodeBudget(t, cell(9), BUDGET.full);
  await tc.nodeBudget(t, cell(10), BUDGET.full);
  // 减少动态效果：环层、勾、名称条没有过渡，切换状态不产生动画。
  await tc.reducedMotion(t, cell(1), "document.querySelector('" + cell(1) + "').classList.toggle('is-hot')");
  await js("document.querySelector('" + cell(1) + "').classList.remove('is-hot')");
  // 观感：当前 / 悬停 / 多选任意组合在花哨的图上不糊成粗框。
  await key('Home');
  await key('ArrowRight');
  await settled();
  await delay(200);
  await shot('tiles-overview-states');

  // ===== 虚拟书 Mix：在原书中显示按钮在 TR，按需创建 =====
  await close();
  await open('Mix', 4);
  assert.equal(
    await js('document.querySelectorAll(".ov-origin").length'),
    1,
    'Only the selected cell has built its button',
  );
  await tc.quadrants(t, cell(0), ['tr']);
  assert.equal(
    await js('' + Q(cell(0) + '>.t-tr>.ov-origin') + '.getAttribute("aria-label")').then((s) =>
      s.startsWith('Show in the original book'),
    ),
    true,
  );
  await key('ArrowRight');
  assert.equal(await js('document.querySelectorAll(".ov-origin").length'), 2, 'Built on the first hot');
  await rclick(1);
  await rclick(3);
  await settled();
  await tc.quadrants(t, cell(1), ['tl', 'tr']);
  await tc.noOverlap(t, cell(1));
  await shot('tiles-overview-virtual');
  await close();

  // ===== Long：窗口化与悬停委托 =====
  await open('Long', 20);
  const count = await js('document.querySelectorAll(".ov-item").length');
  assert.ok(count > 0 && count < 120, 'Only the visible range is built: ' + count);
  assert.deepEqual(await listeners(cell(1)), [], 'Still no listener on a cell');
  // 真的移动一下鼠标：悬停格子成为选中项，临时的 pointermove 监听摘掉。
  const [px, py] = await js(
    "(()=>{const r=document.querySelector('" +
      cell(9) +
      "').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()",
  );
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px - 20, y: py });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py });
  await wait(async () => (await hotIdx())[0] === 9, 'the hovered cell is selected');
  assert.ok(!(await listeners('.ov-grid')).includes('pointermove'), 'No pointermove listener on the list root');
  // 滚动中不更新悬停：滚动的同一个任务里悬停格不变；停下后按指针位置核对一次。
  const sameTask = await js(
    "(()=>{const sc=document.querySelector('.ov-scroll');sc.scrollTop+=300;return [...document.querySelectorAll('.ov-item.is-hot')].map(n=>+n.dataset.i)})()",
  );
  assert.deepEqual(sameTask, [9], 'Hover is not updated by scrolling');
  await wait(async () => {
    const under = await js(
      '(e=>e&&+e.closest(".ov-item")?.dataset.i)(document.elementFromPoint(' + px + ',' + py + '))',
    );
    return under != null && (await hotIdx())[0] === under;
  }, 'hover settles on the cell under the pointer after scrolling');
  // 键盘移动选中后，静止的指针不抢选中（滚动把别的格子移到指针下也一样）。
  await key('End');
  await wait(async () => (await hotIdx())[0] === 119, 'End selects the last cell');
  await delay(400);
  assert.deepEqual(await hotIdx(), [119], 'A stationary pointer does not steal the selection');
  await close();
  return 'full-screen thumbnail tiles: slots, hot / cur / pick / bad states and combinations match the shared kit, geometry unchanged, node budget, reduced motion, delegated hover (no per-cell listeners, no pointermove, scroll suppression), origin button in TR built on demand';
});
