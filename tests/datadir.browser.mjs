// 数据文件夹与解压缓存（platform/web/datadir.ts、packcache.ts、panels/datadir.ts）：独立临时配置，OPFS 里的目录句柄充当「用户所选文件夹」
// （把 window.showDirectoryPicker 换成返回它的函数，不弹系统选择框）。覆盖：IndexedDB 从 v2 升级到 v3 后旧数据仍在、默认用浏览器存储（不询问）、
// 布局创建、再次选择已有的 HiBako 文件夹、布局更新的文件夹不采用、更换位置时删掉旧缓存、切片的写入与读取（键为「条目 + 偏移」、取消、放不下）、
// 按最近访问以切片为单位淘汰（单个条目超过总上限时淘汰它自己的旧切片，守护的当前位置附近的留下）、别的窗口打开中的包不淘汰、清空、
// 索引丢了或是旧版按目录重建（删掉旧版的整条缓存文件）、「存储与备份」面板里的三行，以及要恢复授权时的横幅。
import assert from 'node:assert/strict';
import { openBrowser, answerConfirm } from './harness.mjs';

const t = await openBrowser({
  name: 'datadir',
  open: false,
  serve: (path, data) => (path === 'blank' ? '<!doctype html><title>blank</title>' : data),
});
const { cdp, js, wait, tap, origin } = t;
// 页面里的小工具：OPFS 路径、目录列表、按字节规律生成的流（i % 251），以及取到对象。
const HELPERS = `window.__h={
  async dir(path,create=true){let d=await navigator.storage.getDirectory();for(const n of path)d=await d.getDirectoryHandle(n,{create});return d;},
  async has(path){try{const d=await __h.dir(path.slice(0,-1),false);const n=path.at(-1);try{await d.getDirectoryHandle(n);return true}catch{}await d.getFileHandle(n);return true}catch{return false}},
  async names(path){const out=[];for await(const k of (await __h.dir(path,false)).keys())out.push(k);return out.sort();},
  async text(path){const d=await __h.dir(path.slice(0,-1),false);return (await (await d.getFileHandle(path.at(-1))).getFile()).text();},
  async write(path,text){const d=await __h.dir(path.slice(0,-1));const w=await (await d.getFileHandle(path.at(-1),{create:true})).createWritable();await w.write(text);await w.close();},
  blob(size){const b=new Uint8Array(size);for(let i=0;i<size;i++)b[i]=i%251;return new Blob([b]);},
  picker(path){window.showDirectoryPicker=async()=>__h.dir(path);},
};`;
try {
  const go = async (url, ready) => {
    await cdp('Page.navigate', { url });
    await wait(
      () => js(`location.href===${JSON.stringify(url)}&&document.readyState==='complete'&&${ready}`),
      'load ' + url,
    );
  };

  // 1. 存储结构从 v2 升级到 v3：旧的书目与缩略图仍在，新增 meta 库。
  await go(origin + 'blank', 'true');
  await js(`(async()=>{const db=await new Promise((ok,no)=>{const r=indexedDB.open('mangaview-reader-v2',2);
    r.onupgradeneeded=()=>{r.result.createObjectStore('books',{keyPath:'id'});r.result.createObjectStore('thumbs');};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
    await new Promise(ok=>{const tx=db.transaction(['books','thumbs'],'readwrite');tx.objectStore('books').put({id:'old1',title:'Old'});tx.objectStore('thumbs').put({w:4},'old1:cover');tx.oncomplete=ok;});db.close();})()`);
  assert.deepEqual(
    await js(`(async()=>{const {createIdbStore}=await import('./src/platform/web/idbStore.ts');const s=createIdbStore();
      const out=[(await s.books.get('old1'))?.title,(await s.thumbs.get('old1:cover'))?.w];
      await s.meta.put('k',{v:1});out.push((await s.meta.get('k'))?.v);await s.meta.delete('k');out.push(await s.meta.get('k'));
      await s.books.delete('old1');await s.thumbs.delete('old1:cover');
      out.push(await new Promise(ok=>{const r=indexedDB.open('mangaview-reader-v2');r.onsuccess=()=>{const d=r.result;const v=[d.version,[...d.objectStoreNames].sort()];d.close();ok(v);};}));
      return out;})()`),
    ['Old', 4, 1, null, [3, ['books', 'meta', 'thumbs']]],
    'v2 → v3 keeps books and thumbnails and adds the meta store',
  );

  // 2. 应用里：默认就是浏览器存储（不询问）；能选文件夹；第一次用到时建好布局。
  await go(origin, '!!window.mvCtx&&document.querySelector("#empty")?.hidden===false');
  await js(HELPERS);
  assert.deepEqual(
    await js(
      `(async()=>[await mvCtx.host.data.state(),mvCtx.host.data.label(),!!(await mvCtx.dataDir.cache()),mvCtx.host.data.canChoose()])()`,
    ),
    ['opfs', null, true, true],
  );
  assert.equal(
    await js('!!document.getElementById("dataDir")?.checkVisibility()'),
    false,
    'No restore banner with browser storage',
  );
  await js(`mvCtx.host.data.dir(['cache','pack']).then(()=>1)`);
  assert.deepEqual(
    await js(`__h.text(['HiBako','hibako.json']).then(s=>{const m=JSON.parse(s);return [m.app,m.layout]})`),
    ['HiBako', 1],
  );

  // 3. 切片的写入与读取（OPFS 里）：键为「条目 + 偏移」。
  const MB3 = 3 * 1024 * 1024 + 17;
  assert.deepEqual(
    await js(`(async()=>{const c=await mvCtx.dataDir.cache();window.__c=c;
      const ok=await c.put('pack-a','v/a.mp4',0,__h.blob(${MB3}));
      const f=await c.get('pack-a','v/a.mp4',0);const head=new Uint8Array(await f.slice(0,4).arrayBuffer()),tail=new Uint8Array(await f.slice(${MB3}-2).arrayBuffer());
      return [ok,f.size,[...head],[...tail],await c.get('pack-a','v/a.mp4',${MB3}),await c.get('pack-a','v/b.mp4',0),await c.put('pack-a','v/a.mp4',0,__h.blob(${MB3})),await c.usage(),await c.packs()];})()`),
    [true, MB3, [0, 1, 2, 3], [(MB3 - 2) % 251, (MB3 - 1) % 251], null, null, true, MB3, ['pack-a']],
    'A slice is written and read back as a File; other offsets and entries miss',
  );
  const files = await js(
    `(async()=>{const top=await __h.names(['HiBako','cache','pack']);const d=top.find(n=>n!=='index.json');return [top,await __h.names(['HiBako','cache','pack',d])];})()`,
  );
  assert.ok(files[0].includes('index.json') || files[0].length === 1, 'The pack folder plus the index');
  const packDir = files[0].find((n) => n !== 'index.json');
  assert.match(packDir, /^[0-9a-f]{16}$/, 'Pack folders are named by hash');
  assert.equal(files[1].length, 2);
  assert.ok(files[1].includes('id'));
  assert.match(
    files[1].find((n) => n !== 'id'),
    /^[0-9a-f]{16}-0$/,
    'Slice files are named by the entry hash and the offset, without an extension',
  );
  await wait(() => js(`__h.has(['HiBako','cache','pack','index.json'])`), 'the index is written (debounced)');
  assert.deepEqual(
    await js(`(async()=>{const c=__c,ac=new AbortController();ac.abort();
      const cut=await c.put('pack-a','cut',0,__h.blob(100),ac.signal);
      return [cut,await c.get('pack-a','cut',0),(await __h.names(['HiBako','cache','pack','${packDir}'])).length];})()`),
    [false, null, 2],
    'A cancelled write leaves nothing behind',
  );

  // 4. 设置 › 数据：从浏览器存储换到所选文件夹（在其下建 HiBako/），旧位置的缓存删掉并提示。
  await js(`__h.picker(['user','pick'])`);
  await js('mvCtx.actions.storage()');
  await wait(() => js(`document.getElementById('storage').open`), 'storage panel open');
  await wait(
    () =>
      js(
        `document.getElementById('storage').querySelector('[data-id="dataDir"] .dd-where').textContent==='浏览器存储（默认）'`,
      ),
    'the OPFS label',
  );
  assert.equal(await js(`document.getElementById('storage').querySelector('.dd-choose').textContent`), '更换…');
  assert.equal(
    await js(`document.getElementById('storage').querySelector('.dd-reset').hidden`),
    true,
    'Nothing to reset on browser storage',
  );
  await js(`document.getElementById('storage').querySelector('.dd-choose').scrollIntoView({block:'center'})`);
  await tap('#storage .dd-choose');
  await wait(
    () => js(`document.getElementById('storage').querySelector('[data-id="dataDir"] .dd-where').textContent==='pick'`),
    'the new folder in the row',
  );
  await wait(() => js(`notice.textContent.includes('已更换存储位置')`), 'the moved notice');
  assert.deepEqual(
    await js(
      `(async()=>[await mvCtx.host.data.state(),await __h.has(['user','pick','HiBako','hibako.json']),await __h.has(['HiBako','cache']),await __h.has(['HiBako','hibako.json']),await (await mvCtx.dataDir.cache()).usage()])()`,
    ),
    ['granted', true, false, true, 0],
    'The layout is made under the chosen folder; the old cache is gone, the rest of the old folder stays',
  );
  // 再次选择：选到 HiBako 文件夹本身、或选到含 HiBako/ 的上级，都直接用已有的，不再套一层。
  const created = await js(`__h.text(['user','pick','HiBako','hibako.json']).then(s=>JSON.parse(s).created)`);
  await js(`__h.picker(['user','pick','HiBako'])`);
  assert.equal(await js('mvCtx.host.data.choose()'), true);
  assert.equal(await js('mvCtx.host.data.label()'), 'HiBako');
  assert.equal(await js(`__h.has(['user','pick','HiBako','HiBako'])`), false);
  await js(`__h.picker(['user','pick'])`);
  assert.equal(await js('mvCtx.host.data.choose()'), true);
  assert.equal(await js(`__h.text(['user','pick','HiBako','hibako.json']).then(s=>JSON.parse(s).created)`), created);
  assert.equal(await js(`__h.has(['user','pick','HiBako','HiBako'])`), false);
  // 布局来自更新的版本：不采用。
  await js(
    `__h.write(['user','newer','hibako.json'],JSON.stringify({app:'HiBako',layout:2,created:1})).then(()=>__h.picker(['user','newer']))`,
  );
  assert.deepEqual(
    await js(
      `mvCtx.host.data.choose().then(()=>'adopted',e=>e.name).then(async r=>[r,mvCtx.host.data.label(),await __h.names(['user','newer'])])`,
    ),
    ['DataDirNewerError', 'pick', ['hibako.json']],
  );
  assert.deepEqual(
    await js(`mvCtx.host.data.dir(['cache','pack']).then(d=>[d.kind,d.name])`),
    ['directory', 'pack'],
    'dir() creates the sub folder on demand',
  );

  // 5. 淘汰：上限 1000 字节（90% 900、70% 700），以切片为单位按最近访问，每片 300 字节。
  const put = (c, fp, off = 0) =>
    `await ${c}.put('${fp}','e',${off},__h.blob(300));await new Promise(r=>setTimeout(r,15));`;
  assert.deepEqual(
    await js(`(async()=>{const {createPackCache}=await import('./src/platform/web/packcache.ts');const c=createPackCache(mvCtx.host.data,()=>1000);window.__s=c;
      const out=[];${put('c', 'A')}${put('c', 'B')}${put('c', 'C')}out.push((await c.packs()).sort());
      ${put('c', 'D')}out.push((await c.packs()).sort());
      window.__relC=c.guard('C','e',()=>[0,1]);${put('c', 'E')}${put('c', 'F')}out.push((await c.packs()).sort());
      return out;})()`),
    [
      ['A', 'B', 'C'],
      ['C', 'D'],
      ['C', 'F'],
    ],
    'Least recently used slices go first; a guarded slice stays',
  );
  // 别的窗口打开着的包（共享锁）同样跳过；都在守护中、打开中，腾不出地方就不写。
  await js(`navigator.locks.request('mv-pack:F',{mode:'shared'},()=>new Promise(r=>window.__relF=r));0`);
  await wait(
    () => js(`navigator.locks.query().then(q=>q.held.some(l=>l.name==='mv-pack:F'))`),
    'the other window lock',
  );
  assert.deepEqual(
    await js(`(async()=>{const c=__s;${put('c', 'G')}${put('c', 'H')}const a=(await c.packs()).sort();
      const relH=c.guard('H','e',()=>[0,1]);const i=await c.put('I','e',0,__h.blob(300));
      __relC();__relF();relH();await new Promise(r=>setTimeout(r,15));${put('c', 'J')}return [a,i,(await c.packs()).sort(),await c.usage()];})()`),
    [['C', 'F', 'H'], false, ['H', 'J'], 600],
  );
  // 单个条目比总上限还大（边解压边播放的大视频）：它自己的旧切片按最近访问淘汰，当前位置附近守护的留下，总占用不超过上限。
  assert.deepEqual(
    await js(`(async()=>{const c=__s;
      await c.clear();const over=await c.put('X','e',0,__h.blob(1001));let at=0;const un=c.guard('Big','e',()=>[at-300,at+600]),max=[];
      for(let i=0;i<8;i++){at=i*300;${put('c', 'Big', 'at')}max.push(await c.usage());}
      const left=[];for(let i=0;i<8;i++)left.push(!!(await c.get('Big','e',i*300)));un();
      return [over,Math.max(...max)<=1000,left];})()`),
    [false, true, [false, false, false, false, false, false, true, true]],
    'A slice over the limit is not written; one entry larger than the limit evicts its own oldest slices and keeps the ones near the current position',
  );
  // 清空：打开中的包留下。
  assert.deepEqual(
    await js(
      `(async()=>{const c=__s;await c.put('H','e',0,__h.blob(300));const rel=c.hold('H');await c.clear();const out=[await c.packs(),await c.usage(),await c.get('H','e',0).then(f=>f.size),await c.get('J','e',0)];rel();return out;})()`,
    ),
    [['H'], 300, 300, null],
    'Clear keeps the packs that are open',
  );
  // 索引丢了（或是旧版）：按目录重建；旧版的整条缓存文件删掉。
  assert.deepEqual(
    await js(`(async()=>{const root=await __h.dir(['user','pick','HiBako','cache','pack']);await root.removeEntry('index.json');
      const dirs=[];for await(const [n,h] of root.entries())if(h.kind==='directory')dirs.push(n);
      for(const d of dirs){const w=await (await (await root.getDirectoryHandle(d)).getFileHandle('0123456789abcdef',{create:true})).createWritable();await w.write('old');await w.close();}
      await __h.write(['user','pick','HiBako','cache','pack','index.json'],JSON.stringify({v:1,packs:{}}));
      const {createPackCache}=await import('./src/platform/web/packcache.ts');const c=createPackCache(mvCtx.host.data,()=>1000);
      const out=[await c.packs(),await c.usage(),(await c.get('H','e',0))?.size];
      let old=0;for(const d of dirs)for await(const n of (await root.getDirectoryHandle(d)).keys())if(n==='0123456789abcdef')old++;
      out.push(old);return out;})()`),
    [['H'], 300, 300, 0],
    'A lost or old index is rebuilt from the folders; old whole-entry files are removed',
  );

  // 6. 设置 › 数据：上限选项、清空与用量。
  await js(answerConfirm(true));
  await js('mvCtx.actions.storage()');
  await wait(() => js(`document.getElementById('storage').open`), 'storage panel open');
  assert.deepEqual(
    await js(
      `(()=>{const s=document.getElementById('storage').querySelector('[data-id="packCacheMax"] select');return [[...s.options].map(o=>o.textContent),s.value];})()`,
    ),
    [['1 GB', '2 GB', '5 GB', '10 GB', '20 GB', '50 GB'], '10'],
  );
  await js(
    `(()=>{const s=document.getElementById('storage').querySelector('[data-id="packCacheMax"] select');s.value='1';s.dispatchEvent(new Event('change'));})()`,
  );
  await wait(() => js(`mvCtx.get('packCacheMax')===1`), 'the limit is saved');
  await wait(
    () =>
      js(
        `document.getElementById('storage').querySelector('[data-id="packCacheClear"] .dd-usage').textContent==='当前占用 0 MB'`,
      ),
    'the usage',
  );
  await js(`document.getElementById('storage').querySelector('.dd-clear').scrollIntoView({block:'center'})`);
  await tap('#storage .dd-clear');
  await wait(() => js(`asked.length===1&&notice.textContent==='已清空解压缓存'`), 'cleared');
  assert.equal(await js('mvCtx.dataDir.cache().then(c=>c.packs())').then((x) => x.length), 0);

  // 7. 下次启动时文件夹要恢复授权：横幅，点一下恢复。
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__perm='prompt';FileSystemHandle.prototype.queryPermission=async function(){return window.__perm};FileSystemHandle.prototype.requestPermission=async function(){window.__perm='granted';return 'granted'};`,
  });
  await go(origin, '!!window.mvCtx');
  await wait(() => js('!!document.getElementById("dataDir")?.checkVisibility()'), 'the restore banner');
  assert.deepEqual(await js('Promise.all([mvCtx.host.data.state(),mvCtx.dataDir.cache()])'), ['prompt', null]);
  await tap('#dataDir button.primary');
  await wait(() => js('!document.getElementById("dataDir").checkVisibility()'), 'the banner hides');
  assert.equal(await js('mvCtx.host.data.state()'), 'granted');
  assert.equal(await js('mvCtx.dataDir.cache().then(c=>!!c)'), true);

  // 8. 设置 › 数据里位置名后的垃圾桶：改回浏览器存储，所选文件夹里的缓存删掉，备份等留在原处。
  await js(HELPERS);
  await js(`__h.write(['user','pick','HiBako','backups','keep.txt'],'x')`);
  await js(answerConfirm(true));
  const openStorage = async () => {
    await js('mvCtx.actions.storage()');
    await wait(() => js(`document.getElementById('storage').open`), 'storage panel open');
  };
  await openStorage();
  await wait(() => js(`!document.getElementById('storage').querySelector('.dd-reset').hidden`), 'the reset button');
  await js(`document.getElementById('storage').querySelector('.dd-reset').scrollIntoView({block:'center'})`);
  await tap('#storage .dd-reset');
  await wait(
    () =>
      js(
        `document.getElementById('storage').querySelector('[data-id="dataDir"] .dd-where').textContent==='浏览器存储（默认）'`,
      ),
    'back to browser storage',
  );
  assert.deepEqual(
    await js(
      `(async()=>[await mvCtx.host.data.state(),!!(await mvCtx.dataDir.cache()),document.getElementById('storage').querySelector('.dd-reset').hidden,await __h.has(['user','pick','HiBako','cache']),await __h.has(['user','pick','HiBako','backups','keep.txt'])])()`,
    ),
    ['opfs', true, true, false, true],
    'Reset goes back to browser storage, drops the folder cache and keeps backups',
  );

  // 9. 浏览器不能选文件夹（手机等）：不显示「选择 / 更换」，说明里不提换位置。
  await js(
    `document.getElementById('storage').close();delete window.showDirectoryPicker;window.showDirectoryPicker=undefined`,
  );
  await openStorage();
  assert.deepEqual(
    await js(
      `[mvCtx.host.data.canChoose(),document.getElementById('storage').querySelector('.dd-choose').hidden,document.getElementById('storage').querySelector('[data-id="dataDir"] .set-text').textContent.includes('在浏览器存储里')]`,
    ),
    [false, true, true],
    'No choose button where folders cannot be picked',
  );

  t.pass(
    'data folder: DB upgrade, browser storage by default, layout, re-choose, newer layout, moving drops the old cache, slice put/get, slice eviction with guards and other windows, one entry over the limit, clear, index rebuild, storage panel rows, restore banner',
  );
} finally {
  await t.close();
}
