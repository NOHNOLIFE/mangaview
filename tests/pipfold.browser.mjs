// 播放列表的折叠（音视频区段开着时，media/queue.mjs、core/sections.mjs folded、media/piplist.mjs、core/pip.mjs listRows）：
// 没有媒体区段的书、没有自己区段的媒体被折叠——连续的几项（可以跨书）合成一行「已折叠 N 项」（只有文字、不可操作），当前曲目照常显示；
// 上一个 / 下一个、播完接续都跳过被折叠的项；新成为当前曲目的有区段的媒体从第一个区段起播；折叠不改列表本身（收藏照旧保存完整的列表）；关掉即恢复。
// 独立临时配置 + OPFS 里现场生成的音频，不读用户的书库或浏览器配置。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'pipfold', media: true, autoplay: true, lang: 'en-US', size: '1000,800' },
  async ({ js, wait, delay, shot }) => {
    await js(`localStorage.setItem('mv2:autoplay','false');localStorage.setItem('mv2:pipPin',JSON.stringify('all'))`);
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    const addBook = (name, files, button) =>
      js(`(async()=>{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle('${name}',{create:true});
      for(const f of ${JSON.stringify(files)})await mvMedia.write(d,f,mvMedia.wav({seconds:30}));
      window.showDirectoryPicker=async()=>d;document.querySelector('${button}').click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await addBook('Zed', ['z1.wav', 'z2.wav', 'z10.wav'], '#empty [data-act="folder"]');
    await wait(() => js(`bookTitle.textContent==='Zed'`), 'Zed');
    await addBook('Alpha', ['a1.wav', 'a2.wav'], '#bar [data-act="folder"]');
    await wait(() => js(`bookTitle.textContent==='Alpha'`), 'Alpha');
    await addBook('Mid', ['m1.wav'], '#bar [data-act="folder"]');
    await wait(() => js(`bookTitle.textContent==='Mid'`), 'Mid');
    await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
      window.bookOf=t=>[...mvCtx.books.values()].find(b=>b.title===t);
      window.Q=()=>mvCtx.media.queue;window.track=()=>Q().track()?.page.name??null;
      window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:520px;height:480px;z-index:50';
      document.body.append(box);window.view=mvCtx.pip.mount(box);
      window.rows=()=>[...box.querySelectorAll('.pip-item,.pip-group,.pip-fold')].sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top)
        .map(r=>r.classList.contains('pip-item')?r.item.page.name:r.classList.contains('pip-fold')?'['+r.textContent+']':'# '+r.textContent);
      window.timeOf=n=>{const p=mvCtx.player.list().find(p=>p.page.name===n);return p?mvCtx.player.api.time(p):null;};`);
    await js('view.ready.then(frame).then(frame)');
    // 区段：Zed 的 z2（0.2–1 秒）、Alpha 的 a2（0.2–1 秒）；Mid 没有区段。
    await js(`(async()=>{const {emit}=await import('./src/core/events.mjs');
      const z=bookOf('Zed');z.bookmarks=[{id:'s1',page:'z2.wav',t:0.2,created:1,name:'s',end:{page:'z2.wav',t:1,created:2}}];emit('marks',z);
      const a=bookOf('Alpha');a.bookmarks=[{id:'s2',page:'a2.wav',t:0.2,created:3,name:'s',end:{page:'a2.wav',t:1,created:4}}];emit('marks',a);})()`);
    await js(`(()=>{const b=bookOf('Zed');Q().play({book:b,page:b.pages.find(p=>p.name==='z1.wav')});})()`);
    await wait(() => js(`track()==='z1.wav'&&Q().playing()`), 'z1 plays');
    for (const t of ['Alpha', 'Mid']) await js(`Q().addBook(bookOf('${t}'))`);
    await wait(() => js(`Q().items().length===6`), 'six items');
    assert.deepEqual(await js('rows()'), [
      '# Zed',
      'z1.wav',
      'z2.wav',
      'z10.wav',
      '# Alpha',
      'a1.wav',
      'a2.wav',
      '# Mid',
      'm1.wav',
    ]);

    // 打开音视频区段：z10、a1 连成一行（跨书），m1 一行；当前曲目 z1 照常显示；折叠行只有文字。
    await js('mvCtx.transport.setSectionsMedia(true)');
    await wait(async () => (await js('rows()')).some((r) => r.startsWith('[')), 'folded rows');
    await js('frame()');
    assert.deepEqual(await js('rows()'), [
      '# Zed',
      'z1.wav',
      'z2.wav',
      '[2 folded]',
      '# Alpha',
      'a2.wav',
      '# Mid',
      '[1 folded]',
    ]);
    assert.deepEqual(
      await js(`Q().items().map(x=>x.folded)`),
      [false, false, true, true, false, true],
      'The current track is never folded',
    );
    assert.deepEqual(
      await js(
        `(f=>[f.querySelectorAll('button,img,svg').length,f.getAttribute('role'),getComputedStyle(f).cursor])(box.querySelector('.pip-fold'))`,
      ),
      [0, 'presentation', 'default'],
    );
    await shot('pipfold-list');
    // 收藏照旧保存完整的列表（含被折叠的项），之后不算「已修改」。
    assert.equal(await js(`Q().favorites.save('All').count`), 6, 'Saved with the folded items');
    assert.equal(await js(`Q().favorites.current().modified`), false);

    // 下一个：z2（从区段起点开始），再下一个跳过 z10、a1 到 a2，再下一个跳过 m1、回到 z2（z1 已不是当前曲目，被折叠）。
    await js('Q().next()');
    await wait(() => js(`track()==='z2.wav'`), 'next: z2');
    await wait(async () => (await js(`timeOf('z2.wav')`)) >= 0.19, 'z2 from the section start');
    await js('frame()');
    assert.deepEqual(await js('rows()'), [
      '# Zed',
      '[1 folded]',
      'z2.wav',
      '[2 folded]',
      '# Alpha',
      'a2.wav',
      '# Mid',
      '[1 folded]',
    ]);
    await js('Q().next()');
    await wait(() => js(`track()==='a2.wav'`), 'next: a2, folded items skipped');
    await js('Q().prev()');
    await wait(() => js(`track()==='z2.wav'`), 'prev: z2');
    await js('Q().prev()');
    await wait(() => js(`track()==='a2.wav'`), 'prev wraps to a2, folded items skipped');
    // 播完接续：a2 的区段播完，跳过 m1，回到列表开头第一个没被折叠的 z2。
    await wait(() => js(`track()==='z2.wav'`), 'a2 played its section, then z2');
    // 点被折叠的项之外的项照常播放；从别处开始的 z2（有自己的区段）从区段起点开始，不读播放位置记忆。
    await js(`(()=>{const b=bookOf('Alpha');Q().play({book:b,page:b.pages.find(p=>p.name==='a2.wav')});})()`);
    await wait(() => js(`track()==='a2.wav'`), 'a2 again');
    await js(`(()=>{const b=bookOf('Zed');mvCtx.media.goto(b,b.pages.find(p=>p.name==='z2.wav'),0.9);})()`);
    await js(`(()=>{const b=bookOf('Zed');Q().play({book:b,page:b.pages.find(p=>p.name==='z2.wav')});})()`);
    await wait(() => js(`track()==='z2.wav'`), 'z2 again');
    await wait(async () => {
      const t = await js(`timeOf('z2.wav')`);
      return t >= 0.19 && t < 0.85;
    }, 'z2 starts at its section, not at the remembered time');

    // 关掉音视频区段：折叠消失（图片区段不影响播放列表）。
    await js('mvCtx.transport.setSectionsImage(true);mvCtx.transport.setSectionsMedia(false)');
    await wait(async () => !(await js('rows()')).some((r) => r.startsWith('[')), 'no folds');
    assert.deepEqual(await js(`Q().items().every(x=>!x.folded)`), true);
    await js('mvCtx.transport.setSectionsImage(false)');
    return 'play list folding with sections only: folded runs (across books) in one text-only row, the current track always shown, next / prev / proceed skip folded items, a new track with sections starts at the first section, favorites keep the whole list, all back when turned off';
  },
);
