// 播放列表里媒体页的时间范围（页记录上的 a / b，media/queue.mjs、media/sections.mjs、core/playlist.mjs rangeText、media/decklist.mjs）：
// 带范围的项在文件名后显示范围（「0:10–0:12」）；播放列表没有折叠行；新成为当前曲目的从范围起点开始（不读范围外的播放位置记忆），
// 播到范围的终点即播完并接续（单文件循环则从范围起点重来），上一个 / 下一个照常按列表顺序。
// 独立临时配置 + OPFS 里现场生成的音频，不读用户的书库或浏览器配置。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'deckclip', media: true, autoplay: true, lang: 'en-US', size: '1000,800' },
  async ({ js, wait, shot }) => {
    await js(`localStorage.setItem('mv2:autoplay','false');localStorage.setItem('mv2:deckPin',JSON.stringify('all'))`);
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
    await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
      window.bookOf=t=>[...mvCtx.books.values()].find(b=>b.title===t);
      window.pageOf=(t,n)=>bookOf(t).pages.find(p=>p.name===n);
      window.Q=()=>mvCtx.media.queue;window.track=()=>Q().track()?.page.name??null;
      window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:520px;height:480px;z-index:50';
      document.body.append(box);window.view=mvCtx.deck.mount(box);
      window.rows=()=>[...box.querySelectorAll('.deck-item,.deck-group')].sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top)
        .map(r=>r.classList.contains('deck-item')?r.item.page.name+(r.querySelector('.deck-range').textContent?' ['+r.querySelector('.deck-range').textContent+']':''):'# '+r.textContent);
      window.timeOf=n=>{const p=mvCtx.player.list().find(p=>p.page.name===n);return p?mvCtx.player.api.time(p):null;};`);
    await js('view.ready.then(frame).then(frame)');
    // 时间范围：z2 的 10–12 秒、a2 从 5 秒起（没有终点：到文件末尾 30 秒）、a1 到 3 秒止（没有起点）；其余整个文件。
    await js(
      `(()=>{for(const [b,n,r] of [['Zed','z2.wav',{a:10,b:12}],['Alpha','a2.wav',{a:5}],['Alpha','a1.wav',{b:3}]])Object.assign(pageOf(b,n),r,{d:30});})()`,
    );
    await js(`Q().play({book:bookOf('Zed'),page:pageOf('Zed','z1.wav')})`);
    await wait(() => js(`track()==='z1.wav'&&Q().playing()`), 'z1 plays');
    await js(`Q().addBook(bookOf('Alpha'))`);
    await wait(() => js(`Q().items().length===5`), 'five items');
    await js('frame()');
    assert.deepEqual(
      await js('rows()'),
      ['# Zed', 'z1.wav', 'z2.wav [0:10–0:12]', 'z10.wav', '# Alpha', 'a1.wav [0:00–0:03]', 'a2.wav [0:05–0:30]'],
      'The range after the file name, nothing folded',
    );
    assert.equal(await js(`Q().items().some(x=>'folded' in x)`), false, 'Items have no folded flag');
    assert.ok(!/folded/i.test(await js('box.textContent')), 'No fold rows in the list');
    await shot('deckclip-list');
    // z2 的播放时间在页里每 40 毫秒记一次（时间只在范围内：10–12 秒，播到 12 秒即播完）。
    await js(
      `window.rec=[];window.recTimer=setInterval(()=>{const t=timeOf('z2.wav');if(t!=null&&track()==='z2.wav')rec.push(t);},40)`,
    );
    const inRange = async (msg) => {
      const r = await js('rec');
      assert.ok(
        r.length > 0 && Math.min(...r) >= 9.9 && Math.max(...r) < 12.4,
        msg + ': ' + JSON.stringify([r[0], r.at(-1)]),
      );
    };
    // 下一个：z2 从范围起点（10 秒）开始，播到 12 秒即播完，接续下一项 z10（从头）。
    await js('Q().next()');
    await wait(() => js(`track()==='z10.wav'`), 'z2 reached the end of its range, then z10', 8000);
    await inRange('z2 played only its range');
    assert.ok((await js(`timeOf('z10.wav')`)) < 5, 'z10 from the start');
    // 记着的位置在范围之外（播完时的位置）：重新播 z2 仍从范围起点开始。
    await js(`rec=[];Q().play({book:bookOf('Zed'),page:pageOf('Zed','z2.wav')})`);
    await wait(() => js(`track()==='z2.wav'&&rec.length>3`), 'z2 again');
    await inRange('again from the range start');
    // 循环范围为单文件：播到范围的终点后从范围起点重播，仍是 z2。
    await js(`rec=[];Q().setScope('file')`);
    await wait(
      () => js('rec.some((t,i)=>t>=11.5&&rec.slice(i).some(u=>u<11))'),
      'the single-file scope starts over at the range start',
      8000,
    );
    await inRange('the loop stays inside the range');
    assert.equal(await js(`track()`), 'z2.wav');
    await js(`clearInterval(recTimer);Q().setScope('list')`);
    // a2 只有起点：从 5 秒起播。
    await js(`Q().play({book:bookOf('Alpha'),page:pageOf('Alpha','a2.wav')})`);
    await wait(() => js(`track()==='a2.wav'`), 'a2');
    await wait(async () => (await js(`timeOf('a2.wav')`)) >= 4.9, 'a2 from 5 s');
    return 'play list time ranges: range text after the file name, no fold rows or folded flag, a new track starts at the range start, the end of the range finishes it and goes on, the single-file scope restarts at the range start, memory outside the range is ignored';
  },
);
