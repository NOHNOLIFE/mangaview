// 压缩包密码（shelf/packpass.ts、core/keyring.ts、书架格子的锁 card.ts、备份页说明 panels/backup.ts）：独立临时配置，
// 加密的 CBZ 由 tests/packfix.mjs 在 Node 里现场生成、写进 OPFS；书目记录直接构造（源带 locator / file / enc），写进 IndexedDB 后重新载入。
// 覆盖：启动时打开上次的加密书即问密码、取消不打开；书架格子显示锁（TR，不灰化）、没有封面用文字封面；点卡片弹密码框（书架仍开着），
// 密码错在框内提示、可重输，对了打开书、锁消失、补上封面、不记住时不写 pass；本次输入的密码经跨窗口通道共享（pw / want / all）；
// 勾选「记住密码」写 source.pass 并保存，重新载入后直接打开、不弹框；启动清理只删有加密条目且没记住密码的包的解压缓存；备份页的说明。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';
import { makeZip } from './packfix.mjs';

const svg = (fill) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="100%" height="100%" fill="${fill}"/></svg>`;
const zip = makeZip([
  { name: '001.svg', data: svg('#a46'), enc: 'aes', password: 'secret' },
  { name: '002.svg', data: svg('#4a6'), enc: 'zipcrypto', password: 'secret', method: 'deflate' },
]);

await browserTest({ name: 'packpass', lang: 'zh-CN' }, async ({ js, wait, cdp, tap, shot }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  await js(`localStorage.setItem('mv2:autoCheck','false')`);
  // 写包、扫出页表与包指纹，构造书目记录。
  const fp = await js(`(async()=>{
    const bytes=Uint8Array.from(atob(${JSON.stringify(zip.toString('base64'))}),c=>c.charCodeAt(0));
    const root=await navigator.storage.getDirectory(),h=await root.getFileHandle('Locked.cbz',{create:true}),w=await h.createWritable();await w.write(bytes);await w.close();
    const {createPackProvider}=await import('./src/pack/provider.ts');
    const p=createPackProvider({getFile:r=>r.getFile(),cache:async()=>null,stream:{url:()=>null},password:async()=>[]});
    let g;for await(const x of p.scanEntries([h]))g=x;p.close();
    const {storage}=await import('./src/core/store.ts');
    await storage().books.put({id:'pk',title:'Locked',added:Date.now(),place:'shelf',ordered:'nameAsc',tags:[],bookmarks:[],
      sources:[{key:'',title:'Locked',locator:g.locator,file:g.file,enc:true}],pages:g.pages});
    return g.locator.fingerprint;})()`);
  assert.ok(fp, 'The pack is scanned');
  await js(`localStorage.setItem('mv2:last','"pk"')`);
  const reload = async () => {
    await cdp('Page.reload');
    await wait(() => js('document.readyState==="complete"&&!!window.mvCtx?.started'), 'reloaded');
  };
  const dialogOpen = () => js('!!window.packPass?.open');

  // 1. 启动时打开上次的书（加密、没记住密码）：问密码；取消则不打开。
  await reload();
  await wait(dialogOpen, 'the password dialog at startup');
  assert.match(await js('packPassText.textContent'), /Locked/);
  assert.deepEqual(await js('[packPassKeep.checked,packPassWrong.hidden,document.activeElement?.id]'), [
    false,
    true,
    'packPassInput',
  ]);
  await tap('#packPass .cf-cancel');
  await wait(async () => !(await dialogOpen()), 'closed');
  assert.equal(await js('mvCtx.current'), null, 'Cancel does not open the book');

  // 2. 书架：格子带锁（TR），不灰化；没有封面用文字封面。
  await js('barTitle.click()');
  await wait(() => js('shelf.open'), 'shelf');
  const card = '#books .book[data-id="pk"]';
  await wait(
    () => js(`!!document.querySelector('${card} > .t-lock')&&!!document.querySelector('${card} .text-cover')`),
    'the lock',
  );
  assert.deepEqual(
    await js(
      `(()=>{const c=document.querySelector('${card}'),l=c.querySelector(':scope > .t-lock');return [l.getAttribute('aria-label'),!!l.querySelector('.i'),c.classList.contains('is-bad'),!!c.querySelector(':scope > .t-warn'),mvCtx.packPass.locked(mvCtx.books.get('pk'))];})()`,
    ),
    ['需要密码：点击解锁', true, false, false, true],
  );
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 700 });
  await js(
    `(async()=>{const {setHot}=await import('./src/ui/tilekit.ts');setHot(document.querySelector('${card}'),false);})()`,
  );
  // 不 hot 时锁在 TR（与异常标记同位），hot 时让位给按钮层。
  await wait(
    () =>
      js(
        `(()=>{const c=document.querySelector('${card}'),l=c.querySelector(':scope > .t-lock'),a=c.getBoundingClientRect(),b=l.getBoundingClientRect();
          return getComputedStyle(l).opacity==='1'&&b.right<=a.right&&a.right-b.right<12&&b.top-a.top<12&&b.width>10;})()`,
      ),
    'the lock in the top-right corner',
  );
  await shot('packpass-lock');

  // 3. 点卡片：密码框盖在书架之上；密码错在框内提示，对了打开书、锁消失。
  await js(`window.__ch=[];window.__bc=new BroadcastChannel('mv-packpass');__bc.onmessage=e=>__ch.push(e.data);`);
  await tap(card + ' .pick');
  await wait(dialogOpen, 'the password dialog');
  assert.equal(await js('shelf.open'), true, 'The shelf stays open behind the dialog');
  await js(`packPassInput.value='wrong';packPassInput.dispatchEvent(new Event('input'))`);
  await tap('#packPass .cf-ok');
  await wait(() => js('!packPassWrong.hidden'), 'the wrong-password hint');
  assert.match(await js('packPassWrong.textContent'), /密码不对/);
  assert.equal(await dialogOpen(), true, 'Still asking');
  await shot('packpass-wrong');
  await js(`packPassInput.value='secret';packPassInput.dispatchEvent(new Event('input'))`);
  assert.equal(await js('packPassWrong.hidden'), true, 'Typing clears the hint');
  await tap('#packPass .cf-ok');
  await wait(() => js(`mvCtx.current?.id==='pk'&&!shelf.open`), 'the book opens');
  assert.equal(await dialogOpen(), false);
  assert.equal(await js(`mvCtx.books.get('pk').sources[0].pass`), undefined, 'Not remembered unless ticked');
  assert.equal(
    await js(`mvCtx.resolver.openImage(mvCtx.books.get('pk'),mvCtx.books.get('pk').pages[1]).then(r=>r.blob.text())`),
    svg('#4a6'),
    'Entries read with the session password',
  );
  await wait(() => js(`!!mvCtx.books.get('pk').fp?.thumb`), 'the cover is made after unlocking');
  assert.equal(await js(`mvCtx.packPass.locked(mvCtx.books.get('pk'))`), false);
  await js('barTitle.click()');
  await wait(
    () =>
      js(`shelf.open&&!document.querySelector('${card} > .t-lock')&&!!document.querySelector('${card} .cover img')`),
    'no lock, a real cover',
  );
  await js('shelf.close()');

  // 4. 跨窗口：本次输入的密码发给其他窗口；新窗口要一份时回全部；收到别的窗口的密码即记入。
  await wait(
    () => js(`__ch.some(m=>m.type==='pw'&&m.fp===${JSON.stringify(fp)}&&m.pw==='secret')`),
    'shared with other windows',
  );
  await js(`__bc.postMessage({type:'want'})`);
  await wait(
    () => js(`__ch.some(m=>m.type==='all'&&m.list.some(([f,p])=>f===${JSON.stringify(fp)}&&p==='secret'))`),
    'all on want',
  );
  await js(`__bc.postMessage({type:'pw',fp:'other-pack',pw:'shared'})`);
  await wait(
    () =>
      js(
        `mvCtx.packPass.candidates({key:'',title:'x',locator:{provider:'pack',uri:'',fingerprint:'other-pack'}},'other-pack')[0]==='shared'`,
      ),
    'a password from another window',
  );

  // 5. 重新载入（内存里的密码没了）：再问；勾选「记住密码」→ 写 source.pass 并保存；再载入直接打开、不弹框。
  await reload();
  await wait(dialogOpen, 'asked again after reloading');
  await js(`packPassInput.value='secret';packPassKeep.checked=true`);
  await tap('#packPass .cf-ok');
  await wait(() => js(`mvCtx.current?.id==='pk'`), 'opened');
  assert.equal(
    await js(`import('./src/core/store.ts').then(async({storage})=>(await storage().books.get('pk')).sources[0].pass)`),
    'secret',
    'Remembered and saved',
  );
  await reload();
  await wait(() => js(`mvCtx.current?.id==='pk'`), 'opened without asking');
  assert.equal(await dialogOpen(), false);

  // 6. 启动清理：有加密条目且没记住密码的包，解压缓存在启动后清掉；其他包的留着。
  await js(`(async()=>{await mvCtx.host.data.useOpfs();const c=await mvCtx.dataDir.cache();
    const s=()=>new ReadableStream({start(k){k.enqueue(new Uint8Array([1,2,3]));k.close();}});
    await c.put(${JSON.stringify(fp)},'001.svg',3,s());await c.put('orphan','a',3,s());
    const b=mvCtx.books.get('pk');delete b.sources[0].pass;await mvCtx.persist(b);})()`);
  assert.deepEqual((await js(`mvCtx.dataDir.cache().then(c=>c.packs())`)).sort(), [fp, 'orphan'].sort());
  await reload();
  await wait(dialogOpen, 'asked (the pass was dropped)');
  await wait(
    () => js(`mvCtx.dataDir.cache().then(c=>c.packs()).then(l=>l.length===1&&l[0]==='orphan')`),
    'the locked pack cache is dropped at startup',
  );
  await tap('#packPass .cf-cancel');

  // 7. 备份页的说明。
  assert.match(
    await js(`mvCtx.settings.find(x=>x.id==='bakPackPass').render().textContent`),
    /已记住的压缩包密码（未加密）/,
  );
  return 'locked packs show a lock, ask on open (wrong password retries, cancel keeps closed), share session passwords, remember on request, and drop their cache at startup';
});
