// 折叠（reader/fold.mjs、规则 core/fold.mjs、排版 reader/view.mjs）：漫画 / 影音模式与图片 / 影音折叠模式把要跳过的页折成一行折叠行（上下留白、没有背景，
// 小图、「+N」、悬停显示强调色的「退出折叠」胶囊按钮），缩略图栏里连续被折叠的页合成一个折叠块（小图叠放、「×N」）；
// 进入 / 退出 / 切换折叠即停止自动滚动；跳到被折叠的页落在折叠行上；规则变化后阅读位置不变、视野内有过渡；上一本 / 下一本与开始自动滚动只在符合的书之间；
// 影音折叠模式下媒体的进度条只显示区段书签范围内（点击、定位只落在范围内，时间按范围内的算）；超长的书窗口化时折叠行的位置与书坐标一致。
// 独立临时配置 + OPFS 里现场生成的测试图与媒体（tests/media-fixtures.mjs），不碰任何真实数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

const LIMIT = 20000;
const serve = (path, data) =>
  path === 'src/reader/view.mjs' ? String(data).replace('strip: 6000000', 'strip: ' + LIMIT) : null;

await browserTest(
  { name: 'fold', media: true, autoplay: true, serve },
  async ({ js, wait, delay, move, click, shot }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    // 缩略图栏常驻（被折叠的页在那里变暗）。
    // 旧偏好「只播放书签区段」读作两个区段开关都开，旧键删除。
    await js(
      `localStorage.setItem('mv2:preview','true');localStorage.setItem('mv2:sectionsOnly','true');location.reload()`,
    );
    await delay(300);
    await wait(
      () => js('document.readyState==="complete"&&!!window.mvCtx&&document.querySelector("#empty")?.hidden===false'),
      'reloaded',
    );
    assert.deepEqual(
      await js(
        `[mvCtx.transport.sectionsImage,mvCtx.transport.sectionsMedia,'sectionsOnly' in mvCtx.transport,localStorage.getItem('mv2:sectionsOnly')]`,
      ),
      [true, true, false, null],
      'The old sections-only preference turns both switches on',
    );
    await js(
      `window.seen=[];mvCtx.on('transport',f=>seen.push(f));mvCtx.transport.setSectionsImage(false);mvCtx.transport.setSectionsMedia(false)`,
    );
    assert.deepEqual(await js('seen'), ['sectionsImage', 'sectionsMedia'], 'Each switch reports itself only');
    // 建书：files 为 [文件名, 'svg:宽x高' | 'wav:秒' | 'webm:秒']。
    await js(`window.addBook=async(name,files)=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(name,{create:true});
    for(const [f,spec] of files){const [k,v]=spec.split(':');let blob;
      if(k==='svg'){const [w,h]=v.split('x');blob=new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="hsl('+(f.length*47%360)+',50%,40%)"/></svg>'],{type:'image/svg+xml'});}
      else if(k==='wav')blob=mvMedia.wav({seconds:+v});else blob=await mvMedia.webm({seconds:+v,width:320,height:180});
      await mvMedia.write(dir,f,blob);}
    window.showDirectoryPicker=async()=>dir;const empty=document.querySelector('#empty');
    (empty.hidden?document.querySelectorAll('[data-act="folder"]')[1]:empty.querySelector('[data-act="folder"]')).click();
    const t0=Date.now();await new Promise((r,no)=>{const w=()=>addDialog.open?r():Date.now()-t0>8000?no(Error('no add dialog')):setTimeout(w,10);w();});addMany.click();};
    window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));`);
    await js(
      `addBook('Mix',[['01.svg','svg:600x1400'],['02.svg','svg:600x1400'],['03 a.wav','wav:1'],['04 v.webm','webm:1'],['05.svg','svg:600x1400'],['06 b.wav','wav:4'],['07.svg','svg:600x1400']])`,
    );
    await wait(() => js(`bookTitle.textContent==='Mix'&&mvCtx.current?.pages.length===7`), 'the book Mix');
    await js(
      `(async()=>{const b=mvCtx.current;for(const p of b.pages)if(p.name.endsWith('.svg')){p.w=600;p.h=1400;}await mvCtx.persist(b);mvCtx.view.layout();})()`,
    );
    const T = 'mvCtx.transport',
      V = 'mvCtx.view';
    const heights = () =>
      js(`(()=>{const s=${V}.panes[0].starts;return s.slice(1).map((y,i)=>Math.round(y-s[i]));})()`);
    const rows = () =>
      js(
        `[...reader.querySelectorAll('.strip>.fold-row')].map(r=>({top:Math.round(r.offsetTop+${V}.base),h:r.offsetHeight,cells:r.querySelectorAll('.fold-cell').length,more:r.querySelector('.fold-more')?.textContent??null}))`,
      );
    const W = await js('reader.clientWidth');
    const imgH = Math.round((W * 1400) / 600);

    // ---- 漫画模式：视频、音频折叠，3–4 页共用一行，6 页一行。
    assert.equal(await js('mvCtx.fold.on'), false, 'Mixed mode without sections folds nothing');
    await js(`${T}.setMode('comic')`);
    await wait(async () => (await heights())[3] === 0, 'folded in comic mode');
    const hs = await heights();
    assert.deepEqual(
      hs.map((h, i) => ([2, 5].includes(i) ? h === 80 : i === 3 ? h === 0 : Math.abs(h - imgH) <= 1)),
      [true, true, true, true, true, true, true],
      'Folded pages: one 80px row per run (56px plus 12px above and below), the rest 0: ' + hs,
    );
    assert.equal((await rows()).length, 0, 'Rows out of view are not built');
    await js(`${V}.jump({i:2,f:0.5})`);
    await wait(async () => (await rows()).length === 2, 'two fold rows in view');
    const st = await js(`${V}.panes[0].starts`);
    assert.deepEqual(
      (await rows()).map((r, k) => [Math.abs(r.top - st[[2, 5][k]]) <= 1, r.h, r.cells, r.more]),
      [
        [true, 80, 2, ''],
        [true, 80, 0, null],
      ],
      'Rows sit where their runs start, one small picture per folded file; the row just out of view is not filled yet',
    );
    assert.deepEqual(await js('[0,1,2,3,4,5,6].map(i=>mvCtx.fold.hidden(i))'), [
      false,
      false,
      true,
      true,
      false,
      true,
      false,
    ]);
    assert.equal(
      await js(
        `reader.querySelectorAll('.strip>.page[data-name="04 v.webm"],.strip>.page[data-name="03 a.wav"]').length`,
      ),
      0,
      'No player is mounted for folded media',
    );
    // 折叠行没有背景与边线，内容区上下各留 12px。
    assert.deepEqual(
      await js(
        `(()=>{const r=reader.querySelector('.fold-row'),s=getComputedStyle(r),c=r.querySelector('.fold-cell').getBoundingClientRect(),b=r.getBoundingClientRect();
      return [s.backgroundColor,s.borderTopWidth,s.borderBottomWidth,s.paddingTop,s.paddingBottom,Math.round(c.top-b.top),Math.round(b.bottom-c.bottom)];})()`,
      ),
      ['rgba(0, 0, 0, 0)', '0px', '0px', '12px', '12px', 18, 18],
      'Fold rows: no background, no border lines, 12px above and below',
    );
    // 缩略图栏：被折叠的一段合成一个折叠块（叠放的小图、「×N」），不再逐页显示。
    await wait(
      () => js(`preview.querySelectorAll('.fold-slot .fold-tile').length===2`),
      'fold tiles in the thumbnail bar',
    );
    await shot('fold-strip');
    assert.deepEqual(
      await js(
        `(()=>{const v=mvCtx.view,s=v.panes[1].starts,hs=s.slice(1).map((y,i)=>Math.round(y-s[i]));
      return [[...preview.querySelectorAll('.page')].some(n=>mvCtx.fold.hidden(n.dataset.n-1)),hs[2],hs[3],hs[5],
        [...preview.querySelectorAll('.fold-slot')].map(t=>[t.querySelectorAll('.fold-stack>.fold-cell').length,t.querySelector('.fold-count').textContent,t.firstChild.title,!!t.querySelector('.fold-caption')])];})()`,
      ),
      [
        false,
        96,
        0,
        96,
        [
          [2, '×2', '已折叠 2 个文件', false],
          [1, '×1', '已折叠 1 个文件', false],
        ],
      ],
      'Thumbnail bar: one 96px tile per run (stacked pictures, ×N, hint), no thumbnails for folded pages',
    );
    // ctx.fold.hidden 可查任意一本书；ctx.fold.tile 建折叠块（全屏时带「已折叠」字样，提示可替换）。
    assert.deepEqual(
      await js(
        `(()=>{const b=mvCtx.current,t=mvCtx.fold.tile(b,[2,3,5,6],{n:7,caption:true,label:'已折叠 7 个书签'}),r=[t.className,t.querySelectorAll('.fold-cell').length,t.querySelector('.fold-count').textContent,t.querySelector('.fold-caption').textContent,t.title,t.getAttribute('aria-label'),typeof t.release];
      t.release();return [[0,1,2,3,4,5,6].map(i=>mvCtx.fold.hidden(i,b)),r];})()`,
      ),
      [
        [false, false, true, true, false, true, false],
        ['fold-tile caption', 3, '×7', '已折叠', '已折叠 7 个书签', '已折叠 7 个书签', 'function'],
      ],
      'ctx.fold.hidden(i, book) and ctx.fold.tile',
    );
    // 点折叠块：正文落在对应的折叠行上，不改模式。
    await js(
      `${V}.jump({i:0,f:0});${V}.browsing=true;preview.scrollTop=preview.querySelectorAll('.fold-slot')[1].offsetTop-200`,
    );
    await js('frame()');
    const tileAt = await js(
      `(()=>{const r=preview.querySelectorAll('.fold-slot')[1].getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
    );
    await click(tileAt[0], tileAt[1]);
    await wait(
      async () => Math.abs((await js(`${V}.top+reader.clientHeight/2-${V}.panes[0].starts[5]`)) - 40) <= 1,
      'a click on a tile lands on its fold row',
    );
    assert.equal(await js(`${T}.mode`), 'comic', 'The mode stays');
    // 全屏缩略图：同样每段一个折叠块（带「已折叠」字样，比格子矮），按键 / 点击跳到对应的折叠行。
    await js('mvCtx.overview.thumbs.open()');
    await wait(
      () => js(`document.querySelectorAll('#overview .ov-item.fold').length===2`),
      'fold tiles in full-screen thumbnails',
    );
    await shot('fold-overview');
    assert.deepEqual(
      await js(
        `(()=>{const ns=[...document.querySelectorAll('#overview .ov-item')],f=ns.filter(n=>n.classList.contains('fold')),p=ns.find(n=>!n.classList.contains('fold'));
      return [ns.map(n=>+n.dataset.i).sort(),f.map(n=>[n.querySelector('.fold-caption')?.textContent,n.querySelector('.fold-count').textContent,n.offsetHeight<p.offsetHeight])];})()`,
      ),
      [
        [0, 1, 2, 4, 5, 6],
        [
          ['已折叠', '×2', true],
          ['已折叠', '×1', true],
        ],
      ],
      'Full-screen thumbnails: one shorter tile per run, with the caption',
    );
    await js(`${V}.jump({i:0,f:0})`);
    const ovTile = await js(
      `(()=>{const n=document.querySelector('#overview .ov-item.fold[data-i="2"]');n.scrollIntoView({block:'center'});const r=n.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
    );
    await click(ovTile[0], ovTile[1]);
    await wait(
      async () => Math.abs((await js(`${V}.top+reader.clientHeight/2-${V}.panes[0].starts[2]`)) - 40) <= 1,
      'a full-screen tile lands on its fold row',
    );
    assert.equal(await js(`!document.querySelector('#overview').open&&${T}.mode`), 'comic');
    // 跳到被折叠的页：落在它的折叠行中央。
    await js(`${V}.jump({i:3,f:0.9})`);
    await js('frame()');
    const mid = await js(`${V}.top+reader.clientHeight/2`);
    assert.ok(Math.abs(mid - (st[2] + 40)) <= 1, 'A jump to a folded page lands on its row: ' + mid);
    assert.equal(await js(`${V}.anchor().name`), '03 a.wav', 'The reading position is the first page of the row');
    // 阅读焦点不落在被折叠的页上：视窗中线在折叠行上时取该行之后最近的未折叠页（文件栏、空格因此不作用到被折叠的文件）。
    await wait(() => js('mvCtx.media.focus()?.i===4'), 'the reading focus is the page after the row');
    assert.equal(await js('mvCtx.media.target()?.i'), 4, 'So is the current file');
    // 经运动器跳到被折叠的页（书签、缩略图、文件名定位都经 ctx.motion.to）同样落在它的折叠行上，阅读焦点同上。
    await js(`${V}.jump({i:0,f:0.5})`);
    await js('frame()');
    await js(`mvCtx.motion.to({i:3,f:0.9},{focus:3})`);
    await wait(() => js('!mvCtx.motion.sliding'), 'the slide ends');
    const mid2 = await js(`${V}.top+reader.clientHeight/2`);
    assert.ok(Math.abs(mid2 - (st[2] + 40)) <= 1, 'A slide to a folded page lands on its row: ' + mid2);
    assert.equal(await js('mvCtx.media.focus()?.i'), 4, 'Landing on a folded page focuses the page after its row');
    // 折叠行：悬停显示「退出折叠」，点击退出（模式回到混合，两个区段开关关闭）。
    const y4 = await js(`${V}.panes[0].starts[4]-${V}.top`);
    const exit = await js(
      `(()=>{const b=reader.querySelector('.fold-row .fold-exit').getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2];})()`,
    );
    assert.equal(
      await js(`getComputedStyle(reader.querySelector('.fold-row .fold-exit')).opacity`),
      '0',
      'The exit button is hidden until hovered',
    );
    await move(exit[0], exit[1]);
    await wait(
      () => js(`getComputedStyle(reader.querySelector('.fold-row .fold-exit')).opacity==='1'`),
      'the exit button on hover',
    );
    assert.deepEqual(
      await js(
        `(()=>{const b=reader.querySelector('.fold-row .fold-exit'),s=getComputedStyle(b);return [s.backgroundColor,b.textContent,!!b.querySelector('svg'),parseFloat(s.borderRadius)>=12];})()`,
      ),
      ['rgb(255, 154, 127)', '退出折叠', true, true],
      'On hover the exit button is an accent pill with an icon and text',
    );
    await click(exit[0], exit[1]);
    await wait(() => js(`${T}.mode==='mixed'&&!reader.querySelector('.fold-row')`), 'folding exits');
    assert.ok(
      Math.abs((await js(`${V}.panes[0].starts[4]-${V}.top`)) - y4) <= 1,
      'Exiting keeps the page with the reading focus (the one after the row) where it was',
    );
    // 阅读位置所在的页被折叠：落到其后最近的未折叠的页（图片上沿对齐视窗顶）并落焦；取消折叠时它保持不动。
    await js(`${V}.jump({i:3,f:0.5});mvCtx.media.land(3)`);
    await js('frame()');
    await js(`${T}.setMode('comic')`);
    await wait(async () => (await heights())[3] === 0, 'folded again');
    const s2 = await js(`${V}.panes[0].starts`);
    assert.ok(Math.abs((await js(`${V}.top`)) - s2[4]) <= 1, 'The next unfolded image is top-aligned');
    assert.equal(await js('mvCtx.media.focus()?.i'), 4, 'and gets the reading focus');
    await js(`${T}.setMode('mixed')`);
    await wait(async () => (await heights())[3] > 0, 'unfolded again');
    const s3 = await js(`${V}.panes[0].starts`);
    assert.ok(Math.abs((await js(`${V}.top`)) - s3[4]) <= 1, 'Unfolding keeps the focused page where it was');

    // ---- 影音模式：图片折叠；阅读位置在视频上，切换后仍在它上面，视野内有过渡。
    await js(`${V}.jump({i:3,f:0.5})`);
    await js('frame()');
    await js(`${T}.setMode('media')`);
    await wait(async () => (await rows()).length === 3, 'three fold rows in media mode');
    assert.ok(await js('document.getAnimations().length>0'), 'Pages in view move and fade in');
    assert.equal(await js(`${V}.anchor().name`), '04 v.webm', 'The video stays the reading position');
    assert.deepEqual(await js('[0,1,2,3,4,5,6].map(i=>mvCtx.fold.hidden(i))'), [
      true,
      true,
      false,
      false,
      true,
      false,
      true,
    ]);

    // ---- 图片 / 影音折叠模式：一个区段书签都没有时全部折叠，这本书不符合。
    await js(`${T}.setMode('mixed');${T}.setSectionsImage(true);${T}.setSectionsMedia(true)`);
    await wait(async () => (await rows()).length === 1, 'everything folded without sections');
    assert.equal(await js('mvCtx.fold.fits(mvCtx.current)'), false);
    await wait(() => js('!foldNote.hidden'), 'the note for a fully folded book');
    // 给 06（4 秒的音频）加两个区段 1–2 s、3–3.5 s：只有它保留，进度条按区段折叠。
    await js(
      `(()=>{const b=mvCtx.current;b.bookmarks=[{id:'s1',name:'06 b.wav',t:1,at:1,end:{name:'06 b.wav',t:2,at:2}},{id:'s2',name:'06 b.wav',t:3,at:3,end:{name:'06 b.wav',t:3.5,at:4}}];mvCtx.emit('marks',b);})()`,
    );
    await wait(async () => (await rows()).length === 2, 'the audio with sections stays');
    assert.equal(await js('foldNote.hidden'), true, 'The note goes away once something is left');
    assert.deepEqual(await js('[0,1,2,3,4,5,6].map(i=>mvCtx.fold.hidden(i))'), [
      true,
      true,
      true,
      true,
      true,
      false,
      true,
    ]);
    assert.equal(await js('mvCtx.fold.fits(mvCtx.current)'), true);
    await js(`${V}.jump({i:5,f:0.5});mvCtx.media.land(5)`);
    const card = `reader.querySelector('.page[data-name="06 b.wav"]')`;
    await wait(() => js(`${card}?.querySelector('audio')?.readyState>=1`), 'the audio card is ready');
    const p = `mvCtx.player.list().find(p=>p.page.name==='06 b.wav')`;
    await wait(
      () => js(`${card}.querySelector('.mv-clock').textContent==='0:00 / 0:01'`),
      'the time is within the sections (1.5 s)',
    );
    assert.equal(
      await js(`${card}.querySelectorAll('.mv-marks .mv-sep').length`),
      1,
      'One divider between the two sections',
    );
    assert.deepEqual(
      await js(`[...${card}.querySelectorAll('.mv-marks .mv-mk')].map(m=>Math.round(parseFloat(m.style.left)))`),
      [0, 67, 67, 100],
      'Section marks drawn on the section timeline',
    );
    // 点进度条 50%：区段时间 0.75 s → 实际 1.75 s；90%：1.35 s → 3.35 s。
    const bar = await js(
      `(()=>{const r=${card}.querySelector('.mv-bar').getBoundingClientRect();return [r.left,r.width,r.top+r.height/2];})()`,
    );
    await click(bar[0] + bar[1] * 0.5, bar[2]);
    await wait(() => js(`Math.abs(${p}.el.currentTime-1.75)<0.02`), 'a click lands inside the first section');
    await click(bar[0] + bar[1] * 0.9, bar[2]);
    await wait(() => js(`Math.abs(${p}.el.currentTime-3.35)<0.02`), 'a click lands inside the second section');
    // 定位到区段之外：向前取下一段的起点，向后在区段时间轴上接着退。
    await js(`(()=>{const q=${p};mvCtx.player.api.seek(q,1.5);mvCtx.player.api.seek(q,2.6);})()`);
    await wait(() => js(`Math.abs(${p}.el.currentTime-3)<0.02`), 'forward into the gap goes to the next section');
    await js(`mvCtx.player.api.seek(${p},2.5)`);
    await wait(
      () => js(`Math.abs(${p}.el.currentTime-1.5)<0.02`),
      'backward into the gap carries on in the previous section',
    );
    // 起播位置：新成为当前曲目时从第一个区段的起点开始（不读播放位置）；暂停后继续从原处接着。
    await js(`${p}.el.currentTime=3.2`);
    await wait(() => js(`Math.abs(${p}.el.currentTime-3.2)<0.02`), 'positioned in the second section');
    const play = async () => {
      const [x, y] = await js(
        `(()=>{const r=${card}.querySelector('.mv-play').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
      );
      await click(x, y);
    };
    await play();
    await wait(() => js(`mvCtx.media.track()===${p}&&!${p}.el.paused`), 'the audio plays as the current track');
    const t1 = await js(`${p}.el.currentTime`);
    assert.ok(t1 >= 1 && t1 < 1.8, 'A new current track starts at its first section: ' + t1);
    await js(`mvCtx.player.api.pause(${p});mvCtx.player.api.seek(${p},3.2)`);
    await wait(() => js(`${p}.el.paused&&Math.abs(${p}.el.currentTime-3.2)<0.02`), 'paused at 3.2 s');
    await play();
    await wait(() => js(`!${p}.el.paused`), 'resumed');
    assert.ok((await js(`${p}.el.currentTime`)) >= 3.15, 'Resuming the same track carries on where it was');
    await js(`mvCtx.player.api.pause(${p})`);
    // 区段变了、当前时间落在区段之外：定位到之后最近的区段起点，不算播完。
    await wait(() => js(`${p}.el.paused`), 'paused');
    const at = await js(`${p}.el.currentTime`);
    await js(
      `(()=>{const b=mvCtx.current;b.bookmarks[1]={id:'s2',name:'06 b.wav',t:${at + 0.2},at:3,end:{name:'06 b.wav',t:3.9,at:4}};mvCtx.emit('marks',b);})()`,
    );
    await wait(() => js(`Math.abs(${p}.el.currentTime-${at + 0.2})<0.02`), 'moved into the changed section');
    assert.equal(await js(`mvCtx.media.track()===${p}&&${p}.el.paused`), true, 'Still the paused current track');
    // 当前曲目所在的页被折叠：后台播放的照常；其余暂停并取消。
    await play();
    await wait(() => js(`!${p}.el.paused`), 'playing again');
    assert.equal(await js(`${p}.by`), 'user');
    await js(`${T}.setMode('comic')`);
    await wait(() => js('mvCtx.fold.hidden(5)'), 'the audio folded');
    await js('frame()');
    assert.equal(await js(`mvCtx.media.track()===${p}`), true, 'Background playback keeps its track when folded');
    await js(`mvCtx.player.api.pause(mvCtx.media.track());${T}.setMode('mixed')`);
    await wait(() => js('!mvCtx.fold.hidden(5)'), 'unfolded');
    await js(`mvCtx.media.track().by='auto';${T}.setMode('comic')`);
    await wait(() => js('mvCtx.media.track()===null'), 'a track started by the app is dropped when folded');
    await js(`${T}.setMode('mixed');${T}.setSectionsImage(false);${T}.setSectionsMedia(false)`);
    await js(`${V}.jump({i:5,f:0.5})`);
    await wait(() => js(`${card}?.querySelector('.mv-clock').textContent.endsWith(' / 0:04')`), 'the full bar again');

    // ---- 两个开关互不相干：图片区段只折叠图片，音视频区段只折叠没有自己区段的媒体。
    await js(`${T}.setSectionsImage(true)`);
    await wait(
      () => js('[0,1,4,6].every(i=>mvCtx.fold.hidden(i))&&![2,3,5].some(i=>mvCtx.fold.hidden(i))'),
      'image sections fold only images (none here)',
    );
    await js(`${T}.setSectionsImage(false);${T}.setSectionsMedia(true)`);
    await wait(
      () => js('[2,3].every(i=>mvCtx.fold.hidden(i))&&![0,1,4,5,6].some(i=>mvCtx.fold.hidden(i))'),
      'media sections fold only media without sections',
    );
    await js(`${T}.setSectionsMedia(false)`);
    await wait(() => js('!mvCtx.fold.on'), 'off');

    // ---- 上一本 / 下一本与开始自动滚动只在符合的书之间。
    await js(`addBook('Pics',[['a.svg','svg:600x900'],['b.svg','svg:600x900']])`);
    await wait(() => js(`bookTitle.textContent==='Pics'`), 'the book Pics');
    await js(`addBook('Snd',[['x.wav','wav:1'],['y.wav','wav:1']])`);
    await wait(() => js(`bookTitle.textContent==='Snd'`), 'the book Snd');
    const titles = () => js(`mvCtx.readingList().map(b=>b.title)`);
    assert.deepEqual((await titles()).sort(), ['Mix', 'Pics', 'Snd']);
    await js(`${T}.setMode('media')`);
    const seen = new Set();
    for (let k = 0; k < 4; k++) {
      await js('mvCtx.step(1)');
      seen.add(await js('mvCtx.current.title'));
    }
    assert.deepEqual([...seen].sort(), ['Mix', 'Snd'], 'Media mode steps over the book without media');
    await js(`${T}.setMode('comic')`);
    await js(`mvCtx.select([...mvCtx.books.values()].find(b=>b.title==='Snd'))`);
    await js('notice.textContent=""');
    // 开始自动滚动：当前书没有图片，先切到下一本符合的书。
    await js(`${T}.start()`);
    assert.notEqual(await js('mvCtx.current.title'), 'Snd', 'Starting moves to a book that fits');
    await js(`${T}.stop()`);
    // 进入、退出、切换折叠（滚动模式、区段开关，本窗口或别的窗口同步过来的）即停止自动滚动。
    const runs = () => js(`${T}.running`);
    await js(`${T}.start()`);
    assert.equal(await runs(), true);
    await js(`${T}.setMode('mixed')`);
    assert.equal(await runs(), false, 'Changing the scroll mode stops auto-scroll');
    await js(`${T}.start()`);
    assert.equal(await runs(), true);
    await js(`${T}.setSectionsImage(true)`);
    assert.equal(await runs(), false, 'Turning a section switch on stops auto-scroll');
    await js(`${T}.setSectionsImage(false);${T}.setMode('comic')`);
    await js(`${T}.start()`);
    assert.equal(await runs(), true);
    await js(
      `dispatchEvent(new StorageEvent('storage',{key:'mv2:playMode',newValue:JSON.stringify('mixed'),storageArea:localStorage}))`,
    );
    assert.equal(await js(`[${T}.mode,${T}.running]+''`), 'mixed,false', 'So does a change synced from another window');
    await js(`${T}.setMode('comic')`);
    // 两个折叠模式都开、而任何书都没有区段书签（Mix 的已删掉）：所有书都被整本折叠。
    await js(
      `(()=>{const b=[...mvCtx.books.values()].find(b=>b.title==='Mix');b.bookmarks=[];mvCtx.emit('marks',b);})()`,
    );
    await js(`${T}.setMode('mixed');${T}.setSectionsImage(true);${T}.setSectionsMedia(true)`);
    const before = await js('mvCtx.current.title');
    // 当前书整本被折叠：阅读区中央的说明与「退出折叠」按钮。
    await wait(() => js('!foldNote.hidden'), 'the note for a fully folded book');
    assert.deepEqual(
      await js(
        `(()=>{const r=foldNote.getBoundingClientRect(),m=reader.getBoundingClientRect();return [foldNote.querySelector('p').textContent,foldNote.querySelector('button').textContent,
      Math.abs(r.left+r.width/2-(m.left+m.width/2))<=1,Math.abs(r.top+r.height/2-(m.top+m.height/2))<=1];})()`,
      ),
      ['内容已被折叠，请退出折叠模式或者切换书籍', '退出折叠', true, true],
      'A note with an exit button in the middle of the reading area',
    );
    // 手动切书找不到别的书：确认框，取消不切书、不退出；确认即退出折叠。
    await js('void mvCtx.step(1)'); // 等确认框的回答：不等它的 Promise
    await wait(() => js('confirmBox.open'), 'the confirm box');
    assert.deepEqual(await js(`[confirmText.textContent,confirmBox.querySelector('.cf-ok').textContent]`), [
      '其他书籍的内容均被折叠。是否退出折叠模式？',
      '退出折叠',
    ]);
    await js(`confirmBox.querySelector('.cf-cancel').click()`);
    await wait(() => js('!confirmBox.open'), 'cancelled');
    assert.deepEqual(await js(`[mvCtx.current.title,mvCtx.fold.on]`), [before, true], 'Cancel: stays, still folded');
    // 自动的（开始自动滚动）：只提示，不开始。
    await js('notice.textContent=""');
    assert.equal(await js(`${T}.start()`), false, 'Nothing to start');
    assert.equal(await js(`${T}.running`), false);
    await wait(() => js(`notice.textContent==='其他书籍均被折叠，请先退出折叠模式'`), 'the notice when starting');
    assert.equal(await js('!!confirmBox.open'), false, 'No confirm box for automatic switching');
    await js('void mvCtx.step(-1)');
    await wait(() => js('confirmBox.open'), 'the confirm box again');
    await js(`confirmBox.querySelector('.cf-ok').click()`);
    await wait(() => js(`!mvCtx.fold.on&&foldNote.hidden`), 'confirming exits folding and the note goes away');
    assert.equal(await js('mvCtx.current.title'), before, 'Without switching books');
    // 说明里的按钮同样退出折叠。
    await js(`${T}.setSectionsImage(true)`);
    await wait(() => js('!foldNote.hidden'), 'the note again');
    await js(`foldNote.querySelector('button').click()`);
    await wait(() => js(`!mvCtx.fold.on&&foldNote.hidden`), 'the note button exits folding');
    await js(`${T}.setSectionsImage(false);${T}.setSectionsMedia(false)`);
    // 自动滚动跨书接续时其余的书都被整本折叠（跨书循环，只有 Pics 有图片区段）：到书末提示 foldNone 并停止，不从头再来、不静默结束。
    await js(
      `(()=>{const b=[...mvCtx.books.values()].find(b=>b.title==='Pics');b.bookmarks=[{id:'p1',name:'a.svg',f:0,at:1,end:{name:'b.svg',f:1,at:2}}];mvCtx.emit('marks',b);mvCtx.select(b);})()`,
    );
    await wait(() => js(`bookTitle.textContent==='Pics'`), 'Pics');
    await js(`${T}.setLoop('books');${T}.setScrollRate(4);${T}.setMode('comic');${T}.setSectionsImage(true)`);
    await wait(() => js(`mvCtx.fold.fits(mvCtx.current)&&!mvCtx.fold.next(1)`), 'only Pics fits');
    await js('notice.textContent=""');
    assert.equal(await js(`${T}.start()`), true, 'Starts in the book that fits');
    await wait(
      () => js(`notice.textContent==='其他书籍均被折叠，请先退出折叠模式'&&!${T}.running`),
      'at the end of the book: the notice and a stop',
    );
    assert.equal(await js('bookTitle.textContent'), 'Pics', 'Stays in the book');
    await js(`${T}.setLoop('book');${T}.setScrollRate(1);mvCtx.fold.exit()`);

    // ---- 超长的书（窗口化）：影音模式下大段图片折成一行，折叠行与页的位置都与书坐标一致，跳转落在折叠行上。
    const N = 60;
    await js(
      `addBook('Long',[...Array(${N})].map((_,i)=>[String(i).padStart(3,'0')+(i%20===10?' m.wav':'.svg'),i%20===10?'wav:1':'svg:600x1800']))`,
    );
    await wait(() => js(`bookTitle.textContent==='Long'&&mvCtx.current?.pages.length===${N}`), 'the long book');
    await js(
      `(async()=>{const b=mvCtx.current;for(const p of b.pages)if(p.name.endsWith('.svg')){p.w=600;p.h=1800;}await mvCtx.persist(b);mvCtx.view.layout();})()`,
    );
    assert.ok(await js(`${V}.panes[0].starts.at(-1)>3*${LIMIT}`), 'The book is several windows long');
    await js(`${V}.jump({i:50,f:0.5})`);
    await js('frame()');
    assert.ok(await js(`${V}.base>0`), 'Windowed near the end');
    const coherent = () =>
      js(`frame().then(()=>Promise.allSettled(document.getAnimations().map(a=>a.finished))).then(()=>{const v=${V},s=v.panes[0].starts,r=reader.getBoundingClientRect(),top=v.top,out=[];
    for(const [a,n] of v.panes[0].rows)out.push(['r'+a,Math.round(n.getBoundingClientRect().top-r.top-(s[a]-top))]);
    for(const [i,n] of v.panes[0].slots)out.push(['p'+i,Math.round(n.getBoundingClientRect().top-r.top-(s[i]-top))]);return out;})`);
    // 漫画模式：音频折成行；阅读位置所在的音频被折叠，落到其后的图片（上沿对齐视窗顶），仍是窗口化的。
    await js(`${T}.setMode('comic')`);
    await wait(() => js('mvCtx.fold.hidden(50)'), 'audio folded');
    await js('frame()');
    assert.ok(Math.abs(await js(`${V}.top-${V}.panes[0].starts[51]`)) <= 1, 'The next image is top-aligned');
    assert.ok(await js(`${V}.base>0`), 'Still windowed');
    let c = await coherent();
    assert.ok(
      c.length > 0 && c.every(([, d]) => Math.abs(d) <= 1),
      'Rows and pages match book coordinates: ' + JSON.stringify(c),
    );
    await js(`${V}.jump({i:30,f:0.2})`);
    c = await coherent();
    assert.ok(
      c.some(([k]) => k === 'r30') && c.every(([, d]) => Math.abs(d) <= 1),
      'A jump to a folded page shows its row: ' + JSON.stringify(c),
    );
    assert.equal(await js(`${V}.anchor().name`), '030 m.wav', 'and the reading position is on it');
    // 影音模式：大段图片各折成一行，整本放进一个窗口。
    await js(`${T}.setMode('media')`);
    await wait(async () => (await js(`${V}.panes[0].starts.at(-1)`)) < 2000, 'images fold into rows');
    assert.equal(await js(`${V}.base`), 0, 'The folded book fits one window');
    assert.deepEqual(await js(`[10,30,50].map(i=>mvCtx.fold.hidden(i))`), [false, false, false]);
    // 回到混合模式：重新窗口化。
    await js(`${T}.setMode('mixed')`);
    await wait(() => js(`!reader.querySelector('.fold-row')`), 'unfolded');
    c = await coherent();
    assert.ok(
      c.every(([, d]) => Math.abs(d) <= 1),
      'Pages match book coordinates after unfolding',
    );
    return 'comic / media / fold-mode folding into rows (12px margins, no background, accent exit pill), fold tiles in the thumbnail bar and full-screen thumbnails (stack, ×N, caption, click lands on the row), ctx.fold.hidden for any book and ctx.fold.tile, jumps onto rows, exit, auto-scroll stops on any folding change (local or synced), a note with an exit button for a fully folded book, a confirm box (manual) or a notice (automatic) when every other book is folded, steady reading position with a transition, stepping and starting among matching books, the section timeline on the progress bar, and fold rows in a windowed book';
  },
);
