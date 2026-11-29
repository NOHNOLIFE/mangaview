// 书的顺序（shelf/order.mjs、sort.mjs）：整理顺序是一次性的、之后不随数据重排，按文件夹时间整理后列表不再变动；移动到顶部（卡片菜单、批量操作）；
// 移入书架 / 书库、重复添加的书排在最前；书架预设保存并恢复顺序；旧版排序设置的一次性迁移。
// 独立临时配置 + OPFS 测试图，不读取用户的书库或浏览器配置。
import assert from 'node:assert/strict';
import { browserTest, answerConfirm } from './harness.mjs';

await browserTest({ name: 'shelforder', media: true, lang: 'en-US' }, async ({ js, wait, cdp, delay, shot, move }) => {
  // 四本书：文件写入的先后是 C、A、B、D（文件夹时间 C < A < B < D）。
  for (const n of 'CABD') {
    await js(`(async()=>{const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('zz',{create:true});
      const d=await root.getDirectoryHandle('${n}',{create:true});
      for(let i=0;i<2;i++)await mvMedia.write(d,i+'.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="100%" height="100%" fill="#465"/></svg>'],{type:'image/svg+xml'}));})()`);
    await delay(70);
  }
  const pickAndAdd = (path) =>
    js(`(async()=>{let d=await navigator.storage.getDirectory();for(const p of ${JSON.stringify(path)})d=await d.getDirectoryHandle(p);
      window.showDirectoryPicker=async()=>d;document.querySelector('[data-act="folder"]').click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  const records = () => js(`import('./src/core/store.mjs').then(({library})=>library('getAll'))`);
  await pickAndAdd(['zz']);
  await wait(async () => (await records()).length === 4, '4 books');
  await wait(() => js(`bookTitle.textContent!=='MangaView'`), 'a current book');
  const openShelf = async () => {
    if (!(await js('shelf.open'))) await js('barTitle.click()');
    await wait(() => js('shelf.open'), 'shelf');
  };
  await openShelf();
  await wait(() => js(`document.querySelectorAll('#books .book').length===4`), 'cards');
  // 卡片可能按瀑布流绝对定位，DOM 顺序不等于列表顺序；用卡片上的序号还原顺序。
  const order = () =>
    js(
      `[...document.querySelectorAll('#books .book')].map(b=>[+b.dataset.i,b.querySelector('.name').textContent]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]).join('')`,
    );
  const said = (text) => wait(() => js(`notice.textContent===${JSON.stringify(text)}`), text);
  const arrange = async (v) => {
    await js('sortBtn.click()');
    await wait(() => js(`sortPop.matches(':popover-open')`), 'sort menu');
    await js(`sortPop.querySelector('[data-sort="${v}"]').click()`);
  };
  const tab = (v) => js(`document.querySelector('#views [data-view="${v}"]').click()`);
  const card = (n) =>
    `[...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.name').textContent==='${n}')`;

  // 1. 「整理顺序」菜单：按钮只说明功能，没有“当前排序”；顶部写明对象，底部说明只整理一次。
  assert.equal(await js('sortBtn.title'), 'Arrange books');
  assert.equal(await js('sortBtn.dataset.sort'), undefined);
  await js('sortBtn.click()');
  await wait(() => js(`sortPop.matches(':popover-open')`), 'sort menu');
  assert.deepEqual(
    await js(
      `[sortPop.querySelector('.bulk-head p').textContent,...[...sortPop.querySelectorAll('.sort-item')].map(b=>b.textContent+(b.disabled?'!':'')),sortPop.querySelector('.sp-note').textContent,sortPop.querySelectorAll('[aria-checked]').length]`,
    ),
    [
      'All books: 4',
      'Date added · descending',
      'Date added · ascending',
      'Folder time · descending',
      'Folder time · ascending',
      'Name · ascending',
      'Name · descending',
      'Sorts once. The order then stays as it is; books you add or move go first.',
      0,
    ],
  );
  // 选项与阅读区的排序对话框、播放列表的整理按钮同一组件：图标 + 短描述；名称是 ↑A-Z / ↓A-Z，时间是顺时针 / 逆时针的弯箭头（添加时间带加号）。
  assert.deepEqual(
    await js(`[...sortPop.querySelectorAll('.sort-item')].map(b=>b.querySelector('svg.i use').getAttribute('href'))`),
    [
      '#i-sort-added-desc',
      '#i-sort-added-asc',
      '#i-sort-time-desc',
      '#i-sort-time-asc',
      '#i-sort-name-asc',
      '#i-sort-name-desc',
    ],
  );
  await shot('shelf-arrange-menu');
  await js(`sortPop.querySelector('[data-sort="nameAsc"]').click()`);
  await wait(async () => (await order()) === 'ABCD', 'name ascending');
  await said('4 books arranged');
  assert.deepEqual(await js(`[sortPop.matches(':popover-open'),document.activeElement.id]`), [false, 'sortBtn']);
  await arrange('nameDesc');
  await wait(async () => (await order()) === 'DCBA', 'name descending');
  // 添加时间：同一毫秒添加的按名称。
  const byAdded = async (dir) =>
    (await records())
      .sort((a, b) => dir * (a.added - b.added) || a.title.localeCompare(b.title))
      .map((b) => b.title)
      .join('');
  await arrange('addedOld');
  await wait(async () => (await order()) === (await byAdded(1)), 'added ascending');
  await arrange('folderOld');
  await wait(async () => (await order()) === 'CABD', 'folder time ascending first');
  await arrange('addedNew');
  await wait(async () => (await order()) === (await byAdded(-1)), 'added descending');

  // 2. 按文件夹时间整理：读完文件夹时间后一次排好；之后列表不再自己变动（文件夹时间被清掉、书目变化都不重排）。
  await arrange('folderNew');
  await wait(async () => (await order()) === 'DBAC', 'folder time descending');
  await wait(async () => (await records()).every((b) => Number.isFinite(b.folderTime)), 'folder times stored');
  await js(
    `(async()=>{const b=[...mvCtx.books.values()].find(b=>b.title==='D');delete b.folderTime;await mvCtx.persist(b);mvCtx.emit('books');mvCtx.drawShelf();})()`,
  );
  await delay(1300);
  assert.equal(await order(), 'DBAC', 'The list stays put after sorting by folder time');
  assert.equal(
    (await records()).find((b) => b.title === 'D').folderTime,
    undefined,
    'Folder times are not read again in the background',
  );
  await arrange('folderOld');
  await wait(async () => (await order()) === 'CABD', 'folder time ascending');
  await wait(async () => Number.isFinite((await records()).find((b) => b.title === 'D').folderTime), 'read on demand');

  // 3. 整理只做一次：之后改名不重排；顺序随书目保存，重新载入后不变，没有排序设置。
  await arrange('nameAsc');
  await wait(async () => (await order()) === 'ABCD', 'name ascending again');
  await js(
    `(async()=>{const b=[...mvCtx.books.values()].find(b=>b.title==='A');b.name='Zeta';await mvCtx.persist(b);mvCtx.drawShelf();})()`,
  );
  await wait(async () => (await order()) === 'ZetaBCD', 'renamed in place');
  await js(
    `(async()=>{const b=[...mvCtx.books.values()].find(b=>b.title==='A');delete b.name;await mvCtx.persist(b);mvCtx.drawShelf();})()`,
  );
  await wait(async () => (await order()) === 'ABCD', 'name restored');
  assert.equal(await js(`localStorage.getItem('mv2:shelfSort')`), null);
  await cdp('Page.reload');
  await wait(
    () => js('document.readyState==="complete"&&!!window.mvCtx&&bookTitle.textContent!=="MangaView"'),
    'reloaded',
  );
  await openShelf();
  await wait(async () => (await order()) === 'ABCD', 'order kept across a reload');

  // 4. 移动到顶部：卡片上最左的「置顶」按钮（「更多」菜单里不再有这一项）。
  // 重新载入后书架打开时会滚到当前书，滚动会收起菜单：点到它开着为止。
  await wait(
    () => js(`(${card('C')}.querySelector('.actions .more').click(),cardMenu.matches(':popover-open'))`),
    'card menu',
  );
  assert.deepEqual(
    await js(
      `[...cardMenu.querySelectorAll('[role=menuitem]')].map(x=>x.textContent+' '+x.querySelector('use').getAttribute('href'))`,
    ),
    ['Edit title #i-pencil', 'Set cover #i-cover', 'Copy title #i-copy', 'Delete record #i-trash'],
  );
  await js(`cardMenu.hidePopover()`);
  assert.deepEqual(
    await js(
      `(()=>{const b=${card('C')}.querySelector('.actions>.to-top');return [b===${card('C')}.querySelector('.actions>*'),b.getAttribute('aria-label')];})()`,
    ),
    [true, 'Move to top'],
  );
  await shot('shelf-card-top');
  await js(`${card('C')}.querySelector('.actions .to-top').click()`);
  await wait(async () => (await order()) === 'CABD', 'C first');
  await said('1 moved to the top');
  // 上一本 / 下一本按同一顺序。
  await js(`${card('C')}.querySelector('.pick').click()`);
  await wait(() => js(`!shelf.open&&bookTitle.textContent==='C'`), 'C opened');
  await js(`document.querySelector('#controlbar [data-act="next"]').click()`);
  await wait(() => js(`bookTitle.textContent==='A'`), 'next is A');
  await js(`document.querySelector('#controlbar [data-act="prev"]').click()`);
  await wait(() => js(`bookTitle.textContent==='C'`), 'previous is C');
  await openShelf();

  // 5. 批量操作里的「移动到顶部」：对象是多选的书（保持它们之间的先后），没有多选时是当前列表的全部书。
  const rclick = async (t) => {
    const [x, y] = await js(
      `(()=>{const c=${card(t)};c.scrollIntoView({block:'nearest'});const r=c.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
    );
    await move(x, y);
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, button: 'right', buttons: 2, clickCount: 1, x, y });
    await delay(30);
  };
  const bulk = async () => {
    await js('bulkBtn.click()');
    await wait(() => js(`bulkPop.matches(':popover-open')`), 'bulk menu');
    return js(`[...bulkActions.querySelectorAll('button:not(.bulk-exit)')].map(b=>b.textContent)`);
  };
  const bulkDo = (text) =>
    js(`[...bulkActions.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(text)}).click()`);
  assert.deepEqual((await bulk()).slice(0, 2), ['Copy titles (4)', 'Move to top (4)']);
  await js('bulkPop.hidePopover()');
  await rclick('D');
  await rclick('B');
  assert.deepEqual((await bulk()).slice(0, 2), ['Copy titles (2)', 'Move to top (2)']);
  assert.equal(
    await js(
      `[...bulkActions.querySelectorAll('button')].find(b=>b.textContent==='Move to top (2)').querySelector('use').getAttribute('href')`,
    ),
    '#i-to-top',
  );
  await bulkDo('Move to top (2)');
  await wait(async () => (await order()) === 'BDCA', 'B and D first, in their order');
  await said('2 moved to the top');
  // 多选时整理顺序只整理已选的书，其余的书不动。
  await js('sortBtn.click()');
  await wait(() => js(`sortPop.matches(':popover-open')`), 'sort menu while selecting');
  assert.equal(await js(`sortPop.querySelector('.bulk-head.picking p').textContent`), 'Selected books: 2');
  await js(`sortPop.querySelector('[data-sort="nameDesc"]').click()`);
  await wait(async () => (await order()) === 'DBCA', 'only the selected books are arranged');
  await said('2 books arranged');
  await js(`document.querySelector('#books .book .pick').focus()`);
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await wait(() => js(`bulkBadge.textContent===''`), 'selection cleared');
  // 只有一本书可整理时各项置灰。
  await js(`query.value='A';query.dispatchEvent(new Event('input',{bubbles:true}))`);
  await wait(async () => (await order()) === 'A', 'filtered');
  await js('sortBtn.click()');
  assert.equal(await js(`[...sortPop.querySelectorAll('.sort-item')].every(b=>b.disabled)`), true);
  await js('sortPop.hidePopover();filters.reset()');
  await wait(async () => (await order()) === 'DBCA', 'unfiltered');

  // 6. 移入书库 / 书架的书排在那个列表的最前。
  await js(`${card('C')}.querySelector('[aria-label="Move to library"]').click()`);
  await wait(async () => (await order()) === 'DBA', 'C left the shelf');
  await js(`${card('A')}.querySelector('[aria-label="Move to library"]').click()`);
  await wait(async () => (await order()) === 'DB', 'A left the shelf');
  await tab('library');
  await wait(async () => (await order()) === 'AC', 'the book moved last is first in the library');
  await js(`${card('C')}.querySelector('[aria-label="Move to shelf"]').click()`);
  await wait(async () => (await order()) === 'A', 'C left the library');
  await tab('shelf');
  await wait(async () => (await order()) === 'CDB', 'C is first on the shelf');
  await tab('all');
  await wait(async () => (await order()) === 'CADB', 'one order across all books');
  await tab('shelf');
  // 批量移入书库：保持它们之间的先后，排在书库最前。
  await bulk();
  await bulkDo('Move to library (3)');
  await tab('library');
  await wait(async () => (await order()) === 'CDBA', 'moved books go first, in their order');
  await bulk();
  await bulkDo('Move to shelf (4)');
  await tab('shelf');
  await wait(async () => (await order()) === 'CDBA', 'all back on the shelf');

  // 7. 重复添加的书排到最前，不新增记录。
  await js('shelf.close()');
  await pickAndAdd(['zz', 'B']);
  await wait(() => js(`bookTitle.textContent==='B'`), 'B re-added and opened');
  assert.equal((await records()).length, 4, 'No duplicate record');
  await openShelf();
  await wait(async () => (await order()) === 'BCDA', 're-added book goes first');

  // 8. 书架预设保存顺序：顺序变了算「已修改」，可用当前书架更新；切换预设时书架按保存的顺序排好，移到书库的排在书库最前。
  await js(answerConfirm(true));
  const setState = () => js(`setBtn.title+'|'+setBtn.classList.contains('modified')`);
  const openSets = async () => {
    if (!(await js(`setPop.matches(':popover-open')`))) await js('setBtn.click()');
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
  const applySet = async (name) => {
    await openSets();
    await js(
      `[...setPop.querySelectorAll('.pp-apply')].find(b=>b.querySelector('strong').textContent==='${name}').click()`,
    );
  };
  const stored = () =>
    js(
      `(()=>{const t=new Map([...mvCtx.books.values()].map(b=>[b.id,b.title]));return JSON.parse(localStorage.getItem('mv2:shelfSets')||'[]').map(p=>p.name+':'+p.ids.map(i=>t.get(i)).join('')+(p.ordered?'*':''));})()`,
    );
  await saveAs('Four');
  assert.deepEqual(await stored(), ['Four:BCDA*'], 'The preset stores the books in display order');
  assert.equal(await setState(), 'Shelf preset: Four|false');
  await arrange('nameAsc');
  await wait(async () => (await order()) === 'ABCD', 'rearranged');
  await wait(
    async () => (await setState()) === 'Shelf preset: Four (modified)|true',
    'a new order marks the preset modified',
  );
  await openSets();
  await js(`setPop.querySelector('.pp-row.on [aria-label="Update with the current shelf"]').click()`);
  assert.deepEqual(await stored(), ['Four:ABCD*']);
  assert.equal(await setState(), 'Shelf preset: Four|false');
  await js('setPop.hidePopover()');
  // 另存一个只有 D、B（这个先后）的预设。
  await js(`${card('A')}.querySelector('[aria-label="Move to library"]').click()`);
  await wait(async () => (await order()) === 'BCD', 'A moved');
  await js(`${card('C')}.querySelector('[aria-label="Move to library"]').click()`);
  await wait(async () => (await order()) === 'BD', 'C moved');
  await arrange('nameDesc');
  await wait(async () => (await order()) === 'DB', 'two books, descending');
  await saveAs('Two');
  assert.deepEqual(await stored(), ['Four:ABCD*', 'Two:DB*']);
  await applySet('Four');
  await wait(async () => (await order()) === 'ABCD', 'Four restores its books and their order');
  assert.equal(await setState(), 'Shelf preset: Four|false');
  await applySet('Two');
  await wait(async () => (await order()) === 'DB', 'Two restores its order');
  assert.equal(await setState(), 'Shelf preset: Two|false');
  await tab('library');
  await wait(async () => (await order()) === 'AC', 'books sent to the library go first, in their order');
  await tab('shelf');
  await shot('shelf-order-presets');
  // 旧预设没有存顺序：只按有哪些书处理（移进书架的排在最前），顺序不同不算已修改。
  await js(`(()=>{const id=n=>[...mvCtx.books.values()].find(b=>b.title===n).id;const v=JSON.stringify([...JSON.parse(localStorage.getItem('mv2:shelfSets')),{id:'old',name:'Old',ids:[id('B'),id('C'),id('D')]}]);
    localStorage.setItem('mv2:shelfSets',v);window.dispatchEvent(new StorageEvent('storage',{key:'mv2:shelfSets',newValue:v,storageArea:localStorage}));})()`);
  await applySet('Old');
  await wait(
    async () => (await order()) === 'CDB',
    'an unordered preset only moves books; the one moved in goes first',
  );
  assert.equal(await setState(), 'Shelf preset: Old|false');
  await js(`${card('B')}.querySelector('.actions .to-top').click()`);
  await wait(async () => (await order()) === 'BCD', 'B to the top');
  assert.equal(await setState(), 'Shelf preset: Old|false', 'Order does not count for a preset without one');
  await openSets();
  await js(`setPop.querySelector('.pp-leave').click()`);
  await js('setPop.hidePopover()');

  // 9. 旧版的排序设置：载入时按它整理一次，之后删掉这个键，顺序照常保存。
  await js(`localStorage.setItem('mv2:shelfSort','"nameDesc"')`);
  await cdp('Page.reload');
  await wait(
    () => js('document.readyState==="complete"&&!!window.mvCtx&&bookTitle.textContent!=="MangaView"'),
    'reloaded again',
  );
  assert.equal(await js(`localStorage.getItem('mv2:shelfSort')`), null, 'The legacy sort key is dropped');
  await openShelf();
  await tab('all');
  await wait(async () => (await order()) === 'DCBA', 'legacy sort applied once');
  await wait(
    async () =>
      (await records())
        .sort((a, b) => b.rank - a.rank)
        .map((b) => b.title)
        .join('') === 'DCBA',
    'order written to the records',
  );
  await tab('shelf');
  return 'arrange once (added / folder time / name) for all or the selected books, the list stays put afterwards, order kept across reloads, move to top (card button, batch), moved and re-added books go first, shelf presets keep the order, prev / next follow it, legacy sort setting migrated once';
});
