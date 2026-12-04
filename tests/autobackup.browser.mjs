// 自动备份（core/autobackup.ts、panels/autobackup.ts、panels/storage.ts）：独立临时配置，书目直接写进 IndexedDB 后重新载入。
// 覆盖：「存储与备份」面板的自动备份组（开关默认开、最近一次、浏览器存储的说明）；立即备份写 latest 与当天的快照，内容同导出格式，
// 开头带版本与书数，记忆图按摘要写在 backups/images/、备份里只引用（不内嵌），不带记住的密码；恢复列表（种类与时间、书数、另存为文件：图内嵌进去）；
// 清除全部数据之前另存 clear-*，从它恢复（走导入的合并对话框，图一并恢复）；换了版本后启动先另存 upgrade-*；换到已有自动备份的文件夹时问要不要恢复；关掉后不再另存。
import assert from 'node:assert/strict';
import { browserTest, answerConfirm } from './harness.mjs';

await browserTest({ name: 'autobackup', lang: 'zh-CN' }, async ({ js, wait, cdp, tap, shot }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  await js(`localStorage.setItem('mv2:autoCheck','false')`);
  // 两本书（一本带记住的密码）、自定义封面与普通封面各一张。
  await js(`(async()=>{const {storage}=await import('./src/core/store.ts');
    const book=(id,title,src)=>({id,title,added:Date.now(),place:'shelf',ordered:'nameAsc',tags:['t-'+id],bookmarks:[],sources:[src],pages:[{name:'1.svg'}]});
    await storage().books.put(book('a','Alpha',{key:'',title:'Alpha',pass:'secret',enc:true,locator:{provider:'pack',uri:'',fingerprint:'fpA'}}));
    await storage().books.put(book('b','Beta',{key:'',title:'Beta',locator:{provider:'pack',uri:'',fingerprint:'fpB'}}));
    const c=new OffscreenCanvas(4,6);c.getContext('2d').fillRect(0,0,4,6);const blob=await c.convertToBlob({type:'image/png'});
    await storage().thumbs.put('a:custom',{blob,w:4,h:6});await storage().thumbs.put('a:cover',{blob,w:4,h:6});})()`);
  const reload = async () => {
    await cdp('Page.reload');
    await wait(() => js('document.readyState==="complete"&&!!window.mvCtx?.started'), 'reloaded');
  };
  await reload();
  await js(answerConfirm(true));
  assert.equal(await js('mvCtx.books.size'), 2);
  const AUTO = ['HiBako', 'backups', 'auto'];
  // 页面里的小工具（OPFS 路径、目录列表、读写文本）：每次载入都先装好。
  const HELPERS = `window.__h={async dir(path,create=true){let d=await navigator.storage.getDirectory();for(const n of path)d=await d.getDirectoryHandle(n,{create});return d;},
    async names(path){const out=[];try{for await(const k of (await __h.dir(path,false)).keys())out.push(k);}catch{}return out.sort();},
    async text(path){const d=await __h.dir(path.slice(0,-1),false);return (await (await d.getFileHandle(path.at(-1))).getFile()).text();},
    async write(path,text){const d=await __h.dir(path.slice(0,-1));const w=await (await d.getFileHandle(path.at(-1),{create:true})).createWritable();await w.write(text);await w.close();}};`;
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: HELPERS });
  await js(HELPERS);
  const names = () => js(`__h.names(${JSON.stringify(AUTO)})`);
  const read = (name) => js(`__h.text(${JSON.stringify([...AUTO, name])})`).then(JSON.parse);

  // 1. 面板：设置 › 数据只有「存储与备份」一行，点开是新面板；自动备份默认开着，还没有备份。
  await js('mvCtx.actions.settings()');
  await wait(() => js('settings.open'), 'settings');
  await js(`settings.querySelector('[data-id=storage] button').click()`);
  const S = `document.getElementById('storage')`;
  await wait(() => js(`${S}.open`), 'the storage panel');
  assert.equal(
    await js(`${S}.querySelector('[data-id=autoBackup] [role=switch]').getAttribute('aria-checked')`),
    'true',
  );
  await wait(() => js(`${S}.querySelector('.ab-status').textContent==='还没有'`), 'no backup yet');
  assert.match(
    await js(`${S}.querySelector('[data-id=autoBakNote]').textContent`),
    /备份在浏览器存储里.*换到其他文件夹/,
  );

  // 2. 立即备份：latest 与当天的快照；格式同导出，开头带版本与书数；记忆图按摘要引用（同一张图只写一个文件）、不带密码。
  await tap('#storage .ab-now');
  await wait(() => js(`${S}.querySelector('.ab-status').textContent.includes('2 本书')`), 'the latest backup');
  const list = await names();
  assert.equal(list.length, 2);
  assert.ok(list.includes('latest.json') && list.some((n) => /^day-\d{4}-\d{2}-\d{2}\.json$/.test(n)), list.join());
  const latest = await read('latest.json');
  assert.deepEqual(Object.keys(latest), [
    'app',
    'format',
    'schemaVersion',
    'exported',
    'version',
    'count',
    'storage',
    'books',
    'thumbs',
    'images',
  ]);
  assert.equal(latest.count, 2);
  assert.match(latest.version, /^\d+\.\d+\.\d+/);
  assert.deepEqual(latest.thumbs, [], 'Pictures are not inlined');
  assert.deepEqual(
    latest.images.map((x) => x.key),
    ['a:cover', 'a:custom'],
  );
  assert.equal(latest.images[0].sum, latest.images[1].sum, 'The same picture');
  assert.deepEqual(
    await js(`__h.names(['HiBako','backups','images'])`),
    [latest.images[0].sum + '.png', 'index.json'].sort(),
    'The test pictures are PNG',
  );
  assert.equal(latest.books.find((b) => b.id === 'a').sources[0].pass, undefined, 'No remembered password');
  assert.equal(latest.books.find((b) => b.id === 'a').sources[0].enc, true);
  await shot('autobackup-panel');

  // 3. 恢复列表：最新与每日两份，书数与大小；另存为文件。
  await tap('#storage .ab-restore');
  await wait(() => js(`document.querySelector('dialog.ab-list')?.open`), 'the list');
  await wait(
    () =>
      js(
        `[...document.querySelectorAll('.ab-list .ab-item small')].every(s=>/ · 2 本书 · \\d+ KB$/.test(s.textContent))`,
      ),
    'counts',
  );
  assert.deepEqual(await js(`[...document.querySelectorAll('.ab-list .ab-item .set-label')].map(x=>x.textContent)`), [
    '最新',
    '每日',
  ]);
  await js(
    `window.showSaveFilePicker=async o=>{window.savedName=o.suggestedName;return {createWritable:async()=>({write:async b=>{window.saved=b;},close:async()=>{window.savedDone=true;}})};}`,
  );
  await js(`document.querySelector('.ab-list .ab-item[data-name="latest.json"] .ab-save').click()`);
  await wait(() => js('window.savedDone===true'), 'saved');
  assert.equal(await js('savedName'), 'mangaview-backup-latest.json');
  const saved = JSON.parse(await js('saved.text()'));
  assert.equal('images' in saved, false, 'The saved file carries its pictures');
  assert.deepEqual(
    saved.thumbs.map((x) => x.key),
    ['a:cover', 'a:custom'],
  );
  assert.ok(saved.thumbs.every((x) => x.data.length > 0 && x.w === 4 && x.h === 6));
  await shot('autobackup-list');
  await js(`document.querySelector('dialog.ab-list').close()`);
  await js(`${S}.close();settings.close()`);

  // 4. 清除全部数据：之前另存 clear-*；之后从它恢复（合并），书回来了。
  await js('mvCtx.actions.clear()');
  await wait(() => js('mvCtx.books.size===0'), 'cleared');
  const cleared = (await names()).find((n) => n.startsWith('clear-'));
  assert.ok(cleared, 'A clear-* backup');
  assert.equal((await read(cleared)).count, 2);
  await js('mvCtx.actions.storage()');
  await tap('#storage .ab-restore');
  await wait(
    () => js(`!!document.querySelector('.ab-list .ab-item[data-name="${cleared}"]')`),
    'the clear backup in the list',
  );
  await js(`document.querySelector('.ab-list .ab-item[data-name="${cleared}"] .ab-go').click()`);
  await wait(() => js(`!!document.querySelector('dialog.bak-ask:not(.ab-list)')?.open`), 'the merge / replace dialog');
  assert.match(await js(`document.querySelector('dialog.bak-ask:not(.ab-list) .bak-summary').textContent`), /2 本书/);
  await js(`document.querySelector('dialog.bak-ask:not(.ab-list) .bak-actions .primary').click()`);
  await wait(
    () => js('document.readyState==="complete"&&!!window.mvCtx?.started&&mvCtx.books.size===2'),
    'restored',
    20000,
  );
  assert.deepEqual(
    await js(`(async()=>{const {storage}=await import('./src/core/store.ts');const t=storage().thumbs;
      return Promise.all(['a:custom','a:cover'].map(async k=>{const r=await t.get(k);return [k,r?.blob?.size>0,r?.w,r?.h];}));})()`),
    [
      ['a:custom', true, 4, 6],
      ['a:cover', true, 4, 6],
    ],
    'The pictures come back with the restore',
  );
  assert.equal(
    (await names()).some((n) => n.startsWith('restore-')),
    false,
    'Nothing to keep before restoring into an empty library',
  );
  await js(answerConfirm(true));

  // 5. 换了版本：启动后先把旧的 latest 另存为 upgrade-*，再写新的。
  const old = (await js(`__h.text(${JSON.stringify([...AUTO, 'latest.json'])})`)).replace(
    /"version":"[^"]+"/,
    '"version":"0.0.1"',
  );
  await js(`__h.write(${JSON.stringify([...AUTO, 'latest.json'])},${JSON.stringify(old)})`);
  await reload();
  await wait(async () => (await names()).some((n) => n.startsWith('upgrade-')), 'the upgrade backup', 25000);
  const up = (await names()).find((n) => n.startsWith('upgrade-'));
  assert.equal((await read(up)).version, '0.0.1');
  await wait(async () => (await read('latest.json')).version !== '0.0.1', 'a new latest');

  // 6. 换到已有自动备份的文件夹：问要不要恢复（这里取消）。
  const copy = await js(`__h.text(${JSON.stringify([...AUTO, 'latest.json'])})`);
  await js(`(async()=>{await __h.write(['user','pick','HiBako','hibako.json'],JSON.stringify({app:'HiBako',layout:1,created:1}));
    await __h.write(['user','pick','HiBako','backups','auto','latest.json'],${JSON.stringify(copy)});
    window.showDirectoryPicker=async()=>__h.dir(['user','pick']);})()`);
  await js(answerConfirm(false));
  await js('mvCtx.actions.storage()');
  await wait(() => js(`!!${S}.querySelector('.dd-choose')`), 'the storage panel');
  await tap('#storage .dd-choose');
  await wait(() => js('window.asked.length===1'), 'asked');
  assert.match(await js('window.asked[0]'), /这个文件夹里有自动备份（最新一份：.+，2 本书）/);
  await wait(
    () => js(`${S}.querySelector('[data-id=autoBakNote]').textContent.includes('HiBako/backups/auto')`),
    'the folder note',
  );

  // 7. 关掉：状态为「已关闭」，清除前不再另存。
  await js(`${S}.querySelector('[data-id=autoBackup] [role=switch]').click()`);
  await wait(() => js(`${S}.querySelector('.ab-status').textContent==='已关闭'`), 'off');
  assert.equal(await js(`localStorage.getItem('mv2:autoBackup')`), 'false');
  await js(`${S}.close()`);
  const before = await js(`__h.names(['user','pick','HiBako','backups','auto'])`);
  await js(answerConfirm(true));
  await js('mvCtx.actions.clear()');
  await wait(() => js('mvCtx.books.size===0'), 'cleared again');
  assert.deepEqual(await js(`__h.names(['user','pick','HiBako','backups','auto'])`), before, 'No clear-* while off');
  return 'auto backup: panel group, run now (latest + day, head, pictures by digest in images/, no passwords), list with counts and save-as (pictures inlined), clear-* before clearing and restoring from it (pictures too), upgrade-* after a version change, offer on a folder with backups, off stops snapshots';
});
