// 书签列表跟随阅读位置（端到端，独立临时配置 + OPFS 里现场生成的测试图与音频，不读用户的书库或浏览器配置）：
// 书架书签栏与书签面板的当前标记（最近书签，.is-cur）随正文滚动、以及阅读位置所在音频的播放与定位更新（不派发滚动事件），
// 变化后不在可见范围时列表自己滚到它居中；没变时不碰格子、变了只改前后两个格子；指针在列表上或刚手动滚动过列表时不抢滚动位置；
// 当前标记与悬停的样式不同。书很长（正文窗口化，服务器把 limits.strip 改小），书签数超过全部建出的上限（只建可见范围）。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

const LIMIT = 9000;
const serve = (path, data) =>
  path === 'src/reader/limits.ts' ? String(data).replace(/strip: (?:6e6|6000000)/, 'strip: ' + LIMIT) : null;

await browserTest(
  // 书签格子约 325px 高：窗口要高到列表放得下居中的一格和它上面完整的一格。
  { name: 'marksfollow', media: true, autoplay: true, lang: 'en-US', size: '1000,1400', serve },
  async ({ js, wait, delay, cdp, move, key, shot }) => {
    await js(`localStorage.setItem('mv2:focusMode','false');localStorage.setItem('mv2:preview','false');`);
    await cdp('Page.reload');
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    // 20 张图（p00…p19）和 p10 之后的一个 120 秒音频（p10a.wav）。
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Follow',{create:true});
    for(let i=0;i<20;i++)await mvMedia.write(dir,'p'+String(i).padStart(2,'0')+'.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="hsl('+i*37+',50%,40%)"/><text x="40" y="160" font-size="120" fill="white">'+i+'</text></svg>'],{type:'image/svg+xml'}));
    await mvMedia.write(dir,'p10a.wav',mvMedia.wav({seconds:120}));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`bookTitle.textContent==='Follow'&&mvCtx.current?.pages.length===21`), 'the book');
    // 每张图 30 个书签（m<页>_<序号>，页内位置 (序号 + 0.5) / 30），音频每 5 秒一个（a<k>，t = 5k）：共 623 个，超过全部建出的上限。
    await js(`(async()=>{const b=mvCtx.current;b.pages.forEach(p=>{if(p.name.endsWith('.svg')){p.w=800;p.h=1120;}});b.bookmarks=[];
    b.pages.forEach((p,i)=>{if(p.name.endsWith('.svg'))for(let j=0;j<30;j++)b.bookmarks.push({id:'m'+p.name.slice(1,3)+'_'+j,page:p.name,f:(j+0.5)/30,created:i*30+j});
      else for(let k=1;k<24;k++)b.bookmarks.push({id:'a'+k,page:p.name,t:5*k,created:1e4+k,name:'A'+k});});
    await mvCtx.persist(b);mvCtx.view.layout();})()`);
    await js(`window.idx=n=>mvCtx.current.pages.findIndex(p=>p.name===n);
    window.inside=(el,box)=>{const r=el.getBoundingClientRect(),b=box.getBoundingClientRect();return r.top>=b.top-1&&r.bottom<=b.bottom+1;};
    window.dl=()=>document.querySelector('#shelfmarks .sm-list');
    window.act=box=>[...box.querySelectorAll('.bm-item.is-cur')].map(e=>e.dataset.id).join();
    window.frames2=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(r,0))));`);
    assert.ok((await js('mvCtx.view.panes[0].starts.at(-1)')) > 2 * LIMIT, 'The strip is windowed');
    const at = (n, f) => js(`mvCtx.view.jump({i:idx('${n}'),f:${f}})`);
    const active = () => js('act(dl())');
    await at('p02.svg', 0.5);
    await js(`document.querySelector('#bar [data-act="shelfmarks"]').click()`);
    await wait(async () => (await active()) === 'm02_14', 'the dock marks the nearest bookmark');
    await js('frames2()');
    assert.equal(await js(`inside(dl().querySelector('.bm-item.is-cur'),dl())`), true, 'Located on it when shown');
    assert.ok((await js(`dl().querySelectorAll('.bm-item').length`)) < 400, 'Only nearby items are built');

    // ==== 1. 正文滚动：当前标记跟随，跳到列表的可见范围以外时列表滚到它居中 ====
    await at('p16.svg', 0.5);
    await wait(async () => (await active()) === 'm16_14', 'the mark follows a far scroll');
    await js('frames2()');
    const far =
      await js(`(()=>{const l=dl(),a=l.querySelector('.bm-item.is-cur'),r=a.getBoundingClientRect(),b=l.getBoundingClientRect();
      return {seen:inside(a,l),mid:Math.abs((r.top+r.bottom)/2-(b.top+b.bottom)/2),n:l.querySelectorAll('.bm-item.is-cur').length};})()`);
    assert.ok(far.seen && far.mid < 60 && far.n === 1, 'Scrolled into the middle of the list: ' + JSON.stringify(far));
    // 近处变化：只改前后两个格子，列表不滚动、其他格子不重建；标记没变时什么都不改。
    await js(`window.flips=[];window.mo=new MutationObserver(rs=>{for(const r of rs)if(r.target.classList?.contains('bm-item')&&/\\bis-cur\\b/.test(r.oldValue||'')!==r.target.classList.contains('is-cur'))flips.push(r.target.dataset.id);});
      mo.observe(dl(),{subtree:true,attributes:true,attributeFilter:['class'],attributeOldValue:true});
      window.keepNode=dl().querySelector('.bm-item.is-cur').previousElementSibling;window.top0=dl().scrollTop;`);
    await at('p16.svg', 0.45);
    await wait(async () => (await active()) === 'm16_13', 'a near change');
    await delay(300);
    assert.deepEqual(
      await js(`[[...new Set(flips)].sort().join(),keepNode.isConnected,dl().scrollTop===top0]`),
      ['m16_13,m16_14', true, true],
      'Only the two items change, the list stays',
    );
    await js('flips=[]');
    await at('p16.svg', 0.46);
    await delay(500);
    assert.deepEqual(await js('[flips.length,act(dl())]'), [0, 'm16_13'], 'Nothing changes while the mark stays');
    await js('mo.disconnect()');

    // ==== 2. 样式：当前标记（强调色环）与悬停（白环）不同，都不缩放 ====
    const look = (sel) =>
      js(
        `(()=>{const e=dl().querySelector('${sel}');return e&&[getComputedStyle(e).transform,getComputedStyle(e,'::after').boxShadow];})()`,
      );
    const box = await js(
      `(r=>({x:r.left+r.width/2,y:r.top+r.height/2}))(dl().querySelector('.bm-item.is-cur').nextElementSibling.getBoundingClientRect())`,
    );
    await move(box.x, box.y);
    await delay(250);
    const [hov, act] = [await look('.bm-item.is-hot'), await look('.bm-item.is-cur')];
    assert.ok(hov && act, 'Both found');
    assert.notDeepEqual(
      hov,
      act,
      'The current mark looks different from a hovered item: ' + JSON.stringify([hov, act]),
    );
    assert.equal(hov[0], 'none', 'Hover does not shrink');
    assert.equal(act[0], 'none', 'The current mark does not shrink');
    assert.match(act[1], /rgb\(255, 122, 89\)/, 'The current mark has the accent ring');
    await shot('marksfollow-dock');

    // ==== 3. 指针在列表上：标记照常更新，列表不滚动；移开后的下一次变化照常滚过去 ====
    await js('window.top0=dl().scrollTop');
    await at('p04.svg', 0.5);
    await wait(async () => (await active()) === 'm04_14', 'the mark follows under the pointer');
    await delay(300);
    assert.equal(await js('dl().scrollTop===top0'), true, 'Not scrolled while hovered');
    await move(600, 400);
    await at('p06.svg', 0.5);
    await wait(async () => (await active()) === 'm06_14', 'after leaving');
    await wait(() => js(`inside(dl().querySelector('.bm-item.is-cur'),dl())`), 'scrolled to it after leaving');
    // 刚手动滚动过列表（滚轮）：这段时间里不滚，过后照常。
    const lb = await js(`(r=>({x:r.left+r.width/2,y:r.top+r.height/2}))(dl().getBoundingClientRect())`);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: lb.x, y: lb.y, deltaX: 0, deltaY: 120 });
    await move(600, 400);
    await delay(100);
    await js('window.top0=dl().scrollTop');
    await at('p13.svg', 0.5);
    // 并行时偶发超时（原因未明）：失败时带上当时的状态，便于下次定位。
    await wait(async () => (await active()) === 'm13_14', 'right after a manual scroll').catch(async (e) => {
      throw Error(
        e.message +
          ' / ' +
          (await js(
            `JSON.stringify({active:act(dl()),built:dl().querySelectorAll('.bm-item').length,top:dl().scrollTop,top0:window.top0,reader:mvCtx.view.top})`,
          )),
      );
    });
    await delay(300);
    assert.equal(await js('dl().scrollTop===top0'), true, 'Not scrolled right after a manual scroll');
    await delay(1300);
    await at('p01.svg', 0.5);
    await wait(async () => (await active()) === 'm01_14', 'later');
    await wait(() => js(`inside(dl().querySelector('.bm-item.is-cur'),dl())`), 'scrolled again later');

    // ==== 4. 音频：阅读位置是它时按播放时间跟随（播放、定位），不靠正文滚动 ====
    await at('p10a.wav', 0.5);
    await wait(() => js(`!!reader.querySelector('.page[data-name="p10a.wav"] audio')?.duration`), 'the audio loads');
    await js(`window.au=reader.querySelector('.page[data-name="p10a.wav"] audio')`);
    await wait(async () => (await active()) === 'm10_29', 'before the first audio bookmark: the last one of p10');
    await js(`new Promise(r=>{au.addEventListener('seeked',r,{once:true});au.currentTime=37;})`);
    await js(`reader.querySelector('.page[data-name="p10a.wav"] .mv-play').click()`);
    await wait(() => js('!au.paused'), 'playing');
    await wait(async () => (await active()) === 'a7', 'follows the play time (35 s)');
    await wait(async () => (await active()) === 'a8', 'and on while playing (40 s)');
    await js('au.pause()');
    await js('window.top0=dl().scrollTop');
    await js(`new Promise(r=>{au.addEventListener('seeked',r,{once:true});au.currentTime=112;})`);
    await wait(async () => (await active()) === 'a22', 'follows a seek while paused (110 s)');
    await wait(() => js(`inside(dl().querySelector('.bm-item.is-cur'),dl())`), 'in view after the seek');

    // ==== 5. 书签面板：打开时滚到当前标记，开着时同样跟随（滚动、定位），指针在列表上时不抢 ====
    await js(`new Promise(r=>{au.addEventListener('seeked',r,{once:true});au.currentTime=11;})`);
    await delay(300);
    const pl = `document.querySelector('.bm-panel .bm-grid')`;
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 600, y: 300, button: 'right', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 600, y: 300, button: 'right', clickCount: 1 });
    await wait(() => js('!document.querySelector(".bm-panel").hidden'), 'the panel');
    await wait(async () => (await js(`act(${pl})`)) === 'a2', 'the panel marks the nearest bookmark');
    await js('frames2()');
    assert.equal(await js(`inside(${pl}.querySelector('.bm-item.is-cur'),${pl})`), true, 'Opened on it');
    await at('p01.svg', 0.5);
    await wait(async () => (await js(`act(${pl})`)) === 'm01_14', 'the panel follows reading');
    await wait(() => js(`inside(${pl}.querySelector('.bm-item.is-cur'),${pl})`), 'the panel scrolls to it');
    await shot('marksfollow-panel');
    const gb = await js(`(r=>({x:r.left+r.width/2,y:r.top+r.height/2}))(${pl}.getBoundingClientRect())`);
    await move(gb.x + 7, gb.y + 5);
    await js(`window.top0=${pl}.scrollTop`);
    await at('p18.svg', 0.5);
    await wait(async () => (await js(`act(${pl})`)) === 'm18_14', 'the panel follows under the pointer');
    await delay(300);
    assert.equal(await js(`${pl}.scrollTop===top0`), true, 'The panel list is not scrolled while hovered');
    await key('Escape');
    await wait(() => js('document.querySelector(".bm-panel").hidden'), 'panel closed');
    return 'the current mark of the shelf bookmark dock and the bookmark panel follows scrolling and the play time of the audio at the reading position (playing and seeking), scrolls a far one into the middle of the list, changes only the two items, leaves the list alone under the pointer or right after a manual scroll, looks unlike a hovered item, in a windowed book with more bookmarks than are built';
  },
);
