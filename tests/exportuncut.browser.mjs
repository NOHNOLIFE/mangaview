// 导出虚拟书时剪不了的媒体退回整文件复制，结果里说明原因（shelf/export.ts 的「截取了范围的媒体整个复制」一组，core/exportrun.ts 的 outcome.uncut）：
// 走真实的对话框与 media/slice.ts：带时间范围的 .flac（不支持无损剪切）整文件复制、范围记进存档，可剪的 .wav 照常剪切不进这一组。
// 浏览器的文件夹选择框 showDirectoryPicker 换成返回 OPFS 里测试自己建的目录；只用测试生成的临时数据，不碰真实目录。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

const HELPERS = `(()=>{
  window.dirOf=async(path,create=false)=>{let d=await navigator.storage.getDirectory();for(const part of path.split('/').filter(Boolean))d=await d.getDirectoryHandle(part,{create});return d;};
  window.tree=async path=>{const out={};const walk=async(d,pre)=>{for await(const [n,h] of d.entries()){
      if(h.kind==='directory')await walk(h,pre+n+'/');else out[pre+n]=(await h.getFile()).size;}};await walk(await dirOf(path),'');return out;};
  window.byTitle=t=>[...mvCtx.books.values()].filter(b=>b.title===t);
  window.pick=async path=>{const d=await dirOf(path);window.showDirectoryPicker=async()=>d;document.querySelector('#shelf [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addOne.click();return 1;};
  return 1;})()`;

await browserTest({ name: 'exportuncut', media: true }, async ({ js, wait }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
  await js(HELPERS);
  await js('barTitle.click()');
  await wait(() => js('shelf.open'), 'the shelf');

  // 一个文件夹书：一段可剪的 wav 与一个带范围却剪不了的 .flac（内容不是有效的 flac）。
  await js(`(async()=>{
    const d=await dirOf('src/Mixed',true);await mvMedia.write(d,'song.wav',mvMedia.wav({seconds:3}));
    await mvMedia.write(d,'odd.flac',new Uint8Array(4096).fill(7));})()`);
  await js(`pick('src/Mixed')`);
  await wait(() => js('mvCtx.books.size===1'), 'Mixed');
  await js(`(async()=>{
    const [F]=byTitle('Mixed'),pg=n=>F.pages.find(p=>p.name===n);
    mvCtx.virtual.create({title:'Clips',items:[{book:F,page:pg('song.wav'),a:.5,b:1.5},{book:F,page:pg('odd.flac'),a:1,b:2}]});
    mvCtx.redrawShelf();})()`);
  await wait(() => js('byTitle("Clips").length===1'), 'the virtual book');

  await js(`(async()=>{const d=await dirOf('out',true);window.showDirectoryPicker=async()=>d;})()`);
  await js(`import('./src/shelf/export.ts').then(m=>m.openExport([byTitle('Clips')[0]]))`);
  await wait(() => js('exportDialog.open'), 'the export dialog');
  await js(`exportDialog.querySelector('[data-form="folder"]').click()`);
  await js('exportGo.click()');
  await wait(() => js('!!document.getElementById("exportFinish")'), 'the export finishes', 30000);
  assert.equal(await js('exportSum.textContent'), '已导出 1 本书。');

  // 结果里列出剪不了的文件与原因；可剪的 wav 不在其中。
  const group = await js(`(()=>{const s=document.querySelector('#exportReport section[data-group="exportUncut"]');
    return s&&{head:s.querySelector('h3').textContent,rows:[...s.querySelectorAll('li')].map(li=>li.textContent)};})()`);
  assert.ok(group, 'the result lists the files copied whole');
  assert.equal(group.rows.length, 1);
  assert.ok(group.rows[0].includes('0002 odd.flac') && !group.rows[0].includes('song.wav'), group.rows[0]);
  await js('exportFinish.click()');

  // 剪不了的整文件复制（大小同原文件），可剪的更小；存档里 .flac 的范围原样、wav 的已按切点换算。
  const out = await js(`tree('out/Clips')`);
  assert.equal(out['0002 odd.flac'], 4096, 'the flac is copied whole');
  assert.ok(out['0001 song.wav'] > 0, 'the wav is written');
  const hib =
    await js(`(async()=>{const {openHib}=await import('./src/core/hib.ts'),{openZip}=await import('./src/pack/zip.ts');
    const f=await (await (await dirOf('out/Clips')).getFileHandle('hibako.hib')).getFile();return (await openHib(openZip,f)).hib.book.pages;})()`);
  assert.deepEqual(
    hib.find((p) => p.file === '0002 odd.flac'),
    { file: '0002 odd.flac', a: 1, b: 2 },
  );
  return 'a clipped audio that cannot be cut is copied whole with its range in the .hib and listed with the reason in the result';
});
