// 压缩包导入（一次多个、缺卷、大视频）：拖入 / 选入 2 个与 5 个包（含按字节切的分卷与 ZIP 跨卷包）每本书都能翻页显示、重新载入后仍能打开；
// 「添加到散图图集」里选入的包照普通导入各自成书；拖到「添加为单个作品」的多个包合成一本、各包的页都能显示（其中一个与已有的书 A 的包内容相同、
// 文件名不同而 A.zip 仍在：是另一份拷贝，不并到 A 上）；改了名的包（原文件已不在）再拖入认回原书，不新建；
// 缺卷的各种缺法（.zip.001… 缺中间 / 缺最后一卷、.z01… + .zip 缺 .zip / 缺中间 / 缺最后的 .zNN、只拖入部分卷）在导入结果里写出包名与缺的卷（看不出的写「可能缺卷或已损坏」），
// 一本也没添加时同样提示；压缩存储的大视频（大于 PACK_LIMITS.bigMedia，测试改小）提醒先解压再添加，仅存储（direct）的不论多大都不提醒；
// 用了不支持的压缩方法的音视频写「无法播放，请先解压再添加」。
// 样本由 tests/packfix.mjs 现场生成，句柄是 OPFS 里的文件（同 tests/pack.browser.mjs 的注入方式）。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';
import { makeZip, split } from './packfix.mjs';

const svg = (h, color, pad = 0) =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="' +
  h +
  '"><rect width="100%" height="100%" fill="' +
  color +
  '"/>' +
  (pad ? '<!--' + 'x'.repeat(pad) + '-->' : '') +
  '</svg>';
const pages = (n, color, method = 'store', pad = 0) =>
  Array.from({ length: n }, (_, i) => ({
    name: String(i + 1).padStart(2, '0') + '.svg',
    data: svg(400 + i, color, pad),
    method,
  }));
const b64 = (buf) => Buffer.from(buf).toString('base64');
const num = (i, w) => String(i).padStart(w, '0');
const HELPERS = `(()=>{
  window.dirOf=async(path,create=false)=>{let d=await navigator.storage.getDirectory();for(const part of path.split('/').filter(Boolean))d=await d.getDirectoryHandle(part,{create});return d;};
  window.put=async(path,data)=>{const parts=path.split('/'),name=parts.pop(),d=await dirOf(parts.join('/'),true);
    const bin=atob(data),u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);
    const w=await (await d.getFileHandle(name,{create:true})).createWritable();await w.write(u8);await w.close();};
  window.fileAt=async path=>{const parts=path.split('/'),name=parts.pop();return (await dirOf(parts.join('/'))).getFileHandle(name);};
  window.records=()=>import('./src/core/store.ts').then(({storage})=>storage().books.getAll());
  window.book=t=>[...mvCtx.books.values()].find(b=>b.title===t);
  window.notes=[];new MutationObserver(()=>notes.push(notice.textContent)).observe(notice,{childList:true,characterData:true,subtree:true});
  window.queue=[];DataTransferItem.prototype.getAsFileSystemHandle=function(){return Promise.resolve(window.queue.shift()??null);};
  // 拖入：zone 为 null 时放在默认区域，否则放在那块区域的中心。
  window.dropFiles=async(paths,zone=null)=>{window.queue=await Promise.all(paths.map(fileAt));
    const ev=type=>{const dt=new DataTransfer();for(const p of paths)dt.items.add(new File(['x'],p.split('/').pop(),{type:'application/zip'}));
      const z=zone&&document.querySelector('#dropOverlay .zone[data-zone="'+zone+'"]'),r=z?z.getBoundingClientRect():null;
      window.dispatchEvent(new DragEvent(type,{dataTransfer:dt,clientX:r?r.left+r.width/2:5,clientY:r?r.top+r.height/2:5,bubbles:true,cancelable:true}));};
    ev('dragenter');ev('dragover');ev('drop');};
  // 选入：「添加到散图图集」打开文件选择框（换成返回这些句柄），进入添加对话框。
  window.pickFiles=async paths=>{const hs=await Promise.all(paths.map(fileAt));window.showOpenFilePicker=async()=>hs;
    mvCtx.actions.files();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});return 1;};
  return 1;})()`;

await browserTest({ name: 'packimport', media: true }, async ({ js, wait, cdp }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  await wait(() => js('!!window.mvCtx'), 'the ctx hook');
  await js(HELPERS);
  const put = (path, buf) => js(`put(${JSON.stringify(path)},${JSON.stringify(b64(buf))})`);
  const count = async () => (await js('records()')).length;
  // 打开这本书，等指定的页显示出来（页节点不在时在书首与书尾之间来回滚，直到它挂上）。
  const shows = (title, name, h) =>
    wait(
      async () => {
        await js(`(()=>{const b=book('${title}');if(mvCtx.current!==b)mvCtx.select(b);return 1;})()`);
        const sel = `#reader [data-name="${name}"]`;
        await js(
          `bookTitle.textContent===${JSON.stringify(title)}&&(n=>n?n.scrollIntoView({block:'center'}):(mvCtx.main.scrollTop=mvCtx.main.scrollTop>0?0:mvCtx.main.scrollHeight))(document.querySelector('${sel}'));1`,
        );
        return js(
          `bookTitle.textContent===${JSON.stringify(title)}&&(i=>!!i&&i.complete&&i.naturalHeight===${h})(document.querySelector('${sel} img'))`,
        );
      },
      title + ': ' + name + ' shows',
      15000,
    );
  const told = (what, ...parts) =>
    wait(
      () => js(`notes.some(n=>${JSON.stringify(parts)}.every(p=>n.includes(p)))`),
      what + ' is told: ' + parts.join(' / '),
    );

  // ---- 1. 拖入 2 个包 ----
  await put('in/A.zip', makeZip(pages(2, 'red')));
  await put('in/B.zip', makeZip(pages(2, 'blue', 'deflate')));
  await js(`dropFiles(['in/A.zip','in/B.zip'])`);
  await wait(async () => (await count()) === 2, 'two books');
  await shows('A', '01.svg', 400);
  await shows('B', '02.svg', 401);

  // ---- 2. 拖入 5 个包（含按字节切的分卷与跨卷包），每本每页约 100KB ----
  await put('in/C.zip', makeZip(pages(6, 'green', 'store', 100000)));
  await put('in/D.cbz', makeZip(pages(6, 'navy', 'deflate', 100000)));
  const e = split(makeZip(pages(6, 'olive', 'store', 100000)), 250000),
    eNames = e.map((_, i) => 'in/E.zip.' + num(i + 1, 3));
  for (let i = 0; i < e.length; i++) await put(eNames[i], e[i]);
  const f = makeZip(pages(6, 'teal', 'store', 100000), { span: 250000 }),
    fNames = [...f.slice(0, -1).map((_, i) => 'in/F.z' + num(i + 1, 2)), 'in/F.zip'];
  for (let i = 0; i < f.length; i++) await put(fNames[i], f[i]);
  await put('in/G.zip', makeZip(pages(6, 'pink', 'deflate', 100000)));
  await js('notes.length=0');
  await js(`dropFiles(${JSON.stringify(['in/C.zip', 'in/D.cbz', ...eNames, ...fNames, 'in/G.zip'])})`);
  await wait(async () => (await count()) === 7, 'five more books', 20000);
  for (const t of ['C', 'D', 'E', 'F', 'G']) await shows(t, '06.svg', 405);
  for (const t of ['G', 'F', 'E', 'D', 'C', 'B', 'A']) await shows(t, '01.svg', 400);
  assert.ok(!(await js('notes.some(n=>n.includes("压缩包"))')), 'Nothing to tell');

  // ---- 3. 「添加到散图图集」里选入 2 个包：照普通导入各自成书 ----
  await put('in/H.zip', makeZip(pages(2, 'gold')));
  const iZip = makeZip(pages(2, 'gray', 'deflate'));
  await put('in/I.zip', iZip);
  await js(`pickFiles(['in/H.zip','in/I.zip'])`);
  assert.equal(await js('addLoose.hidden'), false, 'The loose dialog');
  await js('addLoose.click();1');
  await wait(async () => (await count()) === 9, 'two books from the picked archives');
  await shows('H', '02.svg', 401);
  await shows('I', '02.svg', 401);

  // ---- 4. 拖到「添加为单个作品」：两个包合成一本，各包的页都能显示 ----
  await put('in/P.zip', makeZip(pages(2, 'red')));
  await put('in/Q.zip', makeZip(pages(3, 'blue', 'deflate')));
  await js(`dropFiles(['in/P.zip','in/Q.zip'],'merge')`);
  await wait(async () => (await count()) === 10, 'one merged book');
  assert.deepEqual(await js("book('P').sources.map(s=>s.file.map(f=>f.name))"), [['P.zip'], ['Q.zip']]);
  await shows('P', 'P/01.svg', 400);
  await shows('P', 'Q/03.svg', 402);
  assert.deepEqual(
    await js("book('A').sources.map(s=>s.file.map(f=>f.name))"),
    [['A.zip']],
    'A copy of A.zip under another name is not A',
  );

  // ---- 4b. 改了名的包（原文件已不在）再拖入：认回原书（换成新文件名），不新建 ----
  const idI = await js("book('I').id");
  await put('in/I2.zip', iZip);
  await js("dirOf('in').then(d=>d.removeEntry('I.zip')).then(()=>1)");
  await js(`dropFiles(['in/I2.zip'])`);
  await wait(() => js(`book('I2')?.id===${JSON.stringify(idI)}`), 'the renamed archive rejoins its book');
  assert.equal(await count(), 10, 'No new book');
  assert.deepEqual(await js("book('I2').sources.map(s=>s.file.map(f=>f.name))"), [['I2.zip']]);
  await shows('I2', '02.svg', 401);

  // ---- 5. 缺卷：各种缺法都在导入结果里写出包名与缺的卷；一本也没添加时也提示 ----
  const s = split(makeZip(pages(6, 'red', 'store', 30000)), 60000); // 4 卷
  assert.equal(s.length, 4);
  const z = makeZip(pages(6, 'blue', 'store', 30000), { span: 60000 }); // .z01–.z03 + .zip
  assert.equal(z.length, 4);
  for (let i = 0; i < 4; i++) {
    for (const k of ['S1', 'S2', 'S3']) await put('miss/' + k + '.zip.' + num(i + 1, 3), s[i]);
    for (const k of ['Z1', 'Z2', 'Z3', 'Z4']) await put('miss/' + k + (i < 3 ? '.z' + num(i + 1, 2) : '.zip'), z[i]);
  }
  const drop = async (names) => {
    await js('notes.length=0');
    await js(`dropFiles(${JSON.stringify(names.map((n) => 'miss/' + n))})`);
  };
  await drop(['S1.zip.001', 'S1.zip.003', 'S1.zip.004']); // 缺中间
  await told(
    'a missing middle volume',
    '有 1 个压缩包未能导入',
    'S1.zip（缺少分卷：S1.zip.002）',
    '没有找到支持的文件',
  );
  await drop(['S2.zip.001', 'S2.zip.002', 'S2.zip.003']); // 缺最后一卷：按名字看不出
  await told('a missing last volume', 'S2.zip（可能缺卷或已损坏）');
  await drop(['Z1.z01', 'Z1.z02', 'Z1.z03']); // 缺 .zip
  await told('a missing .zip', 'Z1.zip（缺少分卷：Z1.zip）');
  await drop(['Z2.z01', 'Z2.z03', 'Z2.zip']); // 缺中间
  await told('a missing middle .zNN', 'Z2.zip（缺少分卷：Z2.z02）');
  await drop(['Z3.z01', 'Z3.z02', 'Z3.zip']); // 缺最后的 .zNN：按文件尾记录的卷数
  await told('a missing last .zNN', 'Z3.zip（缺少分卷：Z3.z03）');
  await drop(['Z4.zip', 'S3.zip.002', 'S3.zip.003']); // 只拖入部分卷，两个包都导入不了
  await told(
    'partial drops',
    '有 2 个压缩包未能导入',
    'Z4.zip（缺少分卷：Z4.z01、Z4.z02、Z4.z03）',
    'S3.zip（缺少分卷：S3.zip.001）',
    '没有找到支持的文件',
  );
  // 与能导入的包一起拖入：能导入的照常添加，缺卷的照样提示
  await put('miss/OK.zip', makeZip(pages(2, 'green')));
  await drop(['OK.zip', 'S1.zip.001', 'S1.zip.004']);
  await told('a missing volume next to a good archive', 'S1.zip（缺少分卷：S1.zip.002、S1.zip.003）');
  await wait(async () => (await count()) === 11, 'the good archive is added');
  await shows('OK', '02.svg', 401);

  // ---- 6. 大视频：压缩存储且大于 bigMedia 的提醒先解压再添加；仅存储的不提醒；不支持的压缩方法写无法播放 ----
  const clip = Buffer.from(
    await js(
      `mvMedia.webm({seconds:1}).then(b=>b.arrayBuffer()).then(a=>{const u=new Uint8Array(a);let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode(...u.subarray(i,i+8192));return btoa(s);})`,
    ),
    'base64',
  );
  await js(
    `import('./src/pack/provider.ts').then(m=>{window.__big=m.PACK_LIMITS.bigMedia;m.PACK_LIMITS.bigMedia=${clip.length - 1};return 1;})`,
  ); // 视频算「大」
  await put(
    'big/V.zip',
    makeZip([
      { name: 'a.webm', data: clip, method: 'deflate' },
      { name: 'b.webm', data: clip, method: 'deflate' },
      { name: 'c.svg', data: svg(400, 'red') },
    ]),
  );
  await put(
    'big/W.zip',
    makeZip([
      { name: 'a.webm', data: clip },
      { name: 'b.svg', data: svg(400, 'red') },
    ]),
  );
  await put('big/X.zip', makeZip([{ name: 'a.webm', data: clip, method: 'deflate' }]));
  await put(
    'big/Y.zip',
    makeZip([
      { name: 'a.mp3', data: 'x', method: 'bzip2' },
      { name: 'b.svg', data: svg(400, 'red') },
    ]),
  );
  await js('notes.length=0');
  await js(`dropFiles(['big/V.zip','big/W.zip','big/X.zip','big/Y.zip'])`);
  await told(
    'the big compressed videos and the unsupported method',
    'V.zip、X.zip 里有 3 个大视频是压缩存储的',
    '建议先解压再添加',
    'Y.zip 里有 1 个音视频用了不支持的压缩方式，无法播放，请先解压再添加',
  );
  await wait(async () => (await count()) === 15, 'the video archives are still added');
  assert.ok(!(await js('notes.some(n=>n.includes("W.zip"))')), 'A stored video is never told');
  await js(`import('./src/pack/provider.ts').then(m=>{m.PACK_LIMITS.bigMedia=window.__big;return 1;})`);

  // ---- 7. 重新载入后仍能打开 ----
  await cdp('Page.reload');
  await wait(() => js('document.readyState==="complete"&&!!window.mvCtx?.started'), 'reloaded');
  await js(HELPERS);
  for (const t of ['A', 'B', 'C', 'E', 'F', 'G', 'H', 'OK']) await shows(t, '02.svg', 401);
  await shows('P', 'Q/02.svg', 401);
  return 'two and five archives (split and spanned among them) dropped or picked at once all show their pages, also after reloading; archives picked for Loose images become books; archives dropped as one book show the pages of each; every way of missing volumes names the archive and the volumes (or "may be missing or damaged"), also when nothing is added; big compressed videos are told, stored ones are not; a renamed archive rejoins its book, a copy under another name with the original still there does not';
});
