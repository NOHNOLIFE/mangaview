// 全屏缩略图的多选与编辑（reader/overview-pick.mjs、overview-pages.mjs、overview-sheet.mjs）：右键点选（Shift 选一段、折叠块点不中）、批量操作菜单、
// Esc 先取消点选、关闭即退出多选、搜索把页滤掉即取消点选；虚拟书格子上的「在原书中显示」、移到开头 / 末尾、移除（确认、书签随页）、
// 编辑后按页名对应格子并留在原来的页上、拖动排序（插入位置、自动滚动、Esc 取消、有搜索时不可用）、失效的页（标题行说明与移除）、前置标记。
// 独立临时配置 + OPFS 里生成的测试图与音频，不读取用户的任何数据。
import assert from 'node:assert/strict';
import { browserTest, answerConfirm } from './harness.mjs';

await browserTest(
  { name: 'overviewpick', media: true, lang: 'en-US' },
  async ({ js, wait, delay, cdp, key, shot, settled }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    await js(answerConfirm(true));
    // 书：Src A（8 张图 + 1 段音频）、Src B（3 张图）、Long（60 张图）。
    await js(`window.addBook=async(name,n,wav)=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(name,{create:true});
    for(let i=0;i<n;i++)await mvMedia.write(dir,'p'+i+'.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="hsl('+(i*37+name.length*50)+',55%,40%)"/></svg>'],{type:'image/svg+xml'}));
    if(wav)await mvMedia.write(dir,'p9.wav',mvMedia.wav({seconds:1}));
    window.showDirectoryPicker=async()=>dir;const empty=document.querySelector('#empty');
    (empty.hidden?document.querySelectorAll('[data-act="folder"]')[1]:empty.querySelector('[data-act="folder"]')).click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();}`);
    for (const [name, n, wav] of [
      ['Src A', 8, true],
      ['Src B', 3, false],
      ['Long', 60, false],
    ]) {
      await js(`addBook(${JSON.stringify(name)},${n},${wav})`);
      await wait(
        () => js(`bookTitle.textContent==='${name}'&&mvCtx.current.pages.length===${n + (wav ? 1 : 0)}`),
        'the book ' + name,
      );
    }
    // 在页面里执行 code（可用 books、select、ctx、byTitle）。
    const vm = (code) =>
      js(`(async()=>{const {books}=await import('./src/core/books.mjs');const {select}=await import('./src/reader/session.mjs');const ctx=window.mvCtx;
      const byTitle=(s)=>[...books.values()].find(b=>b.title===s);${code}})()`);
    const open = async () => {
      await js('mvCtx.overview.thumbs.open()');
      await wait(() => js('overview.open&&document.querySelectorAll(".ov-item").length>0'), 'the overview opens');
    };
    // 立即关闭，并等到对话框的 close 事件（清理在那里）处理完，免得紧接着的重新打开被它清掉。
    const close = async () => {
      await js(
        "new Promise(r=>{overview.addEventListener('close',()=>setTimeout(r),{once:true});mvCtx.overview.thumbs.close(true)})",
      );
    };
    // 格子的中心（先滚进可见范围）。
    const center = (sel) =>
      js(
        `(()=>{const n=document.querySelector(${JSON.stringify(sel)});n.scrollIntoView({block:'nearest'});const r=n.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2,r.left,r.right,r.top,r.bottom];})()`,
      );
    const cell = (i) => `.ov-item[data-i="${i}"]`;
    const mouse = (type, x, y, extra = {}) =>
      cdp('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        clickCount: 1,
        ...extra,
      });
    const rclick = async (sel, shift = false) => {
      const [x, y] = await center(sel);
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
    const picked = () =>
      js('[...document.querySelectorAll(".ov-item.is-picked")].map(n=>+n.dataset.i).sort((a,b)=>a-b)');
    const badge = () => js('document.querySelector(".ov-bulk .nbadge").textContent');
    const menu = async () => {
      await js('document.querySelector(".ov-bulk").click()');
      await wait(() => js('document.querySelector(".ov-bulk-pop").matches(":popover-open")'), 'the batch menu');
      return js(
        `[document.querySelector('.ov-bulk-pop .bulk-head p').textContent,...[...document.querySelectorAll('.ov-bulk-pop .bulk-actions button:not(.bulk-exit)')].map(b=>b.textContent)]`,
      );
    };
    const closeMenu = () => js('document.querySelector(".ov-bulk-pop").hidePopover()');
    const choose = async (label) => {
      await js(
        `[...document.querySelectorAll('.ov-bulk-pop .bulk-actions button')].find(b=>b.textContent.startsWith(${JSON.stringify(label)})).click()`,
      );
    };
    // 带虚拟键码的按键（对话框的 Esc 关闭是浏览器按虚拟键码触发的 cancel）。
    const press = async (k) => {
      const p = { key: k, code: k, windowsVirtualKeyCode: 27 };
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...p });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
    };
    const order = (title) => vm(`return byTitle(${JSON.stringify(title)}).pages.map(p=>p.ref?.page??p.name)`);
    const tags = () => js('[...document.querySelectorAll(".ov-item:not(.fold)")].map(n=>n.dataset.name).sort().join()');

    // ===== 普通的书：Src A =====
    await vm("select(byTitle('Src A'))");
    await wait(() => js("bookTitle.textContent==='Src A'"));
    await open();
    // 标题行：批量操作在显示模式按钮右侧、书架按钮左侧；没有点选时菜单只有一句提示。
    const row = () =>
      js(
        `['.ov-layout','.ov-bulk','.ov-shelf','.ov-find'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return [s,r.left,r.top,r.width,r.height].join(' ');})`,
      );
    await settled(); // 开启的过渡结束（排版取整前的 scale 动画）
    const row0 = await row();
    assert.ok(
      await js(
        `(()=>{const x=s=>document.querySelector(s).getBoundingClientRect();return x('.ov-bulk').left>=x('.ov-layout').right&&x('.ov-shelf').left>=x('.ov-bulk').right;})()`,
      ),
      'The batch button sits between the display mode and the shelf buttons',
    );
    assert.deepEqual(await menu(), ['Right-click pages to select them for batch actions']);
    await closeMenu();
    assert.equal(await badge(), '');
    assert.equal(await js('document.querySelector(".ov-note").hidden'), true, 'No note on a normal book');
    assert.equal(
      await js('document.querySelector(".ov-title .virt-mark")'),
      null,
      'No virtual book mark on a normal book',
    );
    assert.equal(await js('document.querySelectorAll(".ov-origin").length'), 0, 'No origin buttons on a normal book');

    // 右键点选 / 取消；Shift+右键选一段；左键仍是跳转。
    await rclick(cell(1));
    assert.deepEqual(await picked(), [1]);
    assert.equal(await badge(), '1');
    assert.equal(
      await js(
        `document.querySelector('${cell(1)} > .t-tick')!==null&&document.querySelector('${cell(1)}').getAttribute('aria-description')`,
      ),
      'Selected',
    );
    await settled();
    assert.equal(
      await js(`getComputedStyle(document.querySelector('${cell(1)} > .t-tick')).opacity`),
      '1',
      'The picked cell shows the tick (top-left)',
    );
    await rclick(cell(4), true);
    assert.deepEqual(await picked(), [1, 2, 3, 4], 'Shift+right-click picks the run from the last pick');
    await rclick(cell(2));
    assert.deepEqual(await picked(), [1, 3, 4], 'A picked cell is toggled off');
    assert.equal(await badge(), '3');
    assert.deepEqual(await row(), row0, 'Picking moves nothing in the title row');
    // 菜单：已选 3 页；普通的书只有「添加到虚拟书」。
    assert.deepEqual(await menu(), ['Selected pages: 3', 'Add to a virtual book (3)']);
    await closeMenu();
    // 「添加到虚拟书」：按显示顺序把点选的页交给 ctx.addTo.open；返回 null（取消）时点选保留，成功后退出多选。
    await js(
      'window.added=[];mvCtx.addTo.open=async(items)=>{added.push(items.map(i=>i.book.title+"/"+i.page.name));return window.addResult}',
    );
    await js('window.addResult=null');
    await menu();
    await choose('Add to a virtual book');
    await wait(() => js('added.length===1'));
    assert.deepEqual(await js('added[0]'), ['Src A/p1.svg', 'Src A/p3.svg', 'Src A/p4.svg']);
    assert.deepEqual(await picked(), [1, 3, 4], 'Cancelled: the picks stay');
    await js('window.addResult={}');
    await menu();
    await choose('Add to a virtual book');
    await wait(() => js('added.length===2'));
    await wait(async () => (await picked()).length === 0);
    assert.equal(await badge(), '', 'Added: multi-select ends');
    // Esc：先取消全部点选，再关闭；搜索框里的 Esc 仍先清空搜索。
    await rclick(cell(0));
    await rclick(cell(2));
    await js('document.querySelector(".ov-find input").focus()');
    await js(`(i=>{i.value='p';i.dispatchEvent(new Event('input'))})(document.querySelector('.ov-find input'))`);
    assert.deepEqual(await picked(), [0, 2], 'Searching keeps the picks that are still in the results');
    await press('Escape');
    await wait(() => js('document.querySelector(".ov-find input").value===""'));
    assert.deepEqual(await picked(), [0, 2], 'Esc in the search box clears only the search');
    await js('overview.querySelector(".ov-scroll").focus()');
    await press('Escape');
    await wait(async () => (await picked()).length === 0);
    assert.equal(await js('overview.open'), true, 'The first Esc only cancels the picks');
    await press('Escape');
    await wait(() => js('!overview.open'), 'The second Esc closes');
    // 搜索把页滤掉即取消它的点选；Shift+右键只在结果内。
    await open();
    await rclick(cell(0));
    await rclick(cell(5));
    await js(`(i=>{i.value='p5';i.dispatchEvent(new Event('input'))})(document.querySelector('.ov-find input'))`);
    await wait(() => js('document.querySelectorAll(".ov-item").length===1'));
    assert.deepEqual(await picked(), [5], 'Pages filtered out are no longer picked');
    await js(`(i=>{i.value='';i.dispatchEvent(new Event('input'))})(document.querySelector('.ov-find input'))`);
    await wait(() => js('document.querySelectorAll(".ov-item").length===9'));
    assert.deepEqual(await picked(), [5]);
    // 左键跳转并关闭；关闭即退出多选。
    const [x, y] = await center(cell(7));
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, x, y);
    await wait(() => js('!overview.open'), 'A left click jumps and closes');
    await open();
    assert.deepEqual(await picked(), [], 'Closing leaves multi-select');
    assert.equal(await badge(), '');
    // 批量操作菜单开着时按 Esc 只收起菜单；切书即退出多选。
    await rclick(cell(2));
    await menu();
    await press('Escape');
    await wait(() => js('!document.querySelector(".ov-bulk-pop").matches(":popover-open")'), 'Esc closes the menu');
    await delay(100);
    assert.equal(await js('overview.open'), true, 'Esc with the menu open does not close the overview');
    assert.deepEqual(await picked(), [2], 'Nor does it cancel the picks');
    await vm("select(byTitle('Src B'))");
    await wait(
      () =>
        js(
          "document.querySelector('.ov-title').textContent==='Src B'&&document.querySelectorAll('.ov-item').length===3",
        ),
      'the overview follows the new book',
    );
    assert.deepEqual(await picked(), [], 'Changing books leaves multi-select');
    assert.equal(await badge(), '');
    await vm("select(byTitle('Src A'))");
    await wait(() => js("document.querySelector('.ov-title').textContent==='Src A'"));
    await close();
    // 全屏书架书签没有批量操作。
    assert.equal(
      await js('document.querySelector("#shelfOverview")!==null&&document.querySelector("#shelfOverview .ov-bulk")'),
      null,
      'Full-screen shelf bookmarks have no batch button',
    );
    // 折叠块点不中（图片模式下音频被折叠）。
    await js("mvCtx.transport.setMode('comic')");
    await wait(() => js('!!mvCtx.fold.hidden(8)'), 'the audio page is folded');
    await open();
    await wait(() => js('document.querySelectorAll(".ov-item.fold").length===1'), 'the audio page is a fold block');
    const fold = await js('document.querySelector(".ov-item.fold").dataset.i');
    await rclick('.ov-item.fold');
    assert.deepEqual(await picked(), [], 'A fold block cannot be picked');
    await rclick(cell(3));
    await rclick('.ov-item.fold', true);
    assert.deepEqual(await picked(), [3], 'Shift+right-click on a fold block does nothing either: ' + fold);
    await press('Escape');
    await close();
    await js("mvCtx.transport.setMode('mixed')");

    // ===== 虚拟书：Mix =====
    // 三个片段：A 的 p0–p2、A 的 p4–p5、B 的 p0–p1；p3 的书签用来看「移除」时书签随页。
    await vm(`const A=byTitle('Src A'),B=byTitle('Src B'),pg=(b,n)=>b.pages.find(p=>p.name===n);
    const v=ctx.virtual.create({title:'Mix',items:['p0.svg','p1.svg','p2.svg'].map(n=>({book:A,page:pg(A,n)}))});
    ctx.virtual.append(v,['p4.svg','p5.svg'].map(n=>({book:A,page:pg(A,n)})));
    ctx.virtual.append(v,['p0.svg','p1.svg'].map(n=>({book:B,page:pg(B,n)})));
    v.bookmarks=[{id:'bm4',page:v.pages[4].name,y:0.3,t:null,created:Date.now()}];
    select(v);return v.pages.length`);
    await wait(() => js("bookTitle.textContent==='Mix'"));
    // 阅读位置在第 5 页（序号 4）：编辑之后仍留在这一页上（按页名）。
    const here = await vm(
      `const v=byTitle('Mix');ctx.view.place({i:4,f:0.5});await new Promise(r=>setTimeout(r,200));return ctx.view.anchor().name===v.pages[4].name&&v.pages[4].name`,
    );
    assert.ok(here, 'The reading position is on the 5th page');
    await open();
    assert.equal(await js('document.querySelector(".ov-title").textContent'), 'Mix');
    assert.equal(
      await js('document.querySelectorAll(".ov-title .virt-mark").length'),
      1,
      'The virtual book mark sits before the title',
    );
    // 「在原书中显示」在右上角的按钮组里，按需创建（格子第一次成为选中项时才建），只在选中 / 悬停的格子上显示。
    assert.equal(
      await js('document.querySelectorAll(".ov-item > .t-tr > .ov-origin").length'),
      1,
      'Only the selected cell has built its button',
    );
    {
      const [x, y] = await center(cell(5));
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    }
    await wait(() => js(`document.querySelector('${cell(5)}').classList.contains('is-hot')`));
    await settled();
    assert.deepEqual(
      await js(
        `[...document.querySelectorAll('.ov-origin')].filter(b=>getComputedStyle(b.parentNode).opacity==='1').map(b=>+b.closest('.ov-item').dataset.i)`,
      ),
      [5],
      'Only the pointed cell shows it',
    );
    assert.equal(await js(`document.querySelector('${cell(5)} .ov-origin').title`), 'Show in the original book: Src B');
    await shot('pick-virtual');
    // 虚拟书的菜单：添加、移到开头 / 末尾、移除。
    await rclick(cell(0));
    await rclick(cell(1));
    assert.deepEqual(await menu(), [
      'Selected pages: 2',
      'Add to a virtual book (2)',
      'Move to start (2)',
      'Move to end (2)',
      'Remove (2)',
    ]);
    await shot('pick-menu');
    // 移到末尾：保持它们之间的先后；格子按页名对应（没动的格子是同一个元素），阅读位置与选中项留在原来的页上。
    await js(`window.keepNode=document.querySelector('${cell(5)}');window.keepName=keepNode.dataset.name`);
    await choose('Move to end');
    await wait(async () => (await order('Mix'))[0] === 'p2.svg', 'moved to the end');
    assert.deepEqual(
      await vm("return byTitle('Mix').pages.map(p=>p.ref.book===byTitle('Src A').id?'A'+p.ref.page:'B'+p.ref.page)"),
      ['Ap2.svg', 'Ap4.svg', 'Ap5.svg', 'Bp0.svg', 'Bp1.svg', 'Ap0.svg', 'Ap1.svg'],
      'Moved pages keep their order',
    );
    assert.equal(
      await js('keepNode.isConnected&&+keepNode.dataset.i'),
      3,
      'An unaffected cell is kept and renumbered (it was the 6th, now the 4th)',
    );
    assert.equal(await js('keepNode.querySelector(".ov-n").textContent'), '4');
    assert.deepEqual(await picked(), [5, 6], 'The moved pages stay picked');
    assert.equal(
      await vm("return ctx.view.anchor()?.name===byTitle('Mix').pages[2].name"),
      true,
      'The reading position stays on its page (now the 3rd)',
    );
    assert.equal(
      await js('+document.querySelector(".ov-item.is-cur").dataset.i'),
      2,
      'The reading page mark follows it',
    );
    assert.equal(
      await js('document.querySelector(".ov-pos").textContent'),
      'Page ' + (1 + (await js('+document.querySelector(".ov-item.is-hot").dataset.i'))) + ' / 7',
    );
    // 移到开头。
    await menu();
    await choose('Move to start');
    await wait(async () => (await vm("return byTitle('Mix').pages[0].ref.page")) === 'p0.svg');
    assert.equal(
      await vm("return byTitle('Mix').pages.map(p=>p.ref.page).join()"),
      'p0.svg,p1.svg,p2.svg,p4.svg,p5.svg,p0.svg,p1.svg',
    );
    assert.deepEqual(await picked(), [0, 1]);
    // 退出多选（菜单里的按钮）。
    await js('document.querySelector(".ov-bulk").click()');
    await wait(() => js('document.querySelector(".ov-bulk-pop").matches(":popover-open")'));
    await js('document.querySelector(".ov-bulk-pop .bulk-exit").click()');
    await wait(async () => (await picked()).length === 0);
    assert.equal(await badge(), '');
    // 移除：先确认（不删除原文件、不影响原书、书签一并删除）；取消则什么都不变。
    await rclick(cell(4));
    await js('window.answer=false');
    await menu();
    await choose('Remove');
    await wait(() => js('asked.length===1'));
    assert.match(
      await js('asked[0]'),
      /Remove these 1 pages from this virtual book\? The original files are not deleted/,
    );
    assert.match(await js('asked[0]'), /Bookmarks on these pages are deleted too/);
    await delay(100);
    assert.equal(await vm("return byTitle('Mix').pages.length"), 7, 'Cancelled: nothing is removed');
    await js('window.answer=true');
    await menu();
    await choose('Remove');
    await wait(async () => (await vm("return byTitle('Mix').pages.length")) === 6, 'removed');
    assert.deepEqual(
      await vm("return byTitle('Mix').bookmarks.map(b=>b.id)"),
      [],
      'The bookmark on the removed page goes too',
    );
    await wait(() => js('document.querySelectorAll(".ov-item").length===6'));
    assert.deepEqual(await picked(), [], 'The removed page is no longer picked');
    assert.equal(await badge(), '');
    assert.equal(await js('document.querySelector(".ov-pos").textContent.endsWith("/ 6")'), true);
    assert.equal(
      await js('document.querySelector("#panel .pv-head .count")?.textContent'),
      '6',
      'The strip header count follows',
    );

    // ---- 拖动排序 ----
    // 6 页：p0 p1 p2 p4 p5(已被移除前是 p5 的位置…) —— 以下按当前页序取名。
    const names = () => vm("return byTitle('Mix').pages.map(p=>p.ref.page).join()");
    const before = await names();
    const rect = (i) => center(cell(i));
    await rclick(cell(0));
    await rclick(cell(1));
    assert.deepEqual(await picked(), [0, 1]);
    // 拖到第 5 个格子（序号 4）右半边：插入位置竖条出现在它右侧，Esc 取消。
    let [tx, ty, tl, tr, tt, tb] = await rect(4);
    let [sx, sy] = await rect(0);
    await mouse('mousePressed', sx, sy);
    for (let k = 1; k <= 6; k++) await mouse('mouseMoved', sx + ((tr - 8 - sx) * k) / 6, sy + ((ty - sy) * k) / 6);
    await wait(() => js('!document.querySelector(".ov-drop").hidden'), 'the insertion bar shows');
    const bar = await js(
      `(r=>({x:r.left+r.width/2,top:r.top,h:r.height}))(document.querySelector('.ov-drop').getBoundingClientRect())`,
    );
    assert.ok(
      Math.abs(bar.x - tr) < 8 && Math.abs(bar.top - tt) < 2 && Math.abs(bar.h - (tb - tt)) < 2,
      'The bar sits at the right edge of the target cell: ' + JSON.stringify([bar, tr, tt, tb]),
    );
    assert.equal(
      await js('document.querySelector(".ov-ghost").textContent'),
      '2',
      'The pointer carries the number of picked pages',
    );
    await shot('pick-drag');
    await press('Escape');
    await wait(() => js('document.querySelector(".ov-drop").hidden'));
    await mouse('mouseReleased', sx + (tr - 8 - sx), ty);
    await delay(100);
    assert.equal(await names(), before, 'Esc cancels the drag');
    assert.deepEqual(await picked(), [0, 1], 'Esc during a drag keeps the picks');
    assert.equal(await js('overview.open'), true);
    // 再来一次，这回松手：两页移到第 5 个格子之后，保持先后。
    [sx, sy] = await rect(0);
    await mouse('mousePressed', sx, sy);
    for (let k = 1; k <= 6; k++) await mouse('mouseMoved', sx + ((tr - 8 - sx) * k) / 6, sy + ((ty - sy) * k) / 6);
    await wait(() => js('!document.querySelector(".ov-drop").hidden'));
    await mouse('mouseReleased', tr - 8, ty);
    await wait(async () => (await names()) !== before, 'the drop is applied');
    const expect = before.split(',');
    const dropped = [...expect.slice(2, 5), ...expect.slice(0, 2), ...expect.slice(5)].join();
    assert.equal(await names(), dropped, 'The picked pages moved to after the target, in their order');
    await delay(100);
    assert.equal(await js('overview.open'), true, 'A drag is not a click: the overview stays open');
    assert.deepEqual(await picked(), [3, 4]);
    // 落在原处不改变页序。
    const same = await names();
    [sx, sy] = await rect(3);
    [tx, ty, tl, tr, tt, tb] = await rect(3);
    await mouse('mousePressed', sx, sy);
    for (let k = 1; k <= 4; k++) await mouse('mouseMoved', sx + k * 10, sy);
    await mouse('mouseReleased', sx + 40, sy);
    await delay(100);
    assert.equal(await names(), same, 'Dropping in place changes nothing');
    // 未点选的页上按住拖动仍是拖动滚动，不排序；有搜索词时拖动不可用并提示原因。
    await js(`(i=>{i.value='p';i.dispatchEvent(new Event('input'))})(document.querySelector('.ov-find input'))`);
    await wait(() => js('document.querySelectorAll(".ov-item").length===6'));
    await js('notice.textContent=""');
    [sx, sy] = await rect(3);
    await mouse('mousePressed', sx, sy);
    for (let k = 1; k <= 4; k++) await mouse('mouseMoved', sx + k * 20, sy + k * 12);
    await wait(() => js('/Dragging to reorder is unavailable/.test(notice.textContent)'), 'the reason is shown');
    assert.equal(await js('document.querySelector(".ov-drop").hidden'), true);
    await mouse('mouseReleased', sx + 80, sy + 48);
    await delay(100);
    assert.equal(await names(), same, 'No reordering while searching');
    assert.equal(await js('overview.open'), true, 'The refused drag is not a click either');
    await js(`(i=>{i.value='';i.dispatchEvent(new Event('input'))})(document.querySelector('.ov-find input'))`);
    await wait(() => js('document.querySelectorAll(".ov-item").length===6'));
    await press('Escape');

    // 未点选的页上按住拖动仍是拖动滚动（这里页不够多，滚动在下面 60 页的书里测）。
    // ---- 前置标记（ctx.range.front()，事件 'range'）：只读、只画 ----
    await js(
      "window.mvCtx.range.front=()=>{const v=mvCtx.current;return {book:v,page:v.pages[2]}};mvCtx.emit('range')",
    );
    await wait(() => js('document.querySelectorAll(".ov-item > .t-el").length===1'), 'the front mark');
    assert.equal(await js('document.querySelector(".ov-item > .t-el").parentNode.dataset.i'), '2');
    assert.equal(
      await js('getComputedStyle(document.querySelector(".ov-item > .t-el")).backgroundColor'),
      'rgb(176, 140, 255)',
      'In the virtual book colour',
    );
    await js("mvCtx.range.front=()=>null;mvCtx.emit('range')");
    await wait(() => js('document.querySelectorAll(".ov-item > .t-el").length===0'));
    await close();

    // ---- 失效的页：标题行说明与「移除不可用的页」 ----
    await vm(
      `const B=byTitle('Src B'),v=byTitle('Mix');for(const s of B.sources)s.missing=true;ctx.virtual.settle();return v.parked?.length`,
    );
    await wait(() => vm("return byTitle('Mix').parked?.length===2"));
    await open();
    assert.equal(await js('document.querySelector(".ov-note").hidden'), false);
    assert.equal(await js('document.querySelector(".ov-note").textContent'), '2 pages unavailable');
    assert.deepEqual(await menu(), [
      'Right-click pages to select them for batch actions',
      'Remove unavailable pages (2)',
    ]);
    await shot('pick-lost');
    await js('window.asked=[];window.answer=true');
    await choose('Remove unavailable pages');
    await wait(() => js('document.querySelector(".ov-note").hidden'), 'the note goes with the lost pages');
    assert.match(await js('asked[0]'), /Remove the 2 unavailable pages from this virtual book\?/);
    assert.equal(await vm("return byTitle('Mix').parked?.length??0"), 0);
    assert.equal(await vm("return byTitle('Mix').pages.length"), 4);
    assert.equal(await js('document.querySelectorAll(".ov-item").length'), 4);
    await close();

    // ---- 自动滚动：Long 的 60 页做成一本虚拟书，按住拖到下缘 ----
    await vm(
      `const L=byTitle('Long');const v=ctx.virtual.create({title:'Big',items:L.pages.map(page=>({book:L,page}))});select(v);return v.pages.length`,
    );
    await wait(() => js("bookTitle.textContent==='Big'&&mvCtx.current.pages.length===60"));
    await open();
    await rclick(cell(0));
    const first = await js('mvCtx.current.pages[0].ref.page');
    const sc = await js(
      '(r=>[r.left,r.top,r.right,r.bottom])(document.querySelector(".ov-scroll").getBoundingClientRect())',
    );
    [sx, sy] = await rect(0);
    await mouse('mousePressed', sx, sy);
    for (let k = 1; k <= 5; k++) await mouse('mouseMoved', sx + 10 * k, sy + ((sc[3] - 20 - sy) * k) / 5);
    await wait(
      () => js('document.querySelector(".ov-scroll").scrollTop>200'),
      'the list scrolls by itself near the edge',
    );
    const hold = await js('document.querySelector(".ov-scroll").scrollTop');
    await delay(100);
    assert.ok(
      (await js('document.querySelector(".ov-scroll").scrollTop')) > hold,
      'It keeps scrolling while the pointer rests at the edge',
    );
    await mouse('mouseMoved', sx + 60, sc[3] - 40);
    await delay(80);
    await mouse('mouseReleased', sx + 60, sc[3] - 40);
    await wait(
      async () => (await vm('return byTitle("Big").pages[0].ref.page')) !== first,
      'the page was moved far down',
    );
    // 未点选的页上按住拖动仍是拖动滚动，不排序。
    await js('document.querySelector(".ov-scroll").scrollTop=0');
    const order0 = await vm('return byTitle("Big").pages.map(p=>p.name).join()');
    await wait(() => js(`!!document.querySelector('${cell(6)}')`), 'the first tiles are back');
    [sx, sy] = await rect(6);
    await mouse('mousePressed', sx, sy);
    for (let k = 1; k <= 8; k++) await mouse('mouseMoved', sx, sy - k * 30);
    await mouse('mouseReleased', sx, sy - 240);
    await wait(
      () => js('document.querySelector(".ov-scroll").scrollTop>100'),
      'a drag on an unpicked page scrolls the list',
    );
    assert.equal(await vm('return byTitle("Big").pages.map(p=>p.name).join()'), order0, 'and does not reorder');
    assert.equal(await js('overview.open'), true, 'A drag-scroll is not a click');
    assert.equal(await vm('return byTitle("Big").pages.length'), 60);
    assert.equal(await vm('return new Set(byTitle("Big").pages.map(p=>p.name)).size'), 60);
    await close();

    // ---- 编辑之后阅读位置留在原来的页上（按页名）；页被移除就取原来排在它后面的页 ----
    const stay = await vm(`const v=byTitle('Big');ctx.view.place({i:10,f:0.5});await new Promise(r=>setTimeout(r,200));
    const n=v.pages[10].name,res={on:ctx.view.anchor()?.name===n};
    ctx.virtual.move(v,[v.pages[3].name],'end');res.moved=ctx.view.anchor()?.name===n;
    ctx.virtual.move(v,[n],20);res.itself=ctx.view.anchor()?.name===n;
    const next=v.pages[v.pages.findIndex(p=>p.name===n)+1].name;
    ctx.virtual.remove(v,[n]);res.removed=ctx.view.anchor()?.name===next;return res`);
    assert.deepEqual(
      stay,
      { on: true, moved: true, itself: true, removed: true },
      'The reading position follows its page through edits',
    );

    // ---- 「在原书中显示」：关闭全屏缩略图，切到原书并定位到原页 ----
    await open();
    const target = await vm(`return byTitle('Big').pages[4].ref.page`);
    {
      const [x, y] = await center(cell(4));
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await wait(() => js(`document.querySelector('${cell(4)}').classList.contains('is-hot')`));
      await settled();
      const [bx, by] = await center(cell(4) + ' .ov-origin');
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bx, y: by });
      for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, bx, by);
    }
    await wait(() => js("!overview.open&&bookTitle.textContent==='Long'"), 'the original book opens');
    await wait(() => js(`mvCtx.view.anchor()?.name===${JSON.stringify(target)}`), 'positioned on the original page');
  },
);
