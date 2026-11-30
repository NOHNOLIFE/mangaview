// 合并进度条（media/merge.mjs、core/stitch.mjs、media/durations.mjs、media/deckmerge.mjs、decklist.mjs 的细线）：
// 时长只在合并与画中画面板都开着时读取（进度显示在按钮上），读到后重算；按生效的列表拼段（不强制切分 / 强制切分）；timelineOf 与 seek；
// 段内接续预备下一项（量出间隔）；循环范围为单文件时循环当前合并段（强制切分时在切点回到段首）；偏好保存与关闭。
// 「分钟」在测试里调成 0.5 秒（merge.mjs 的 unit），用几秒的音频验证。独立临时配置 + OPFS 里现场生成的音频。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'merge', media: true, autoplay: true, lang: 'zh-CN', size: '1000,800' },
  async ({ js, wait, delay, shot, tap, click }) => {
    await js(`localStorage.setItem('mv2:autoplay','false');localStorage.setItem('mv2:deckPin',JSON.stringify('all'))`);
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    // c1..c6：2、2、1、6、1.5、2.8 秒。
    await js(`(async()=>{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle('Clips',{create:true});
      const L=[2,2,1,6,1.5,2.8];for(let i=0;i<L.length;i++)await mvMedia.write(d,'c'+(i+1)+'.wav',mvMedia.wav({seconds:L[i]}));
      window.showDirectoryPicker=async()=>d;document.querySelector('#empty [data-act="folder"]').click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`bookTitle.textContent==='Clips'`), 'Clips');
    // 阅读区换成另一本书：Clips 的文件不在正文里，播放器都不经正文建出（段内接续才看得出预备的作用）。
    await js(`(async()=>{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle('Pics',{create:true});
      const out=await (await d.getFileHandle('p1.svg',{create:true})).createWritable();await out.write('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="teal"/></svg>');await out.close();
      window.showDirectoryPicker=async()=>d;document.querySelector('#bar [data-act="folder"]').click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`bookTitle.textContent==='Pics'`), 'Pics');
    await js(`(async()=>{window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
      window.book=[...mvCtx.books.values()].find(b=>b.title==='Clips');window.pg=n=>book.pages.find(p=>p.name===n);
      for(const p of book.pages)delete p.d;
      window.Q=()=>mvCtx.media.queue;window.G=()=>mvCtx.media.merge;window.track=()=>Q().track()?.page.name??null;
      window.timeOf=n=>{const p=mvCtx.player.list().find(p=>p.page.name===n);return p?mvCtx.player.api.time(p):null;};
      window.tl=(n,t)=>{const x=G().timelineOf({book,page:pg(n)},t);return x&&{i:x.index,n:x.count,s:x.spans.map(s=>s.page.name+':'+s.a+'-'+s.b)};};
      window.merges=0;mvCtx.on('media',k=>k==='merge'&&merges++);
      (await import('./src/media/merge.mjs')).unit.minute=0.5;
})()`);
    await js(`Q().play({book,page:pg('c1.wav')});Q().toggle()`);
    await wait(() => js(`track()==='c1.wav'&&!Q().playing()&&Q().items().length===6`), 'c1 is the paused track');
    assert.equal(await js('G().on'), false);
    assert.equal(await js(`tl('c1.wav')`), null, 'off: no merged timeline');
    // 没有画中画面板（按钮没装上、也没有画中画窗口）时开着也不读时长。
    await js(`G().set({on:true})`);
    await delay(300);
    assert.deepEqual(
      await js(`[book.pages.filter(p=>p.d).length,G().pending]`),
      [1, null],
      'only the played c1 is known',
    );
    await js(`G().set({on:false})`);
    // 画中画面板（装进普通容器）：按钮行里「循环范围」旁就是合并按钮（deckmerge.mjs）。
    await js(`(async()=>{window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:560px;height:480px;z-index:50';
      document.body.append(box);window.view=mvCtx.deck.mount(box);await view.ready;
      const b=box.querySelector('.deck-tools [data-id="merge"]'),p=box.querySelector('.deck-merge-pop');
      window.mb={button:b,pop:p,open:()=>p.matches(':popover-open')};})()`);
    await js('frame().then(frame)');
    assert.equal(
      await js(`box.querySelector('.deck-tools [data-id="scope"]').nextElementSibling===mb.button`),
      true,
      'The merge button beside the scope button',
    );

    // 打开：按钮按下并弹出选项；未知的时长逐个读取（按钮上有进度），读完重算。
    await tap('.deck-tools [data-id="merge"]');
    await wait(() => js(`G().on&&mb.button.getAttribute('aria-pressed')==='true'&&mb.open()`), 'on, options shown');
    assert.deepEqual(
      await js(
        `JSON.parse((v=>v===undefined?null:JSON.stringify(v))(JSON.parse(localStorage.getItem('mv2:play')||'{}').playMerge))`,
      ),
      {
        on: true,
        minutes: 30,
        force: false,
      },
    );
    assert.equal(await js(`mb.pop.querySelector('[aria-pressed="true"]').dataset.min`), '30');
    await js(`G().set({minutes:10})`); // 10「分钟」= 5 秒
    await wait(
      () => js(`mb.pop.querySelector('.deck-merge-min[aria-pressed="true"]').dataset.min==='10'`),
      'preset pressed',
    );
    await shot('merge-options');
    await wait(() => js(`book.pages.every(p=>p.d>0)&&!G().pending`), 'all lengths read');
    await wait(
      () => js('mb.button.dataset.pending==null&&mb.pop.querySelector(".deck-merge-note").hidden'),
      'no progress once done',
    );
    assert.deepEqual(await js(`book.pages.map(p=>p.d)`), [2, 2, 1, 6, 1.5, 2.8]);
    // 不强制切分：[c1 c2 c3]、[c4]（≥ T，单独）、[c5 c6]。
    assert.deepEqual(await js(`tl('c1.wav')`), { i: 0, n: 3, s: ['c1.wav:0-2', 'c2.wav:0-2', 'c3.wav:0-1'] });
    assert.deepEqual(await js(`tl('c3.wav')`), { i: 0, n: 3, s: ['c1.wav:0-2', 'c2.wav:0-2', 'c3.wav:0-1'] });
    assert.equal(await js(`tl('c4.wav')`), null, 'a long item stays as it is');
    assert.deepEqual(await js(`tl('c6.wav')`), { i: 2, n: 3, s: ['c5.wav:0-1.5', 'c6.wav:0-2.8'] });
    // 播放列表左侧的细线：同一段的相邻项连起来。
    await js('frame()');
    assert.deepEqual(
      await js(`[...box.querySelectorAll('.deck-item')].sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top)
        .map(r=>(r.classList.contains('join-up')?'^':'')+r.item.page.name+(r.classList.contains('join-down')?'v':''))`),
      ['c1.wavv', '^c2.wavv', '^c3.wav', 'c4.wav', 'c5.wavv', '^c6.wav'],
    );
    await shot('merge-list');

    // 面板的进度条变成合并轴（c1 + c2 + c3 = 5 秒，两处文件分隔）；点到另一个文件（3.5 秒处 = c2 的 1.5 秒）：
    // 经 merge.seek 切到那个文件并从那里开始（保持暂停）。
    await wait(
      () => js(`box.querySelector('.deck-line .mv-clock').textContent.endsWith('/ 0:05')`),
      'the panel bar on the merged axis',
    );
    assert.equal(await js(`+(box.querySelector('.deck-line .mv-track')?.dataset.gaps||0)`), 2, 'Two file separators');
    await js(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); // 收起选项（它盖在进度条上方）
    await wait(() => js('!mb.open()'), 'options closed');
    await click(
      ...(await js(
        `(()=>{const r=box.querySelector('.deck-line .mv-bar').getBoundingClientRect();return [r.left+r.width*0.7,r.top+r.height/2];})()`,
      )),
    );
    await wait(() => js(`track()==='c2.wav'`), 'seek into c2');
    await wait(async () => Math.abs((await js(`timeOf('c2.wav')`)) - 1.5) < 0.05, 'c2 at 1.5 s');
    assert.equal(await js('Q().playing()'), false, 'stays paused');

    // 段内接续：c2 播到结尾前预备 c3，c3 接上；量出间隔（ended → playing）。
    await js(`window.log=[];const on=(type)=>window.addEventListener(type,e=>{const p=mvCtx.player.list().find(p=>p.el===e.target);
      log.push([type,p?.page.name,performance.now()]);},true);on('ended');on('playing');
      window.prep=new Set();window.prepTimer=setInterval(()=>{const w=G().prepared();if(w)prep.add(w.page.name);},40);Q().toggle()`);
    await wait(() => js(`track()==='c3.wav'&&Q().playing()`), 'c2 then c3');
    await wait(() => js(`log.some(x=>x[0]==='playing'&&x[1]==='c3.wav')`), 'c3 playing');
    const gap = await js(
      `(()=>{const e=log.find(x=>x[0]==='ended'&&x[1]==='c2.wav'),p=log.find(x=>x[0]==='playing'&&x[1]==='c3.wav');return Math.round(p[2]-e[2]);})()`,
    );
    assert.ok(gap < 400, 'seamless enough: ' + gap + ' ms');
    assert.deepEqual(await js('clearInterval(prepTimer),[...prep]'), ['c3.wav'], 'c3 was prepared before c2 ended');
    assert.equal(await js('G().prepared()'), null, 'and taken');

    // 循环范围为单文件：循环当前合并段——c3（段尾）播完回到 c1（段首），c1 播完接 c2。
    await js(`Q().setScope('file')`);
    await wait(() => js(`track()==='c1.wav'`), 'c3 then back to c1 (segment loop)');
    await wait(() => js(`track()==='c2.wav'`), 'c1 then c2');
    await js('Q().toggle()');
    await wait(() => js('!Q().playing()'), 'paused');

    // 强制切分：c1+c2+c3 = 5 → [0, 5]；c4 在 5 秒处切开（离尾 1 秒 ≥ T/10）；c6 离尾 0.3 秒 < 0.5 → 切点移到末尾，最后一段 5.3 秒。
    await tap('.deck-tools [data-id="merge"]');
    await wait(() => js(`!G().on`), 'off again');
    assert.equal(await js(`tl('c1.wav')`), null);
    await js(`G().set({on:true,force:true})`);
    assert.deepEqual(
      await js(
        `JSON.parse((v=>v===undefined?null:JSON.stringify(v))(JSON.parse(localStorage.getItem('mv2:play')||'{}').playMerge))`,
      ),
      {
        on: true,
        minutes: 10,
        force: true,
      },
    );
    assert.deepEqual(await js(`tl('c4.wav',1)`), { i: 1, n: 3, s: ['c4.wav:0-5'] });
    assert.deepEqual(await js(`tl('c4.wav',5.5)`), { i: 2, n: 3, s: ['c4.wav:5-6', 'c5.wav:0-1.5', 'c6.wav:0-2.8'] });
    assert.match(await js('mb.button.title'), /10 分钟 · 强制切分/);
    // 单文件循环 + 强制切分：c4 播到 5 秒（切点）回到本段起点 0。
    await js(`Q().play({book,page:pg('c4.wav')},{time:3.6})`);
    await wait(async () => (await js(`track()==='c4.wav'`)) && (await js(`timeOf('c4.wav')`)) > 4.3, 'c4 near the cut');
    await wait(async () => (await js(`timeOf('c4.wav')`)) < 1, 'back to the segment start at the cut');
    assert.equal(await js(`track()`), 'c4.wav');
    // 列表循环：越过切点不停顿，只是所在的段变了（派发 'merge'）。
    await js(`Q().setScope('list');G().seek({book,page:pg('c4.wav')},4.4);window.merges=0`);
    await wait(async () => (await js(`timeOf('c4.wav')`)) > 5.3, 'past the cut');
    assert.ok((await js('merges')) >= 1, 'the segment change is announced');
    assert.equal((await js(`G().timelineOf({book,page:pg('c4.wav')})`)).index, 2);
    await js('Q().toggle()');

    // 时间范围：页带 a / b 时，项的时间轴是这一段（实际时间），时长（段的长度）按范围算；没有范围的项照旧是整个文件。
    await js(
      `(()=>{Object.assign(pg('c5.wav'),{a:0.2,b:1});Object.assign(pg('c6.wav'),{a:0.5,b:2.5});G().set({force:false,minutes:10});})()`,
    );
    await wait(
      async () => (await js(`tl('c5.wav')`))?.s?.includes('c5.wav:0.2-1'),
      'the ranges are part of the merged timeline',
    );
    assert.deepEqual(await js(`tl('c5.wav')`), { i: 2, n: 3, s: ['c5.wav:0.2-1', 'c6.wav:0.5-2.5'] });
    assert.deepEqual(
      await js(`tl('c1.wav')`),
      { i: 0, n: 3, s: ['c1.wav:0-2', 'c2.wav:0-2', 'c3.wav:0-1'] },
      'Items without a range are whole files',
    );
    // 定位：合并轴上的位置换算成范围内的实际时间。
    await js(`G().seek({book,page:pg('c6.wav')},1)`);
    await wait(
      async () => (await js(`track()==='c6.wav'`)) && Math.abs((await js(`timeOf('c6.wav')`)) - 1) < 0.3,
      'a seek inside the range',
    );
    await js(`delete pg('c5.wav').a;delete pg('c5.wav').b;delete pg('c6.wav').a;delete pg('c6.wav').b`);

    // 关掉：没有合并时间轴，偏好保存为关；按钮恢复。
    await js(`G().set({on:false})`);
    assert.equal(await js(`tl('c6.wav')`), null);
    assert.equal(await js(`mb.button.getAttribute('aria-pressed')`), 'false');
    assert.equal(
      await js(
        `JSON.parse((v=>v===undefined?null:JSON.stringify(v))(JSON.parse(localStorage.getItem('mv2:play')||'{}').playMerge)).on`,
      ),
      false,
    );
    await js('view.destroy();box.remove()');
    return (
      'merged progress bar: lengths read only while on with the panel open (progress on the button), segments without and with forced cuts, timelineOf / seek across files, the next file prepared (gap ' +
      gap +
      ' ms), single-file loop loops the segment (and at a forced cut), page time ranges, list lines, saved preferences'
    );
  },
);
