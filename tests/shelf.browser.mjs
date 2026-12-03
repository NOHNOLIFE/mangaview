// 书架 / 书库 / 标签 / 过期书籍与恢复。用独立临时配置和 OPFS 测试数据。
import assert from 'node:assert/strict';
import { openBrowser, answerConfirm } from './harness.mjs';

const t = await openBrowser({ name: 'shelf' });
const { cdp, js, wait, delay, origin, shot } = t;
try {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  await shot('hero');
  // 空书架：说明下一步怎么做，并给出与页头「添加」同一动作的按钮；书库为空时只有说明。
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open'));
  assert.deepEqual(
    await js(
      `(()=>{const e=document.querySelector('#books .shelf-empty');return [e.querySelector('p').textContent,e.querySelector('button')?.dataset.act,e.querySelector('button')?.textContent]})()`,
    ),
    ['书架还是空的。点「添加」选择文件夹，或把文件夹拖进窗口。', 'folder', '添加'],
  );
  await shot('shelf-empty');
  await js(`document.querySelector('[data-view="library"]').click()`);
  await wait(() => js(`document.querySelector('#books .shelf-empty p')?.textContent.startsWith('书库是空的。')`));
  assert.equal(await js(`document.querySelector('#books .shelf-empty button')`), null);
  await js(`document.querySelector('[data-view="shelf"]').click(); shelf.close()`);
  // 造书：每本书的图片颜色不同，封面摘要因此不同。
  await js(`window.mk=async(root,name,n,color)=>{let d=await navigator.storage.getDirectory();for(const part of root.split('/'))d=await d.getDirectoryHandle(part,{create:true});d=await d.getDirectoryHandle(name,{create:true});
    for(let i=1;i<=n;i++){const w=await (await d.getFileHandle(i+'.svg',{create:true})).createWritable();await w.write('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="'+(400+i)+'"><rect width="100%" height="100%" fill="'+color+'"/></svg>');await w.close();}};
    window.dirOf=async path=>{let d=await navigator.storage.getDirectory();for(const part of path.split('/'))d=await d.getDirectoryHandle(part);return d;};
    window.records=()=>import('./src/core/store.ts').then(({storage})=>storage().books.getAll());
    window.byTitle=async t=>(await records()).find(b=>b.title===t);`);
  await js(`(async()=>{await mk('lib','Alpha',3,'red');await mk('lib','Beta',4,'blue');await mk('lib','Gamma',2,'green');
    const root=await dirOf('lib');window.showDirectoryPicker=async()=>root;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(async () => (await js('records()')).length === 3);
  // 封面缩略图在后台生成，只存压缩 WebP 与摘要。
  await wait(() => js(`records().then(r=>r.every(b=>b.fp?.thumb&&b.fp.cover.hash))`));
  assert.equal(
    await js(
      `import('./src/core/store.ts').then(async({storage})=>(await storage().thumbs.getAllKeys()).filter(k=>k.endsWith(':cover')).length)`,
    ),
    3,
  );
  assert.equal(
    await js(
      `import('./src/core/store.ts').then(async({storage})=>(await storage().thumbs.get((await storage().thumbs.getAllKeys())[0])).blob.type)`,
    ),
    'image/webp',
  );
  const open = async () => {
    await js(`barTitle.click()`);
    await wait(() => js('shelf.open'));
  };
  const count = (v) => js(`document.querySelector('[data-view="${v}"] .count').textContent`);
  const cards = () =>
    js(`[...document.querySelectorAll('#books .book .pick')].map(x=>x.getAttribute('aria-label')).sort()`);
  await open();
  await wait(async () => (await cards()).length === 3);
  assert.equal(await count('shelf'), '3');
  assert.ok(
    await js(`new Set([...document.querySelectorAll('#books .book')].map(b=>b.style.translate.split(' ')[0])).size>=2`),
    'Masonry columns',
  );
  await wait(() => js(`document.querySelectorAll('#books .cover.ready img').length===3`));
  // 标签：添加、按 #标签 搜索、标签栏筛选。
  await js(
    `__hover([...document.querySelectorAll('#books .book')].find(x=>x.querySelector('.pick').getAttribute('aria-label')==='Alpha')).querySelector('[aria-label="编辑标签"]').click()`,
  );
  await wait(() => js('tagEditor.open'));
  await js(`tagInput.value='动作, 热血';tagForm.requestSubmit()`);
  await wait(async () => JSON.stringify((await js(`byTitle('Alpha')`)).tags) === '["动作","热血"]');
  await js('tagEditor.close()');
  await js(`query.value='#动';query.dispatchEvent(new Event('input',{bubbles:true}))`);
  await wait(async () => JSON.stringify(await cards()) === '["Alpha"]');
  await js(`filters.reset()`);
  await wait(async () => (await cards()).length === 3);
  await js('filterToggle.click()'); // 标签栏只在筛选面板展开时建
  await wait(() => js(`!!tagBar.querySelector('button.tag')`));
  await js(`[...tagBar.querySelectorAll('button.tag')].find(x=>x.textContent.startsWith('热血')).click()`);
  await wait(async () => JSON.stringify(await cards()) === '["Alpha"]');
  await js('filterToggle.click()');
  assert.equal(await js('filterSummary.hidden'), false, 'Active tag filter is shown while the filter panel is closed');
  await js(`clearBtn.click()`);
  await wait(async () => (await cards()).length === 3);
  assert.equal(await js('filterSummary.hidden'), true);
  // 批量移动：把筛选结果移入书库。
  await js(`query.value='beta';query.dispatchEvent(new Event('input',{bubbles:true}))`);
  await wait(async () => JSON.stringify(await cards()) === '["Beta"]');
  await js(`[...bulkActions.querySelectorAll('button')].find(b=>b.textContent.startsWith('移入书库')).click()`);
  await wait(async () => (await js(`byTitle('Beta')`)).place === 'library');
  await js(`filters.reset()`);
  await wait(async () => (await count('shelf')) === '2' && (await count('library')) === '1');
  await js(`document.querySelector('[data-view="all"]').click()`);
  await wait(async () => (await cards()).length === 3);
  await js('shelf.close()');
  // 迁移：文件夹被移动（Gamma 还被改名），原位置删除后变为过期书，记录与标签保留。
  await js(
    `(async()=>{await mk('moved','Alpha',3,'red');await mk('moved','Gamma2',2,'green');await (await navigator.storage.getDirectory()).removeEntry('lib',{recursive:true});})()`,
  );
  await js(`document.querySelector('#bar [data-act="refresh"]').click()`);
  await wait(() => js(`!document.querySelector('#bar [data-act="refresh"]').disabled`));
  assert.equal((await js('records()')).length, 3);
  await open();
  await wait(async () => (await count('expired')) === '3');
  assert.equal(await count('shelf'), '');
  await js(`document.querySelector('[data-view="expired"]').click()`);
  await wait(async () => (await cards()).length === 3);
  await wait(() => js(`document.querySelectorAll('#books .book.expired .cover img').length===3`)); // 过期书仍显示缓存的封面
  // 过期书籍页签多选：删除项用「删除已选书籍 N」，没有「批量恢复…」；顶部一行有「退出多选」。
  await js(
    `document.querySelector('#books .book.expired').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`,
  );
  await js('bulkBtn.click()');
  await wait(() => js(`bulkPop.matches(':popover-open')`));
  assert.deepEqual(
    await js(`[...bulkActions.querySelectorAll('button')].map(b=>b.textContent||b.getAttribute('aria-label'))`),
    ['退出多选', '复制书名 1', '移动到顶部 1', '删除已选的书 1'],
  );
  await js(`bulkActions.querySelector('.bulk-exit').click()`);
  assert.equal(await js(`document.querySelectorAll('#books .book.picked').length`), 0);
  await js('bulkBtn.click()');
  assert.deepEqual(await js(`[...bulkActions.querySelectorAll('button')].map(b=>b.textContent)`), [
    '复制书名 3',
    '移动到顶部 3',
    '批量恢复…',
    '全部删除（3）',
  ]);
  await js('bulkPop.hidePopover()');
  // 批量恢复：同名同封面自动恢复；改名但封面相同的进入确认列表。
  await js(
    `(async()=>{const d=await dirOf('moved');window.showDirectoryPicker=async()=>d;[...bulkActions.querySelectorAll('button')].find(b=>b.textContent==='批量恢复…').click();})()`,
  );
  await wait(() => js('restore.open'));
  assert.equal(await js(`restoreList.querySelectorAll('.match').length`), 1);
  assert.equal(await js(`restoreList.querySelector('input').checked`), true);
  await js('restoreGo.click()');
  await wait(async () => (await js(`byTitle('Gamma2')`))?.missing === undefined && (await count('expired')) === '1');
  const alpha = await js(`byTitle('Alpha')`);
  assert.deepEqual(alpha.tags, ['动作', '热血']);
  assert.equal(alpha.path, 'moved/Alpha');
  await js('shelf.close()');
  // 重新添加文件夹：同名同封面的过期书接回原记录，不产生重复条目，并回到书架。
  await js(
    `(async()=>{await mk('again','Beta',4,'blue');const d=await dirOf('again');window.showDirectoryPicker=async()=>d;document.querySelector('#bar [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`,
  );
  await wait(async () => {
    const b = await js(`byTitle('Beta')`);
    return b.path === 'again/Beta' && b.place === 'shelf';
  });
  assert.equal((await js('records()')).length, 3);
  // 单本恢复：内容不符时可以强制恢复。
  await js(`(async()=>{await (await navigator.storage.getDirectory()).removeEntry('again',{recursive:true});})()`);
  await js(`document.querySelector('#bar [data-act="refresh"]').click()`);
  await wait(() => js(`!document.querySelector('#bar [data-act="refresh"]').disabled`));
  await open();
  await js(`document.querySelector('[data-view="expired"][aria-selected="false"]')?.click()`);
  await wait(async () => JSON.stringify(await cards()) === '["Beta"]'); // 再点已激活的页签会关闭书架
  await js(
    `(async()=>{await mk('other','Zeta',5,'purple');const d=await dirOf('other/Zeta');window.showDirectoryPicker=async()=>d;document.querySelector('#books .pick').click();})()`,
  );
  await wait(() => js('restore.open'));
  assert.equal(await js('restoreGo.textContent'), '强制恢复');
  await js('restoreGo.click()');
  await wait(async () => {
    const r = await js('records()');
    return r.length === 3 && r.some((b) => b.title === 'Zeta' && b.place === 'shelf' && !b.missing);
  });
  await wait(async () => (await count('shelf')) === '3');
  assert.ok(await js(`document.querySelector('[data-view="expired"]').hidden`));
  // 删除后晚到的保存（这里用删除前打开的书名编辑框模拟后台任务）不会把刚删的记录写回。
  await js(
    `__hover([...document.querySelectorAll('#books .book')].find(x=>x.querySelector('.pick').getAttribute('aria-label')==='Zeta')).querySelector('.more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='编辑书名').click()`,
  );
  await wait(() => js('renameBook.open'));
  await js(
    answerConfirm(true) +
      `;__hover([...document.querySelectorAll('#books .book')].find(x=>x.querySelector('.pick').getAttribute('aria-label')==='Zeta')).querySelector('.more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='删除记录').click()`,
  );
  await wait(async () => (await js('records()')).length === 2);
  await js(`renameInput.value='Zeta again';renameForm.requestSubmit()`);
  await delay(400);
  assert.deepEqual((await js('records()')).map((b) => b.title).sort(), ['Alpha', 'Gamma2'], '已删除的书不被写回');
  t.pass(
    'cover thumbnails, masonry, tags, tag search, bulk move, missing books, batch restore, auto relink, forced restore, no write-back after delete',
  );
} finally {
  await t.close();
}
