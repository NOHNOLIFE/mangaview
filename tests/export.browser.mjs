// 导出书籍的对话框（shelf/export.ts）：书卡片「更多」与批量操作菜单的入口、设置（形式的记忆）、选择位置、名字改写表、进度与取消、结果。
// 目标文件夹是页面里的内存替身（WriteFolder），读文件的 openRaw 是读 OPFS 测试数据的替身（A1 的实现合并前仍是空实现）；不碰真实目录。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { browserTest } from './harness.mjs';

await browserTest({ name: 'export', media: true, lang: 'en-US' }, async ({ js, wait, key, shot, settled }) => {
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  // 三本书：Alpha（两张图）、Beta（一张图）、Gamma（一张图与一个音频）。
  await js(`(async()=>{const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('zz',{create:true});
    const svg=c=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="100%" height="100%" fill="'+c+'"/></svg>'],{type:'image/svg+xml'});
    for(const [n,k] of [['Alpha',2],['Beta',1],['Gamma',1]]){const d=await root.getDirectoryHandle(n,{create:true});
      for(let i=1;i<=k;i++)await mvMedia.write(d,i+'.svg',svg('#'+(3+i)+'5'+(6+i)));
      if(n==='Gamma')await mvMedia.write(d,'2.wav',mvMedia.wav({seconds:0.3}));}
    window.showDirectoryPicker=async()=>root;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js('mvCtx.books.size===3'), '3 books');
  // 替身：内存里的目标文件夹（close 之前文件不出现，abort 不留）、读 OPFS 的 openRaw、系统为 windows。
  await js(`(async()=>{const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('zz');
    window.__mem=name=>{const items=new Map();return {name,items,
      has:async n=>items.has(n),
      folder:async n=>{let x=items.get(n);if(!x)items.set(n,x=__mem(n));return x},
      create:async n=>{const parts=[];let over=false;return {write:async c=>{if(!over)parts.push(c.slice())},close:async()=>{if(!over){over=true;items.set(n,new Blob(parts))}},abort:async()=>{over=true}}},
      remove:async n=>{items.delete(n)}}};
    window.__tree=async(f,pre='')=>{const out={};for(const [n,x] of f.items){if(x instanceof Blob)out[pre+n]=await x.text();else Object.assign(out,await __tree(x,pre+n+'/'))}return out};
    window.__dest=__mem('out');
    mvCtx.host.files.pickWriteFolder=async o=>{window.__pickOpts=o;return window.__dest};
    mvCtx.host.system.platform=()=>'windows';
    window.__stall=null;
    mvCtx.resolver.openRaw=async(book,page)=>{const f=await (await (await root.getDirectoryHandle(book.title)).getFileHandle(page.name)).getFile();
      if(window.__stall===book.title)return {name:f.name,size:f.size,stream:()=>new ReadableStream({pull:()=>new Promise(()=>{})})};
      return {name:f.name,size:f.size,stream:()=>f.stream()}};})()`);
  await js('barTitle.click()');
  await wait(() => js('shelf.open'), 'shelf');
  const card = (t) =>
    `[...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.pick').getAttribute('aria-label')==='${t}')`;
  const exportFrom = async (t) => {
    await wait(
      () =>
        js(
          `(()=>{__hover(${card(t)}).querySelector('.actions .more').click();const it=[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='Export…');it?.click();return !!it})()`,
        ),
      'the Export… item of ' + t,
    );
    await wait(() => js('exportDialog.open'), 'the export dialog');
  };
  const box = async () => {
    await settled();
    return js(`(r=>[r.width,Math.round(r.left)])(exportDialog.getBoundingClientRect())`);
  };
  const stage = () => js('exportDialog.dataset.stage');

  // 1. 单本：卡片的「更多」→「导出…」；设置一步：标题、书名、形式（记住上次的选择）。
  await exportFrom('Alpha');
  assert.equal(await stage(), 'setup');
  assert.equal(await js('exportTitle.textContent'), 'Export a book');
  assert.deepEqual(await js(`[...exportBooks.children].map(x=>x.textContent)`), ['Alpha']);
  const radios = () =>
    js(`[...exportDialog.querySelectorAll('[role=radio]')].map(b=>b.textContent+':'+b.getAttribute('aria-checked'))`);
  assert.deepEqual(await radios(), ['Folder:false', 'Archive (.zip, uncompressed):true'], 'Archive by default');
  assert.equal(await js('exportNotes.hidden'), true, 'No notes for a plain folder book');
  const setupBox = await box();
  await js(`exportDialog.querySelector('[data-form="folder"]').click()`);
  assert.deepEqual(await radios(), ['Folder:true', 'Archive (.zip, uncompressed):false']);
  assert.equal(await js(`localStorage.getItem('mv2:exportForm')`), '"folder"', 'The choice is remembered');
  await js(`exportDialog.querySelector('[data-form="folder"]').focus()`);
  await key('ArrowRight');
  assert.deepEqual(await radios(), ['Folder:false', 'Archive (.zip, uncompressed):true'], 'Arrow keys switch the form');
  await key('ArrowLeft');
  assert.deepEqual(await radios(), ['Folder:true', 'Archive (.zip, uncompressed):false']);
  assert.equal(await js('document.activeElement.dataset.form'), 'folder');
  await shot('export-setup');
  await js('exportGo.click()');
  await wait(() => js('!!document.getElementById("exportFinish")'), 'done');
  assert.equal(await js('__pickOpts.id'), 'mv-export');
  const out1 = await js('__tree(__dest)');
  assert.deepEqual(Object.keys(out1).sort(), ['Alpha/1.svg', 'Alpha/2.svg', 'Alpha/hibako.hib']);
  assert.match(out1['Alpha/1.svg'], /<svg/);
  // 存档是 zip 容器（book.json + 记忆图）。
  const hib =
    await js(`(async()=>{const {openHib}=await import('./src/core/hib.ts'),{openZip}=await import('./src/pack/zip.ts');
    return (await openHib(openZip,__dest.items.get('Alpha').items.get('hibako.hib'))).hib})()`);
  assert.deepEqual(
    [hib.app, hib.kind, hib.version, hib.id],
    ['HiBako', 'book', version, await js(`[...mvCtx.books.values()].find(b=>b.title==='Alpha').id`)],
  );
  assert.equal(await js('exportSum.textContent'), 'Books exported: 1.');
  assert.equal(await js('exportReport.children.length'), 0, 'Nothing to report');
  assert.equal(await js('!!document.getElementById("exportPackHint")'), false, 'No archive hint for folders');
  assert.deepEqual(await box(), setupBox, 'The dialog keeps its width and place');
  await shot('export-done');
  await js('exportFinish.click()');
  await wait(() => js('!exportDialog.open'), 'closed');

  // 2. 批量：批量操作菜单的「导出… 3」；有不合法的书名 → 改写表（改动的字符高亮）→ 全部改写并继续；重名加「 (2)」。
  await js(`(()=>{const b=[...mvCtx.books.values()].find(b=>b.title==='Beta');b.name='Be:ta?';mvCtx.drawShelf()})()`);
  // Gamma 的音频按记录有 5GB：选压缩包时提醒超过 4GB 与大的媒体，选文件夹时没有。
  await js(`[...mvCtx.books.values()].find(b=>b.title==='Gamma').pages.find(p=>p.name==='2.wav').size=5e9`);
  await js('bulkBtn.click()');
  await wait(() => js(`bulkPop.matches(':popover-open')`), 'bulk menu');
  await js(`[...bulkActions.querySelectorAll('button')].find(b=>b.textContent==='Export… (3)').click()`);
  await wait(() => js('exportDialog.open'), 'the export dialog');
  assert.equal(await js('exportTitle.textContent'), 'Export 3 books');
  assert.deepEqual((await js(`[...exportBooks.children].map(x=>x.textContent)`)).sort(), ['Alpha', 'Be:ta?', 'Gamma']);
  const notes = () =>
    js(
      `exportNotes.hidden?[]:[...exportNotes.children].map(li=>[li.dataset.note,li.querySelector('small')?.textContent??''])`,
    );
  assert.deepEqual(await notes(), [], 'No notes for folders');
  await js(`exportDialog.querySelector('[data-form="cbz"]').click()`);
  assert.deepEqual(await notes(), [
    ['exportNote4g', 'Gamma'],
    ['exportNoteMedia', 'Gamma'],
  ]);
  await shot('export-notes');
  await js(`exportDialog.querySelector('[data-form="folder"]').click()`);
  assert.deepEqual(await notes(), []);
  await js('exportGo.click()');
  await wait(async () => (await stage()) === 'names', 'the rename table');
  assert.deepEqual(
    await js(
      `[...exportRenames.children].map(li=>[li.querySelector('.ex-old').textContent,li.querySelector('.ex-new').textContent,[...li.querySelectorAll('mark')].map(m=>m.textContent).join('')])`,
    ),
    [['Be:ta?', 'Be：ta？', '：？']],
  );
  assert.deepEqual(await js(`[...exportActions.children].map(b=>b.textContent)`), [
    'Cancel',
    'Rename all and continue',
  ]);
  assert.deepEqual(await box(), setupBox);
  await shot('export-names');
  await js('exportRename.click()');
  await wait(() => js('!!document.getElementById("exportFinish")'), 'done');
  const out2 = Object.keys(await js('__tree(__dest)')).sort();
  for (const need of [
    'Alpha (2)/1.svg',
    'Alpha (2)/hibako.hib',
    'Be：ta？/1.svg',
    'Gamma/1.svg',
    'Gamma/2.wav',
    'Gamma/hibako.hib',
  ])
    assert.ok(out2.includes(need), need + ' is written');
  assert.equal(await js('exportSum.textContent'), 'Books exported: 3.');
  assert.deepEqual(
    await js(
      `[...exportReport.querySelectorAll('section')].map(s=>[s.dataset.group,[...s.querySelectorAll('li')].map(li=>li.textContent)])`,
    ),
    [['exportRenamed', ['Be:ta?→ Be：ta？']]],
  );
  await js('exportFinish.click()');
  // 改写表里「取消」：关掉对话框，什么也不写。
  await js(`window.__dest=__mem('none')`);
  await js('bulkBtn.click()');
  await wait(() => js(`bulkPop.matches(':popover-open')`), 'bulk menu');
  await js(`[...bulkActions.querySelectorAll('button')].find(b=>b.textContent==='Export… (3)').click()`);
  await wait(() => js('exportDialog.open'), 'the export dialog');
  await js('exportGo.click()');
  await wait(async () => (await stage()) === 'names', 'the rename table');
  await js(`[...exportActions.children].find(b=>b.textContent==='Cancel').click()`);
  await wait(() => js('!exportDialog.open'), 'closed by Cancel');
  assert.deepEqual(await js('__tree(__dest)'), {}, 'Nothing is written');

  // 3. 进度与取消：卡在 Gamma 的第一个文件；Esc 等同取消（对话框不关），这本书已建的东西清掉，结果里列为已取消。
  await js(`window.__dest=__mem('out2');window.__stall='Gamma'`);
  await exportFrom('Gamma');
  await js('exportGo.click()');
  await wait(() => js(`exportDialog.dataset.stage==='run'&&exportBook.textContent==='Gamma'`), 'running');
  await wait(() => js(`exportFile.textContent==='1.svg'`), 'the current file');
  assert.equal(await js(`exportBar.getAttribute('role')`), 'progressbar');
  assert.match(await js('exportNums.textContent'), /^1 \/ 1 · /);
  assert.deepEqual(await box(), setupBox);
  await shot('export-run');
  await key('Escape');
  await wait(() => js('!!document.getElementById("exportFinish")'), 'cancelled');
  assert.equal(await js('exportDialog.open'), true, 'Esc cancels the export but keeps the dialog');
  assert.equal(await js('exportSum.textContent'), 'Cancelled. Books already exported are kept: 0.');
  assert.deepEqual(
    await js(
      `[...exportReport.querySelectorAll('section')].map(s=>[s.dataset.group,[...s.querySelectorAll('li')].map(li=>li.textContent)])`,
    ),
    [['exportNotDone', ['GammaCancelled']]],
  );
  assert.deepEqual(await js('__tree(__dest)'), {}, 'The half-written book is removed');
  await key('Escape');
  await wait(() => js('!exportDialog.open'), 'Esc closes the finished dialog');
  return 'single and batch export from the card and batch menus, the remembered form, the rename table, progress, cancel and the result';
});
