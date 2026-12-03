// 加载要看得见（{HiBako_H}/pwa/docs/guide/ui/interaction.md「加载要看得见」）：正文图片页读取中的加载动画、打开书慢时的全屏加载弹窗（reader/bookload.ts）。
// 读盘用挂起 FileSystemFileHandle.getFile 来放慢（放开后照常读，或改为读不出）；夹具是 OPFS 里现场生成的 SVG 与 ZIP（tests/packfix.mjs），不碰真实数据。覆盖：
// 1. 打开慢：约 0.3 秒内不弹，之后弹窗盖住阅读区（书名、当前步骤、取消）；正文的图片页是 .is-load 并叠加载动画（绝对定位、延迟 0.3 秒，不改页的尺寸），缩略图栏不加。
// 2. Esc 取消：回到之前的书，晚到的结果丢弃；回到的书又慢时同样弹出，读到后收起。
// 3. 第一屏显示出来即收起，页上的加载动画撤掉；快的打开不弹。
// 4. 书架对话框开着时打开书：弹窗在最上层（放进对话框里，按钮点得到），点「取消」回到之前的书。
// 5. 没有之前的书时取消：回到空状态并打开书架。
// 6. 读不出：弹窗收起，页上照旧是失败的说明。
// 7. 压缩包里的书：步骤写「正在打开压缩包」。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';
import { makeZip } from './packfix.mjs';

const svg = (i) =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="840"><rect width="100%" height="100%" fill="hsl(' +
  i * 47 +
  ',60%,45%)"/><text x="50%" y="55%" font-size="200" text-anchor="middle" fill="white">' +
  i +
  '</text></svg>';
const pics = (n) => Array.from({ length: n }, (_, i) => [String(i).padStart(2, '0') + '.svg', svg(i)]);

const HELP = `(()=>{
  window.book=t=>[...mvCtx.books.values()].find(b=>mvCtx.title(b)===t);
  window.addBook=async(name,files)=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(name,{create:true});
    for(const [n,body] of files)await mvMedia.write(dir,n,new Blob([body],{type:'image/svg+xml'}));
    window.showDirectoryPicker=async()=>dir;const empty=document.querySelector('#empty');
    (empty.hidden?document.querySelectorAll('[data-act="folder"]')[1]:empty.querySelector('[data-act="folder"]')).click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();};
  // 读盘挂起：hold() 之后的 getFile 等到 release()；fail 为真时放开后读不出。
  const gf=FileSystemFileHandle.prototype.getFile;window.gate=null;window.fail=false;
  FileSystemFileHandle.prototype.getFile=async function(){while(window.gate)await window.gate.p;if(window.fail)throw new DOMException('held','NotReadableError');return gf.call(this)};
  window.hold=()=>{let r;const p=new Promise(x=>r=x);window.gate={p,r};return 1};
  window.release=()=>{const g=window.gate;window.gate=null;g&&g.r();return 1};
  window.opens=0;document.addEventListener('toggle',e=>{if(e.target.classList?.contains('load-book')&&e.newState==='open')window.opens++},true);
  window.overlay=()=>!!document.querySelector('.load-book:popover-open');
  window.shown=()=>{const i=document.querySelector('#reader .page img');return !!i&&!document.querySelector('#reader .page.is-load')};
  window.zipQueue=[];DataTransferItem.prototype.getAsFileSystemHandle=function(){return Promise.resolve(window.zipQueue.shift()??null);};
  window.dropZip=async(name,data)=>{const root=await navigator.storage.getDirectory(),bin=atob(data),u8=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);const h=await root.getFileHandle(name,{create:true}),w=await h.createWritable();await w.write(u8);await w.close();
    window.zipQueue=[h];const ev=type=>{const dt=new DataTransfer();dt.items.add(new File(['x'],name,{type:'application/zip'}));
      window.dispatchEvent(new DragEvent(type,{dataTransfer:dt,clientX:5,clientY:5,bubbles:true,cancelable:true}));};ev('dragenter');ev('drop');};
  return 1;})()`;

await browserTest({ name: 'loading', media: true, size: '1000,800' }, async ({ js, wait, delay, key, tap, shot }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
  await js(HELP);
  const current = () => js('mvCtx.current?mvCtx.title(mvCtx.current):null');
  const open = (title) => js(`mvCtx.select(book(${JSON.stringify(title)}));1`);
  for (const name of ['Alpha', 'Beta']) {
    await js(`addBook('${name}',${JSON.stringify(pics(6))})`);
    await wait(async () => (await current()) === name && (await js('shown()')), name + ' is added and shown');
  }
  await open('Alpha');
  await wait(() => js('shown()'), 'Alpha shows');

  // ---- 1. 打开慢：约 0.3 秒后才弹出；弹窗与页上的加载动画 ----
  await js('hold()');
  await open('Beta');
  await delay(150);
  assert.equal(await js('overlay()'), false, 'No overlay within the first ~0.3 s');
  await wait(() => js('overlay()'), 'the loading overlay', 3000);
  const box = await js(`(()=>{const b=document.querySelector('.load-book'),r=reader.getBoundingClientRect(),
      hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return {title:b.querySelector('.lb-title').textContent,step:b.querySelector('.mv-spin-text').textContent,
        cancel:b.querySelector('.lb-cancel').textContent,covers:b.contains(hit),focus:b.contains(document.activeElement)}})()`);
  assert.deepEqual(
    box,
    { title: 'Beta', step: '正在读取页面', cancel: '取消', covers: true, focus: false },
    'The overlay covers the reading area with the title, the step and Cancel, without taking focus',
  );
  const page = await js(`(()=>{const n=document.querySelector('#reader .page.is-load'),s=n?.querySelector('.mv-spin');
      return {spin:!!s,pos:s&&getComputedStyle(s).position,delay:s&&s.style.getPropertyValue('--spin-delay'),text:s?.textContent,
        h:n&&n.style.height,strip:document.querySelectorAll('#preview .mv-spin').length}})()`);
  assert.deepEqual(
    page,
    { spin: true, pos: 'absolute', delay: '300ms', text: '正在加载', h: page.h, strip: 0 },
    'A loading page carries the spinner (absolute, 0.3 s delay); the thumbnail strip has none',
  );
  const sizeWhileLoading = page.h;
  await shot('loading-overlay');

  // ---- 2. Esc 取消：回到 Alpha；Alpha 也慢时同样弹出（取消就回到空状态）；放开后晚到的 Beta 被丢弃 ----
  await key('Escape');
  await wait(async () => (await current()) === 'Alpha', 'Esc goes back to Alpha');
  await wait(() => js('overlay()'), 'Alpha is slow too: the overlay again', 3000);
  await js('release()');
  await wait(() => js('!overlay()&&shown()'), 'Alpha shows and the overlay goes away');
  await delay(300);
  assert.equal(await current(), 'Alpha', 'Late results of Beta do not switch the book back');
  assert.equal(await js("mvCtx.view.book===book('Alpha')"), true);

  // ---- 3. 第一屏显示出来即收起；页上的加载动画撤掉；快的打开不弹 ----
  await js('hold()');
  await open('Beta');
  await wait(() => js('overlay()'), 'the overlay for Beta', 3000);
  await js('release()');
  await wait(() => js('!overlay()&&shown()'), 'Beta shows and the overlay goes away');
  assert.equal(await js("document.querySelectorAll('#reader .mv-spin').length"), 0, 'No spinner left on loaded pages');
  const shownH = await js(
    `(()=>{const n=document.querySelector('#reader .page[data-name="00.svg"]');return n&&n.style.height})()`,
  );
  assert.equal(shownH, sizeWhileLoading, 'The spinner does not change the page size');
  await js('window.opens=0');
  await open('Alpha');
  await wait(() => js('shown()'), 'Alpha shows');
  await delay(500);
  assert.equal(await js('window.opens'), 0, 'A fast open shows no overlay');

  // ---- 4. 书架开着时打开书：弹窗在最上层、按钮点得到；点「取消」回到 Alpha ----
  await js('mvCtx.actions.shelf();1');
  await wait(() => js('shelf.open'), 'the shelf');
  await js('hold()');
  await open('Beta');
  await wait(() => js('overlay()'), 'the overlay above the shelf', 3000);
  assert.deepEqual(
    await js(`(()=>{const b=document.querySelector('.load-book'),r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return [b.parentElement===shelf,b.contains(hit)]})()`),
    [true, true],
    'With the shelf open the overlay sits inside it, on top',
  );
  await tap('.load-book .lb-cancel');
  await wait(async () => (await current()) === 'Alpha', 'Cancel goes back to Alpha');
  await js('release()');
  await wait(() => js('!overlay()&&shown()'), 'Alpha shows');
  await js('shelf.close();1');

  // ---- 5. 没有之前的书时取消：空状态并打开书架 ----
  await js('mvCtx.select(null);1');
  await js('hold()');
  await open('Beta');
  await wait(() => js('overlay()'), 'the overlay with no previous book', 3000);
  await key('Escape');
  await wait(
    async () => (await current()) === null && (await js('shelf.open')),
    'back to the empty state with the shelf',
  );
  assert.equal(await js('overlay()'), false);
  await js('release();shelf.close();1');

  // ---- 6. 读不出：弹窗收起，页上照旧是失败的说明 ----
  await open('Alpha');
  await wait(() => js('shown()'), 'Alpha shows');
  await js('hold()');
  await open('Beta');
  await wait(() => js('overlay()'), 'the overlay before failing', 3000);
  await js('window.fail=true;release()');
  await wait(() => js("!overlay()&&!!document.querySelector('#reader .page.failed')"), 'failure ends the overlay');
  assert.equal(await js("document.querySelectorAll('#reader .page.is-load .mv-spin').length"), 0);
  await js('window.fail=false;1');

  // ---- 7. 压缩包：步骤写「正在打开压缩包」 ----
  const zip = makeZip(pics(4).map(([name, data]) => ({ name: 'Gamma/' + name, data, method: 'deflate' })));
  await js(`dropZip('Gamma.zip',${JSON.stringify(Buffer.from(zip).toString('base64'))})`);
  await wait(() => js("!!book('Gamma')"), 'the archive book', 15000);
  await open('Alpha');
  await wait(() => js('shown()'), 'Alpha shows');
  await delay(2200); // 打开着的包隔 2 秒才重新核对包文件（取一次 File），之后的读取才会被挂起
  await js('hold()');
  await open('Gamma');
  await wait(() => js('overlay()'), 'the overlay for the archive', 3000);
  assert.equal(await js("document.querySelector('.load-book .mv-spin-text').textContent"), '正在打开压缩包');
  await js('release()');
  await wait(() => js('!overlay()&&shown()'), 'the archive book shows');
  return 'page spinners while loading; the open overlay (delay, title, step, Esc / Cancel back to the previous book or the shelf, on top of the shelf, ends on success or failure, archive step)';
});
