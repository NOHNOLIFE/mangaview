// 书架的多选、批量操作菜单、书架预设与显示模式（select.ts、bulk.ts、shelfsets.ts、presetmenu.ts、layout.ts）。
// 独立临时配置 + OPFS 测试图与现场生成的极短音频（tests/media-fixtures.mjs），不读取用户的书库或浏览器配置。
import assert from 'node:assert/strict';
import { browserTest, answerConfirm } from './harness.mjs';

await browserTest(
  { name: 'shelfselect', media: true, lang: 'en-US' },
  async ({ js, wait, cdp, delay, shot, key, move, click }) => {
    // 显示模式：存在偏好里的瀑布流在载入时沿用。
    await js(`localStorage.setItem('mv2:shelfDisplay','"masonry"')`);
    await cdp('Page.reload');
    await wait(() => js('document.readyState==="complete"&&!!window.mvCtx'), 'reloaded');
    assert.equal(await js('layoutBtn.dataset.mode'), 'masonry', 'The stored display mode is used');
    // 8 本书 A…H，C、F 里另有一个音频。
    await js(`(async()=>{const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('zz',{create:true});
    for(const n of 'ABCDEFGH'){const d=await root.getDirectoryHandle(n,{create:true});
      await mvMedia.write(d,'1.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="100%" height="100%" fill="#456"/></svg>'],{type:'image/svg+xml'}));
      if('CF'.includes(n))await mvMedia.write(d,'2.wav',mvMedia.wav({seconds:0.5}));}
    window.showDirectoryPicker=async()=>root;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(
      () => js(`import('./src/core/store.ts').then(async({storage})=>(await storage().books.getAll()).length===8)`),
      '8 books',
    );
    await wait(() => js(`bookTitle.textContent!=='MangaView'`), 'a current book');
    const reading = await js('bookTitle.textContent');
    await js('barTitle.click()');
    await wait(() => js('shelf.open'), 'shelf');
    // 按名称整理一次，便于按显示顺序断言。
    await js(`sortBtn.click();sortPop.querySelector('[data-sort="nameAsc"]').click()`);
    await wait(() => js(`notice.textContent==='8 books arranged'`), 'arranged by name');
    // 显示模式按钮：瀑布流 → 全图显示 → 填充。
    await js('layoutBtn.click();layoutBtn.click()');
    assert.equal(await js('layoutBtn.dataset.mode'), 'fill');
    await wait(() => js(`document.querySelectorAll('#books .book').length===8`), 'cards');
    await delay(500); // 换模式后卡片的移动过渡结束
    const center = (t) =>
      js(
        `(()=>{const c=[...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.pick').getAttribute('aria-label')==='${t}');c.scrollIntoView({block:'nearest'});const r=c.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
      );
    const rclick = async (t, shift = false) => {
      const [x, y] = await center(t);
      await move(x, y);
      for (const type of ['mousePressed', 'mouseReleased'])
        await cdp('Input.dispatchMouseEvent', {
          type,
          button: 'right',
          buttons: 2,
          clickCount: 1,
          x,
          y,
          modifiers: shift ? 8 : 0,
        });
      await delay(30);
    };
    const picked = () =>
      js(
        `[...document.querySelectorAll('#books .book.picked')].map(b=>b.querySelector('.pick').getAttribute('aria-label')).sort().join('')`,
      );
    const badge = () => js('bulkBadge.textContent');
    const menu = async () => {
      await js(`bulkBtn.click()`);
      await wait(() => js(`bulkPop.matches(':popover-open')`), 'bulk menu');
      const out = await js(
        `[bulkActions.querySelector('.bulk-head p').textContent,...[...bulkActions.querySelectorAll('button:not(.bulk-exit)')].map(b=>b.textContent)]`,
      );
      return out;
    };
    const closeMenu = () => js(`bulkPop.hidePopover()`);
    const toolRow = () =>
      js(
        `['#sortBtn','#layoutBtn','#bulkBtn'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return [s,r.left,r.top,r.width,r.height].join(' ');})`,
      );
    const row0 = await toolRow();
    assert.ok(
      await js(
        `(()=>{const x=s=>document.querySelector(s).getBoundingClientRect();return x('#layoutBtn').left>x('#sortBtn').right&&x('#bulkBtn').left>x('#layoutBtn').right;})()`,
      ),
      'Batch button sits right of the display mode button',
    );
    assert.ok((await js('bulkBtn.title')).includes('Right-click books to select them for batch actions'));
    assert.deepEqual(await menu(), [
      'All books: 8',
      'Copy titles (8)',
      'Move to top (8)',
      'Move to library (8)',
      'Add to the play list (2)',
      'Export… (8)',
      'Clear shelf (8)',
    ]);
    assert.equal(await js('!!bulkActions.querySelector(".bulk-exit")'), false, 'No exit button without a selection');
    await closeMenu();
    // 「批量操作」悬停即展开（在按钮下方，上方放不下），移开稍等收起；Esc 收起后焦点回到按钮，不因此再弹出。
    {
      const [bx, by] = await js(
        `(()=>{const r=bulkBtn.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
      );
      await move(bx, by);
      await wait(() => js(`bulkPop.matches(':popover-open')`), 'bulk menu opens on hover');
      assert.ok(
        await js(`bulkPop.getBoundingClientRect().top>=bulkBtn.getBoundingClientRect().bottom`),
        'The batch menu drops below its button',
      );
      await move(bx - 300, by + 300);
      await wait(() => js(`!bulkPop.matches(':popover-open')`), 'bulk menu closes after the pointer leaves');
      await menu();
      await js(`bulkActions.querySelector('button:not(.bulk-exit)').focus()`);
      await key('Escape');
      await wait(() => js(`!bulkPop.matches(':popover-open')`), 'Esc closes the batch menu');
      await delay(300);
      assert.deepEqual(
        await js(`[bulkPop.matches(':popover-open'),document.activeElement.id,shelf.open]`),
        [false, 'bulkBtn', true],
        'Focus returns to the batch button without reopening the menu',
      );
    }

    // 1. 右键点选、Shift+右键选一段、再右键取消；书架不关闭，不打开书，不弹系统菜单。
    await rclick('B');
    assert.equal(await picked(), 'B');
    assert.equal(await badge(), '1');
    assert.deepEqual(
      await js(`[shelf.open,bookTitle.textContent,!!document.querySelector('#books .book.picked .t-tick')]`),
      [true, reading, true],
    );
    await rclick('E', true);
    assert.equal(await picked(), 'BCDE', 'Shift+right-click selects the run in display order');
    await rclick('C');
    assert.equal(await picked(), 'BDE');
    assert.equal(await badge(), '3');
    assert.deepEqual(await toolRow(), row0, 'The count badge does not move the toolbar');
    assert.deepEqual(
      await menu(),
      [
        'Selected books: 3',
        'Copy titles (3)',
        'Move to top (3)',
        'Move to library (3)',
        'Export… (3)',
        'Save data with the books (3)',
        'Delete selected books (3)',
      ],
      'No clear-shelf item while selecting',
    );
    assert.equal(await js(`[...bulkActions.querySelectorAll('button')].at(-1).className`), 'danger');
    await closeMenu();
    await rclick('F');
    assert.deepEqual(await menu(), [
      'Selected books: 4',
      'Copy titles (4)',
      'Move to top (4)',
      'Move to library (4)',
      'Add to the play list (1)',
      'Export… (4)',
      'Save data with the books (4)',
      'Delete selected books (4)',
    ]);
    // 「退出多选」在顶部一行的右端（与「已选书籍 N 本」同一行）。
    assert.deepEqual(
      await js(`(()=>{const p=bulkActions.querySelector('.bulk-head p').getBoundingClientRect(),x=bulkActions.querySelector('.bulk-exit'),r=x.getBoundingClientRect(),m=bulkPop.getBoundingClientRect();
        return [x.textContent,x.title,x.getAttribute('aria-label'),Math.round(r.width)+'x'+Math.round(r.height),Math.abs((p.top+p.bottom)/2-(r.top+r.bottom)/2)<2,r.left>p.right-1,m.right-r.right<16,x.querySelector('use').getAttribute('href')];})()`),
      ['', 'Exit multi-select', 'Exit multi-select', '30x30', true, true, true, '#i-exit'],
      'Exit multi-select is an icon-only button at the right end of the head row',
    );
    // 多选用蓝色（--pick）：蓝罩（根的 ::before）、打勾圆标（TL）、选中数角标；多选不画环，与「正在读」的强调色环分得清。
    const blue = 'rgb(47, 125, 255)';
    await wait(
      () =>
        js(
          `(()=>{const c=document.querySelector('#books .book.picked');return getComputedStyle(c.querySelector('.t-tick')).opacity==='1'&&(c.matches('.is-hot,.is-cur')||getComputedStyle(c,'::after').opacity==='0')})()`,
        ),
      'the tick after the transition, the ring gone',
    );
    const looks = await js(`(()=>{const c=document.querySelector('#books .book.picked'),s=e=>getComputedStyle(e);
      return {ring:getComputedStyle(c,'::after').opacity,hotOrCur:c.matches('.is-hot,.is-cur'),cls:c.className,veil:getComputedStyle(c,'::before').backgroundColor,veilOn:getComputedStyle(c,'::before').opacity,
      mark:s(c.querySelector('.t-tick')).backgroundColor,badge:s(bulkBadge).backgroundColor};})()`);
    assert.equal(looks.hotOrCur ? '0' : looks.ring, '0', 'Pick itself draws no ring (only hot / current do)');
    assert.equal(looks.veil, 'rgba(47, 125, 255, 0.28)');
    assert.equal(looks.veilOn, '1');
    assert.equal(looks.mark, blue);
    assert.equal(looks.badge, blue);
    await shot('shelf-picked');
    await closeMenu();
    // 添加到播放列表：与卡片上的按钮同一个动作（追加、不播放）。
    const queued = () => js(`mvCtx.media.queue.items().map(i=>i.book.title+'/'+i.page.name).join()`);
    const q0 = await queued();
    await js(
      `[...bulkActions.querySelectorAll('button')].find(b=>b.textContent.startsWith('Add to the play list')).click()`,
    );
    await wait(() => js(`notice.textContent==='Added 1 files to the play list'`), 'added');
    assert.equal(await queued(), (q0 ? q0 + ',' : '') + 'F/2.wav');
    assert.equal(await picked(), 'BDEF', 'Selection stays after adding');
    // 2. 重画后保持；被筛选掉的书从选中里去掉。
    await js('mvCtx.drawShelf()');
    assert.equal(await picked(), 'BDEF');
    await js(`query.value='B';query.dispatchEvent(new Event('input',{bubbles:true}))`);
    await wait(async () => (await js(`document.querySelectorAll('#books .book').length`)) === 1, 'filtered');
    assert.equal(await badge(), '1');
    await js('filters.reset()');
    await wait(async () => (await js(`document.querySelectorAll('#books .book').length`)) === 8, 'unfiltered');
    assert.equal(await picked(), 'B', 'Filtered-out books left the selection');
    // 3. Esc 取消全部选中（书架不关闭）。
    await rclick('D');
    await js(`document.querySelector('#books .book .pick').focus()`);
    await key('Escape');
    assert.deepEqual(
      await js(`[shelf.open,bulkBadge.textContent,document.querySelectorAll('#books .book.picked').length]`),
      [true, '', 0],
    );
    // 正在读的书被选中：蓝罩 + 打勾 + 强调色环，三者都在（多选不改环）。
    await rclick(reading);
    await wait(
      () =>
        js(
          `(()=>{const c=document.querySelector('#books .book.current.picked');return !!c&&getComputedStyle(c,'::before').opacity==='1'&&getComputedStyle(c.querySelector('.t-tick')).opacity==='1'&&getComputedStyle(c,'::after').boxShadow.includes('rgb(255, 122, 89)');})()`,
        ),
      'picked and current',
    );
    // 「退出多选」：取消全部选中，菜单收起，焦点回到批量按钮。
    await menu();
    await js(`bulkActions.querySelector('.bulk-exit').click()`);
    assert.deepEqual(
      await js(
        `[bulkBadge.textContent,document.querySelectorAll('#books .book.picked').length,bulkPop.matches(':popover-open'),document.activeElement.id,shelf.open]`,
      ),
      ['', 0, false, 'bulkBtn', true],
    );
    // 焦点回到按钮（focusin）不把菜单再弹出来：稍等后仍是收起的。
    await delay(300);
    assert.equal(await js(`bulkPop.matches(':popover-open')`), false, 'Exit-select does not reopen the batch menu');
    // 4. 切换页签、关闭书架时退出多选。
    await rclick('A');
    await js(`document.querySelector('[data-view="library"]').click()`);
    await js(`document.querySelector('[data-view="shelf"]').click()`);
    assert.equal(await picked(), '', 'Switching tabs leaves multi-select');
    await rclick('A');
    await js('shelf.close()');
    await js('barTitle.click()');
    await wait(() => js('shelf.open'), 'shelf again');
    assert.equal(await picked(), '', 'Closing the shelf leaves multi-select');
    // 5. 多选中左键照常打开书。
    await rclick('A');
    const [gx, gy] = await center('G');
    await click(gx, gy);
    await wait(() => js(`!shelf.open&&bookTitle.textContent==='G'`), 'G opened');
    await js('barTitle.click()');
    await wait(() => js('shelf.open'), 'shelf after G');
    assert.equal(await picked(), '');
    // 6. 批量移入书库：移走的书离开当前列表，也离开选中。
    await rclick('B');
    await rclick('C');
    await menu();
    await js(`[...bulkActions.querySelectorAll('button')].find(b=>b.textContent==='Move to library (2)').click()`);
    await wait(async () => (await js(`document.querySelectorAll('#books .book').length`)) === 6, 'moved');
    assert.deepEqual([await picked(), await badge()], ['', '']);

    // 7. 书架预设：保存当前书架、已修改、用当前书架更新、再存一个、切换（已保存的状态不确认）、未保存时确认、改名、删除。
    await js(answerConfirm());
    const sets = () =>
      js(`JSON.parse(localStorage.getItem('mv2:shelfSets')||'[]').map(p=>p.name+':'+p.ids.length).join()`);
    const setState = () =>
      js(`setBtn.title+'|'+setBtn.classList.contains('on')+'|'+setBtn.classList.contains('modified')`);
    const openSets = async () => {
      await js('setBtn.click()');
      await wait(() => js(`setPop.matches(':popover-open')`), 'set menu');
    };
    const saveAs = async (name) => {
      await openSets();
      await js(`setPop.querySelector('.pp-add').click()`);
      await wait(() => js(`!!setPop.querySelector('.pp-name input')`), 'name input');
      await js(
        `(()=>{const f=setPop.querySelector('.pp-name');f.querySelector('input').value='${name}';f.requestSubmit();})()`,
      );
      await js('setPop.hidePopover()');
    };
    const apply = async (name) => {
      await openSets();
      await js(
        `[...setPop.querySelectorAll('.pp-apply')].find(b=>b.querySelector('strong').textContent==='${name}').click()`,
      );
    };
    const shelfNames = () =>
      js(
        `import('./src/core/store.ts').then(async({storage})=>(await storage().books.getAll()).filter(b=>b.place!=='library').map(b=>b.title).sort().join(''))`,
      );
    assert.equal(await setState(), 'Shelf presets|false|false');
    assert.equal(
      await js(
        `new Set([...document.querySelectorAll('#views [data-view] use,#setBtn use,#presetBtn use,#bulkBtn use')].map(u=>u.getAttribute('href'))).size`,
      ),
      7,
      'The shelf preset icon differs from the tabs, search presets and batch actions',
    );
    assert.ok(
      await js(
        `(()=>{const x=s=>document.querySelector(s).getBoundingClientRect();return x('#setBtn').left>x('#views').right&&x('#setBtn').right<x('#shelf .tools').left;})()`,
      ),
      'Shelf preset button sits right after the tabs',
    );
    await openSets();
    assert.equal(
      await js(`setPop.querySelector('.pp-empty').textContent`),
      'No shelf presets yet. Save the books on the shelf here, then switch between presets.',
    );
    await js('setPop.hidePopover()');
    await saveAs('Six');
    assert.equal(await sets(), 'Six:6');
    assert.equal(await setState(), 'Shelf preset: Six|true|false');
    await js(`__hover(document.querySelector('#books .book')).querySelector('[aria-label="Move to library"]').click()`);
    await wait(async () => (await setState()) === 'Shelf preset: Six (modified)|true|true', 'modified');
    await openSets();
    assert.equal(await js(`setPop.querySelector('.pp-row.on small').textContent`), 'modified · 6 books');
    await js(`setPop.querySelector('.pp-row.on [aria-label="Update with the current shelf"]').click()`);
    assert.equal(await sets(), 'Six:5');
    assert.equal(await setState(), 'Shelf preset: Six|true|false');
    await js('setPop.hidePopover()');
    await shot('shelf-sets');
    // 书库里的三本移回书架，存为「Eight」。
    await js(`document.querySelector('[data-view="library"]').click()`);
    await wait(async () => (await js(`document.querySelectorAll('#books .book').length`)) === 3, 'library');
    await menu();
    await js(`[...bulkActions.querySelectorAll('button')].find(b=>b.textContent==='Move to shelf (3)').click()`);
    await wait(async () => (await shelfNames()) === 'ABCDEFGH', 'all on the shelf');
    await js(`document.querySelector('[data-view="shelf"]').click()`);
    await saveAs('Eight');
    assert.equal(await sets(), 'Six:5,Eight:8');
    // 当前书架已保存为「Eight」：切到「Six」不确认；切换时退出多选；筛选不受影响。
    await rclick('D');
    await apply('Six');
    await wait(async () => (await shelfNames()).length === 5, 'Six applied');
    assert.deepEqual(await js('window.asked'), [], 'A saved shelf switches without asking');
    assert.equal(await setState(), 'Shelf preset: Six|true|false');
    assert.equal(await picked(), '', 'Switching presets leaves multi-select');
    assert.equal(await js(`document.querySelector('[data-view="library"] .count').textContent`), '3');
    // 书库里的一本移回书架：未保存；切回「Six」先确认（列出会移到书库的书），取消则不变。
    const lone = await js(
      `import('./src/core/store.ts').then(async({storage})=>(await storage().books.getAll()).find(b=>b.place==='library').title)`,
    );
    await js(`document.querySelector('[data-view="library"]').click()`);
    await js(
      `__hover([...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.pick').getAttribute('aria-label')==='${lone}')).querySelector('[aria-label="Move to shelf"]').click()`,
    );
    await wait(async () => (await shelfNames()).length === 6, 'one back');
    await js(`document.querySelector('[data-view="shelf"]').click()`);
    assert.equal(await setState(), 'Shelf preset: Six (modified)|true|true');
    await js('window.answer=false');
    await apply('Six');
    await wait(() => js('window.asked.length===1'), 'asked');
    const asked = await js('window.asked[0]');
    assert.ok(asked.includes('moves these 1 books from the shelf to the library (no record is deleted)'), asked);
    assert.ok(asked.includes('· ' + lone), asked);
    await delay(200);
    assert.equal((await shelfNames()).length, 6, 'Cancel changes nothing');
    await js('window.answer=true');
    await apply('Six');
    await wait(async () => (await shelfNames()).length === 5, 'Six again');
    assert.equal(await setState(), 'Shelf preset: Six|true|false');
    // 退出预设：在「保存为预设」右侧同一行；离开后按钮不再高亮、菜单里没有打勾项、菜单保持打开，书架不变（不移动任何书）；
    // 没有当前预设时置灰。
    // 头部一行是三个纯图标按钮：保存（最大，占满剩余宽度、高 36px）、空白预设、退出预设（32px 方形），竖向居中对齐。
    await openSets();
    const leave = `setPop.querySelector('.pp-top .pp-leave')`;
    assert.deepEqual(
      await js(
        `(()=>{const top=setPop.querySelector('.pp-top'),[a,b,l]=[...top.children],r=e=>e.getBoundingClientRect(),c=e=>Math.round((r(e).top+r(e).bottom)/2);
        return [[...top.children].map(e=>e.className.replace('icon-btn ','')).join(),[a,b,l].map(e=>e.textContent).join(''),a.title,b.title,l.title,l.getAttribute('aria-label'),
        Math.round(r(a).height),[b,l].map(e=>Math.round(r(e).width)+'x'+Math.round(r(e).height)).join(),c(a)===c(b)&&c(b)===c(l),r(b).left>=r(a).right&&r(l).left>=r(b).right,
        Math.round(r(top).right-r(l).right),r(a).width>r(top).width-100,[a,b,l].map(e=>e.querySelector('use').getAttribute('href')).join(),l.disabled,b.disabled];})()`,
      ),
      [
        'pp-add primary,pp-blank,pp-leave',
        '',
        'Save the books on the shelf as a preset',
        'Move every book on the shelf to the library and leave the shelf preset; no book is deleted',
        'Leave the shelf preset; no books are moved',
        'Exit preset · Leave the shelf preset; no books are moved',
        36,
        '32x32,32x32',
        true,
        true,
        0,
        true,
        '#i-plus,#i-blank,#i-exit',
        false,
        false,
      ],
    );
    assert.equal(await js(`setPop.querySelector('.pp-row:not(.on) .pp-apply use').getAttribute('href')`), '#i-layers');
    await shot('shelf-sets-head');
    const kept = await shelfNames(),
      asks = await js('window.asked.length');
    await js(`${leave}.click()`);
    assert.equal(await setState(), 'Shelf presets|false|false');
    assert.deepEqual(
      await js(
        `[setPop.matches(':popover-open'),setPop.querySelectorAll('.pp-row.on').length,${leave}.disabled,JSON.parse(localStorage.getItem('mv2:shelfSet'))]`,
      ),
      [true, 0, true, null],
    );
    await delay(300);
    await shot('shelf-sets-left');
    await delay(200);
    assert.equal(await shelfNames(), kept, 'Leaving a shelf preset moves no books');
    assert.equal(await sets(), 'Six:5,Eight:8');
    // 再点选「Six」：书架没变，不确认，回到它上面。
    await js(
      `[...setPop.querySelectorAll('.pp-apply')].find(b=>b.querySelector('strong').textContent==='Six').click()`,
    );
    await wait(async () => (await setState()) === 'Shelf preset: Six|true|false', 'Six again after leaving');
    assert.equal(await js('window.asked.length'), asks, 'No confirmation when nothing moves');
    // 改名、删除。
    await openSets();
    await js(
      `[...setPop.querySelectorAll('.pp-row')].find(r=>r.textContent.includes('Six')).querySelector('[aria-label="Rename"]').click()`,
    );
    await wait(() => js(`!!setPop.querySelector('.pp-name input')`), 'rename input');
    await js(
      `(()=>{const f=setPop.querySelector('.pp-name');f.querySelector('input').value='Five';f.requestSubmit();})()`,
    );
    assert.equal(await setState(), 'Shelf preset: Five|true|false');
    await js(
      `[...setPop.querySelectorAll('.pp-row')].find(r=>r.textContent.includes('Eight')).querySelector('[aria-label="Delete preset"]').click()`,
    );
    assert.equal(await sets(), 'Five:5');
    // 空白预设：书架里的书按显示顺序移到书库最前，不确认（没有删除书）；退出多选、脱离当前预设，菜单保持打开；书架空了置灰。
    await js('setPop.hidePopover()');
    const shown = (place) =>
      js(
        `mvCtx.orderBooks([...mvCtx.books.values()]).filter(b=>(b.place==='library')===${place === 'library'}&&!mvCtx.expired(b)).map(b=>b.title).join('')`,
      );
    const onShelf = await shown('shelf'),
      inLib = await shown('library');
    await rclick(onShelf[0]);
    assert.equal(await picked(), onShelf[0]);
    await openSets();
    const blankBtn = `setPop.querySelector('.pp-top .pp-blank')`,
      asks0 = await js('window.asked.length'),
      count0 = await sets();
    await js(`${blankBtn}.click()`);
    await wait(async () => (await shelfNames()) === '', 'blank preset empties the shelf');
    assert.equal(await js('window.asked.length'), asks0, 'A blank preset does not ask');
    assert.equal(await shown('library'), onShelf + inLib, 'Shelf books go to the front of the library, in order');
    assert.equal(await setState(), 'Shelf presets|false|false');
    assert.deepEqual(
      await js(
        `[setPop.matches(':popover-open'),setPop.querySelectorAll('.pp-row.on').length,${blankBtn}.disabled,${leave}.disabled]`,
      ),
      [true, 0, true, true],
    );
    assert.equal(await picked(), '', 'A blank preset leaves multi-select');
    assert.equal(await sets(), count0, 'Presets are kept');
    await wait(() => js(`document.querySelectorAll('#books .book').length===0`), 'shelf tab empty');
    await shot('shelf-sets-blank');
    // 再点选「Five」：书架是空的，不会把书移到书库，不确认。
    await js(
      `[...setPop.querySelectorAll('.pp-apply')].find(b=>b.querySelector('strong').textContent==='Five').click()`,
    );
    await wait(async () => (await shelfNames()).length === 5, 'Five again after the blank preset');
    assert.equal(await js('window.asked.length'), asks0);
    await openSets();
    // Esc 只关闭菜单。
    await js(`setPop.querySelector('.pp-apply').focus()`);
    await key('Escape');
    await wait(() => js(`!setPop.matches(':popover-open')`), 'menu closed');
    assert.equal(await js('shelf.open'), true);
    // 别的窗口改了书架预设：重新读入。
    await js(`(()=>{const v=JSON.stringify([...JSON.parse(localStorage.getItem('mv2:shelfSets')),{id:'w2',name:'From B',ids:['x']}]);localStorage.setItem('mv2:shelfSets',v);
    window.dispatchEvent(new StorageEvent('storage',{key:'mv2:shelfSets',newValue:v,storageArea:localStorage}));})()`);
    await openSets();
    assert.deepEqual(await js(`[...setPop.querySelectorAll('.pp-row strong')].map(s=>s.textContent)`), [
      'Five',
      'From B',
    ]);
    await js('setPop.hidePopover()');
    // 删除已选书籍：确认框写明数量、不删除原文件；取消则不变；确认后只删除这几本的记录并退出多选。
    const total = () =>
      js(`import('./src/core/store.ts').then(async({storage})=>(await storage().books.getAll()).length)`);
    const n0 = await total();
    const two = (
      await js(`[...document.querySelectorAll('#books .book .pick')].map(n=>n.getAttribute('aria-label')).sort()`)
    ).slice(0, 2);
    await rclick(two[0]);
    await rclick(two[1]);
    const del = `[...bulkActions.querySelectorAll('button')].find(b=>b.textContent==='Delete selected books (2)')`;
    await js('window.asked=[];window.answer=false');
    await menu();
    await js(`${del}.click()`);
    await wait(() => js('window.asked.length===1'), 'delete asked');
    assert.equal(
      await js('window.asked[0]'),
      'Delete the records, tags, bookmarks and reading positions of these 2 books? The original files will not be deleted.',
    );
    await delay(150);
    assert.deepEqual([await total(), await picked()], [n0, two.join('')], 'Cancel deletes nothing');
    await js('window.answer=true');
    await menu();
    await js(`${del}.click()`);
    await wait(async () => (await total()) === n0 - 2, 'deleted');
    await wait(() => js(`notice.textContent==='2 deleted'`), 'deleted notice');
    assert.deepEqual([await picked(), await badge()], ['', ''], 'Deleting leaves multi-select');
    assert.equal(
      await js(
        `[...document.querySelectorAll('#books .book .pick')].some(e=>${JSON.stringify(two)}.includes(e.getAttribute('aria-label')))`,
      ),
      false,
    );
    // 「设置封面」的书签图完整显示（与书签列表一致）。
    assert.equal(
      await js(
        `(()=>{const b=document.createElement('button');b.className='cp-item';const t=document.createElement('div');t.className='t-bk bm-thumb';t.append(document.createElement('img'));b.append(t);document.querySelector('.cover-pick .cp-grid').append(b);const f=getComputedStyle(t.firstChild).objectFit;b.remove();return f;})()`,
      ),
      'contain',
    );
    // 窄窗口：页签一行不溢出。
    await cdp('Emulation.setDeviceMetricsOverride', { width: 500, height: 800, deviceScaleFactor: 1, mobile: false });
    await delay(300);
    assert.ok(
      await js(
        `(()=>{const h=shelf.querySelector('header');return h.scrollWidth<=h.clientWidth+1&&[...h.querySelectorAll('button')].filter(e=>e.offsetParent).every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=-1;});})()`,
      ),
      'Header fits at 500px',
    );
    await shot('shelf-sets-narrow');
    await cdp('Emulation.clearDeviceMetricsOverride');
    return 'multi-select (right-click, Shift range, Esc, exits, kept across redraws, pruned by filters), blue selection styles, batch menu for the selection or all books (counts, add to play list, delete selected, exit multi-select, no clear while selecting), shelf presets (save, modified, update, switch with / without asking, exit preset, rename, delete, other windows)';
  },
);
