// 导出书籍的写出（platform/web/webHost.ts 的 writeFolderOf / pickWriteFolder，src/pack/zipwrite.ts 写到真实的可写流）：
// 目标用 OPFS 里测试自己建的临时目录，不碰真实目录。has / folder / create / remove；可写流 close 才替换、abort 不留文件（新建的删掉、原有的保持原样）、
// 写入进行中 abort、close 之后再写被拒；writeAt 改写已写的一段后接着在末尾写；名字不合法原样抛错；zipWriter 写出的包读回逐字节相等、全部 direct；
// pickWriteFolder 以 { mode: 'readwrite', id } 调用选择框、取消为 null（选择框用替身）。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest({ name: 'exportwrite' }, async ({ js, wait }) => {
  await wait(() => js('!!window.mvCtx'), 'the app');
  const r = await js(`(async()=>{
    const {writeFolderOf}=await import('./src/platform/web/webHost.ts');
    const root=await navigator.storage.getDirectory();
    await root.removeEntry('export-test',{recursive:true}).catch(()=>{});
    const top=await root.getDirectoryHandle('export-test',{create:true}), f=writeFolderOf(top), out={};
    const text=async(dir,name)=>(await (await dir.getFileHandle(name)).getFile()).text();
    const enc=s=>new TextEncoder().encode(s);
    out.name=f.name;
    out.hasNone=await f.has('Book');
    const book=await f.folder('Book');
    out.hasDir=await f.has('Book');
    out.bookName=book.name;
    // 新文件：close 才提交
    const s=await book.create('001.jpg');
    await s.write(enc('AB'));await s.write(enc('CD'));
    const bookDir=await top.getDirectoryHandle('Book');
    out.during=await text(bookDir,'001.jpg');
    await s.close();
    out.closed=await text(bookDir,'001.jpg');
    out.hasFile=await book.has('001.jpg');
    out.writeAfterClose=await s.write(enc('x')).then(()=>'ok',e=>e.name);
    await s.abort();
    out.afterLateAbort=await text(bookDir,'001.jpg');
    // 新文件 abort：不留文件；写入进行中 abort
    const a=await f.create('P.cbz');
    await a.write(enc('partial'));
    const pending=a.write(new Uint8Array(1<<20));
    await a.abort();
    await pending.catch(()=>{});
    out.abortedGone=!(await f.has('P.cbz'));
    // 原有文件 abort：保持原样；close：替换
    const k=await (await top.getFileHandle('keep.txt',{create:true})).createWritable();
    await k.write('OLD');await k.close();
    const b=await f.create('keep.txt');
    await b.write(enc('NEW'));await b.abort();
    out.keptOld=await text(top,'keep.txt');
    const c=await f.create('keep.txt');
    await c.write(enc('NEW'));await c.close();
    out.replaced=await text(top,'keep.txt');
    // writeAt：改写已写过的一段，之后的 write 仍接在末尾；越过末尾被拒
    const q=await f.create('at.bin');
    await q.write(enc('ABCDEF'));
    out.atPast=await q.writeAt(5,enc('xy')).then(()=>'ok',e=>e.name);
    await q.writeAt(1,enc('xy'));
    await q.write(enc('GH'));
    await q.close();
    out.atText=await text(top,'at.bin');
    // 名字不合法：原样抛错
    out.badName=await f.create('a/b').then(()=>'ok',e=>e.name);
    out.badFolder=await f.folder('a/b').then(()=>'ok',e=>e.name);
    // remove：递归；不存在的不报错
    await f.remove('Book');
    out.removed=!(await f.has('Book'));
    out.removeMissing=await f.remove('none').then(()=>'ok',e=>e.name);
    return out;
  })()`);
  assert.deepEqual(r, {
    name: 'export-test',
    hasNone: false,
    hasDir: true,
    bookName: 'Book',
    during: '',
    closed: 'ABCD',
    hasFile: true,
    writeAfterClose: 'InvalidStateError',
    afterLateAbort: 'ABCD',
    abortedGone: true,
    keptOld: 'OLD',
    replaced: 'NEW',
    badName: 'TypeError',
    badFolder: 'TypeError',
    removed: true,
    removeMissing: 'ok',
    atPast: 'RangeError',
    atText: 'AxyDEFGH',
  });

  // zipWriter 写到真实的可写流，读回
  const z = await js(`(async()=>{
    const {writeFolderOf}=await import('./src/platform/web/webHost.ts');
    const {zipWriter}=await import('./src/pack/zipwrite.ts');
    const {openZip}=await import('./src/pack/zip.ts');
    const top=await (await navigator.storage.getDirectory()).getDirectoryHandle('export-test');
    const f=writeFolderOf(top), big=new Uint8Array(3e6).map((_,i)=>i*7), small=new TextEncoder().encode('图片');
    const w=zipWriter(await f.create('作品.cbz'));
    await w.add('作品/001.jpg',small.length,Date.now(),new Blob([small]).stream());
    await w.add('作品/视频.mp4',big.length,Date.now(),new Blob([big]).stream());
    const {size,head}=await w.finish();
    const file=await (await top.getFileHandle('作品.cbz')).getFile(), r=await openZip([file]), out=[];
    for(const e of r.index.entries){const s=await r.open(e),got=new Uint8Array(await s.read(0,s.size)),want=e.path.endsWith('.mp4')?big:small;
      out.push([e.path,e.access,got.length===want.length&&got.every((x,i)=>x===want[i])]);}
    const h=new Uint8Array(await file.slice(0,65536).arrayBuffer()), dv=new DataView(await file.arrayBuffer());
    // 回填写法：本地头的标志、CRC（与中央目录一致）、大小，数据之后紧接下一个本地头 / 中央目录（没有数据描述符）
    const cdAt=dv.getUint32(file.size-22+16,true), locals=[];
    for(let p=cdAt;dv.getUint32(p,true)===0x02014b50;p+=46+dv.getUint16(p+28,true)+dv.getUint16(p+30,true)+dv.getUint16(p+32,true)){
      const at=dv.getUint32(p+42,true), sz=dv.getUint32(p+24,true), start=at+30+dv.getUint16(at+26,true)+dv.getUint16(at+28,true);
      locals.push([dv.getUint16(at+6,true), dv.getUint32(at+14,true)===dv.getUint32(p+16,true)&&dv.getUint32(p+16,true)!==0, dv.getUint32(at+22,true)===sz, [0x04034b50,0x02014b50].includes(dv.getUint32(start+sz,true))]);
    }
    return {size:size===file.size,head:head.length===65536&&head.every((x,i)=>x===h[i]),out,locals};
  })()`);
  assert.deepEqual(z, {
    size: true,
    head: true,
    out: [
      ['作品/001.jpg', 'direct', true],
      ['作品/视频.mp4', 'direct', true],
    ],
    locals: [
      [0x0800, true, true, true],
      [0x0800, true, true, true],
    ],
  });

  // pickWriteFolder：选择框用替身
  const p = await js(`(async()=>{
    const top=await (await navigator.storage.getDirectory()).getDirectoryHandle('export-test');
    let opts=null, cancel=false;
    window.showDirectoryPicker=async(o)=>{opts=o;if(cancel)throw new DOMException('','AbortError');return top;};
    const got=await mvCtx.host.files.pickWriteFolder({id:'mv-export'});
    const out={name:got?.name,opts,has:await got.has('作品.cbz')};
    cancel=true;
    out.cancelled=await mvCtx.host.files.pickWriteFolder();
    out.opts2=opts;
    await (await navigator.storage.getDirectory()).removeEntry('export-test',{recursive:true});
    return out;
  })()`);
  assert.deepEqual(p, {
    name: 'export-test',
    opts: { mode: 'readwrite', id: 'mv-export' },
    has: true,
    cancelled: null,
    opts2: { mode: 'readwrite' },
  });
  return 'write folders and sinks on OPFS: commit on close, nothing left on abort, originals kept; the zip writer round-trips; the picker asks for readwrite';
});
