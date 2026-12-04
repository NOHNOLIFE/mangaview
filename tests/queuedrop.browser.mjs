// 删除书后的播放列表（media/queue.ts、media/queuefav.ts、shelf/remove.ts）：单本删除、批量删除、别的窗口删除、清空全部书之后，
// 当前播放列表与收藏列表里这些书的项一并去掉（空了的收藏保留为 0 项，当前收藏仍不算修改）；正在播放的是被删除的书的内容（含虚拟书里来自它的页）时
// 停止播放、取消当前曲目并释放播放器。另测页名换算 ctx.media.queue.remap（启用新文件包后）：列表、收藏、正在播的项换成新页名。
// 独立临时配置 + OPFS 测试数据，音频、视频由 tests/media-fixtures.mjs 现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { browserTest, answerConfirm } from './harness.mjs';

await browserTest({ name: 'queuedrop', media: true, autoplay: true, lang: 'en-US' }, async ({ js, wait }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
  await js(answerConfirm(true));
  await js(`window.book=t=>[...mvCtx.books.values()].find(b=>b.title===t);window.pg=(t,n)=>book(t).pages.find(p=>p.name===n);
    window.Q=()=>mvCtx.media.queue;window.F=()=>Q().favorites;
    window.items=()=>Q().items().map(i=>i.book.title+'/'+i.page.name);
    window.favs=()=>F().list().map(f=>f.name+':'+f.count);
    window.stored=()=>JSON.parse(localStorage.getItem('mv2:playlists')||'[]').map(f=>f.name+'='+f.runs.map(r=>(mvCtx.books.get(r.book)?.title??r.book)+':'+r.pages.join(',')).join('|'));
    window.players=()=>mvCtx.player.list().map(p=>p.book.title+'/'+p.page.name);
    window.halt=()=>({track:Q().track()?.page.name??null,playing:Q().playing()});`);
  const add = (name, files, button = '#bar [data-act="folder"]') =>
    js(`(async()=>{const r=await navigator.storage.getDirectory(),d=await r.getDirectoryHandle('${name}',{create:true});${files}
    window.showDirectoryPicker=async()=>d;document.querySelector('${button}').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  const wavs = (...names) => names.map((n) => `await mvMedia.write(d,'${n}',mvMedia.wav({seconds:30}));`).join('');
  for (const [i, [name, files]] of [
    ['Vids', wavs('01 a.wav', '02 b.wav')],
    ['Other', wavs('01.wav', '02.wav')],
    ['Third', wavs('x.wav')],
    ['Keep', wavs('k.wav')],
  ].entries()) {
    await add(name, files, i ? '#bar [data-act="folder"]' : '#empty [data-act="folder"]');
    await wait(() => js(`bookTitle.textContent==='${name}'`), name);
  }
  const play = (t, n) => js(`Q().play({book:book('${t}'),page:pg('${t}','${n}')})`);
  const playing = (n) => wait(() => js(`Q().playing()&&Q().track()?.page.name==='${n}'`), 'playing ' + n);
  const stopped = () => wait(() => js('!Q().track()&&!Q().playing()'), 'playback stopped');

  // 单本删除（书不是当前书、它的文件在后台播放）：列表与收藏里它的项去掉，只有它的收藏保留为空列表，当前收藏仍不算修改；停止播放并释放播放器。
  await play('Vids', '02 b.wav');
  await playing('02 b.wav');
  assert.equal(await js('F().save("vids")?.count'), 2);
  assert.equal(await js('Q().addBook(book("Other"))'), 2);
  assert.equal(await js('F().save("mix")?.count'), 4);
  assert.deepEqual(await js('favs()'), ['vids:2', 'mix:4']);
  await js(`mvCtx.actions.remove(book('Vids'))`);
  await wait(() => js('!book("Vids")'), 'Vids deleted');
  await stopped();
  assert.deepEqual(await js('items()'), ['Other/01.wav', 'Other/02.wav'], 'Its items leave the play list');
  assert.deepEqual(await js('favs()'), ['vids:0', 'mix:2'], 'Its items leave the favorites; an emptied favorite stays');
  assert.deepEqual(await js('stored()'), ['vids=', 'mix=Other:01.wav,02.wav']);
  assert.deepEqual(await js('F().current()'), { id: await js('F().list()[1].id'), name: 'mix', modified: false });
  assert.ok(!(await js('players()')).some((x) => x.startsWith('Vids/')), 'Its player is released');

  // 别的窗口删除（存储里的记录没了，windows.ts 转来 remoteBooks）：同样去掉、停止。
  await play('Third', 'x.wav');
  await playing('x.wav');
  assert.equal(await js('Q().addBook(book("Keep"))'), 1);
  assert.equal(await js('F().save("third")?.count'), 2);
  await js(
    `(async()=>{const id=book('Third').id,{storage}=await import('./src/core/store.ts');await storage().books.delete(id);mvCtx.emit('remoteBooks',[id]);})()`,
  );
  await wait(() => js('!book("Third")'), 'Third removed elsewhere');
  await stopped();
  assert.deepEqual(await js('items()'), ['Keep/k.wav']);
  assert.deepEqual(await js('favs()'), ['vids:0', 'mix:2', 'third:1']);

  // 虚拟书里来自被删除的书的页正在播放：停止。
  await js(
    `(()=>{const v=mvCtx.virtual.create({title:'Mix',items:[{book:book('Other'),page:pg('Other','02.wav')},{book:book('Keep'),page:pg('Keep','k.wav')}]});return v.id;})()`,
  );
  await js(`Q().play({book:book('Mix'),page:book('Mix').pages[0]})`);
  await wait(
    () => js(`Q().playing()&&Q().track()?.book.title==='Mix'&&Q().track().page.ref.book===book('Other').id`),
    'the virtual page plays',
  );

  // 批量删除（书架的批量操作经 discardAll）：一次去掉，播放停止。
  await js(`import('./src/shelf/remove.ts').then(m=>m.discardAll([book('Other')]))`);
  await wait(() => js('!book("Other")'), 'Other deleted');
  await stopped();
  assert.deepEqual(await js('favs()'), ['vids:0', 'mix:0', 'third:1'], 'The emptied favorites stay');
  assert.ok(!(await js('players()')).some((x) => x.startsWith('Mix/')), 'The virtual page player is released');

  // 清空全部书：播放停止，列表与收藏都空了。
  await play('Keep', 'k.wav');
  await playing('k.wav');
  await js('mvCtx.actions.clear()');
  await wait(() => js('mvCtx.books.size===0'), 'all books cleared');
  await stopped();
  assert.deepEqual(await js('items()'), []);
  assert.deepEqual(await js('favs()'), ['vids:0', 'mix:0', 'third:0']);
  assert.deepEqual(await js('stored()'), ['vids=', 'mix=', 'third=']);

  // 页名换算（启用新文件包后，ctx.media.queue.remap）：列表与收藏里这本书的项换成新页名、换算为 null 的去掉、表里没有的不变；
  // 正在播的项的播放器换到新页上照常播放。
  await add('R', wavs('a.wav', 'b.wav', 'c.wav'), '#empty [data-act="folder"]');
  await wait(() => js(`bookTitle.textContent==='R'`), 'R');
  await play('R', 'b.wav');
  await playing('b.wav');
  assert.equal(await js('F().save("r")?.count'), 3);
  await js(`Q().remap(book('R').id,new Map([['a.wav',null],['b.wav','c.wav'],['c.wav','b.wav']]))`);
  assert.deepEqual(await js('items()'), ['R/c.wav', 'R/b.wav']);
  assert.deepEqual(await js('stored()'), ['vids=', 'mix=', 'third=', 'r=R:c.wav,b.wav']);
  assert.deepEqual(await js('halt()'), { track: 'c.wav', playing: true }, 'The playing item follows its new name');
  assert.equal(await js('Q().items()[0].current'), true);
  assert.equal(await js('F().current().modified'), false);
  return 'deleting a book (single, batch, elsewhere, clear all) drops its play list and favorite items and stops its playback; remap renames items';
});
