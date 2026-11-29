// 折叠（reader/fold.mjs、规则 core/fold.mjs、排版 reader/view.mjs）：漫画 / 影音模式与只播区段把要跳过的页折成一行折叠行（小图、「+N」、悬停显示「退出折叠」），
// 缩略图栏里被折叠的页变暗；跳到被折叠的页落在折叠行上；规则变化后阅读位置不变、视野内有过渡；上一本 / 下一本与开始自动滚动只在符合的书之间；
// 只播区段时媒体的进度条按区段折叠（点击、定位只落在区段内，时间是区段内的）；超长的书窗口化时折叠行的位置与书坐标一致。
// 独立临时配置 + OPFS 里现场生成的测试图与媒体（tests/media-fixtures.mjs），不碰任何真实数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

const LIMIT = 20000;
const serve = (path, data) =>
  path === 'src/reader/view.mjs' ? String(data).replace('strip: 6000000', 'strip: ' + LIMIT) : null;

await browserTest({ name: 'fold', media: true, autoplay: true, serve }, async ({ js, wait, delay, move, click }) => {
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
  const heights = () => js(`(()=>{const s=${V}.panes[0].starts;return s.slice(1).map((y,i)=>Math.round(y-s[i]));})()`);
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
    hs.map((h, i) => ([2, 5].includes(i) ? h === 56 : i === 3 ? h === 0 : Math.abs(h - imgH) <= 1)),
    [true, true, true, true, true, true, true],
    'Folded pages: one 56px row per run, the rest 0: ' + hs,
  );
  assert.equal((await rows()).length, 0, 'Rows out of view are not built');
  await js(`${V}.jump({i:2,f:0.5})`);
  await wait(async () => (await rows()).length === 2, 'two fold rows in view');
  const st = await js(`${V}.panes[0].starts`);
  assert.deepEqual(
    (await rows()).map((r, k) => [Math.abs(r.top - st[[2, 5][k]]) <= 1, r.h, r.cells, r.more]),
    [
      [true, 56, 2, ''],
      [true, 56, 0, null],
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
  await wait(() => js(`preview.querySelectorAll('.page.folded').length>=1`), 'dimmed thumbnails');
  assert.deepEqual(
    await js(
      `[...preview.querySelectorAll('.page')].filter(n=>n.classList.contains('folded')!==mvCtx.fold.hidden(n.dataset.n-1)).length`,
    ),
    0,
    'Folded pages are dimmed in the thumbnail bar, the others are not',
  );
  // 跳到被折叠的页：落在它的折叠行中央。
  await js(`${V}.jump({i:3,f:0.9})`);
  await js('frame()');
  const mid = await js(`${V}.top+reader.clientHeight/2`);
  assert.ok(Math.abs(mid - (st[2] + 28)) <= 1, 'A jump to a folded page lands on its row: ' + mid);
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
  assert.ok(Math.abs(mid2 - (st[2] + 28)) <= 1, 'A slide to a folded page lands on its row: ' + mid2);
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

  // ---- 只播区段：一个区段都没有时全部折叠，这本书不符合。
  await js(`${T}.setMode('mixed');${T}.setSectionsImage(true);${T}.setSectionsMedia(true)`);
  await wait(async () => (await rows()).length === 1, 'everything folded without sections');
  assert.equal(await js('mvCtx.fold.fits(mvCtx.current)'), false);
  // 给 06（4 秒的音频）加两个区段 1–2 s、3–3.5 s：只有它保留，进度条按区段折叠。
  await js(
    `(()=>{const b=mvCtx.current;b.bookmarks=[{id:'s1',name:'06 b.wav',t:1,at:1,end:{name:'06 b.wav',t:2,at:2}},{id:'s2',name:'06 b.wav',t:3,at:3,end:{name:'06 b.wav',t:3.5,at:4}}];mvCtx.emit('marks',b);})()`,
  );
  await wait(async () => (await rows()).length === 2, 'the audio with sections stays');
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
  // 只播区段、而任何书都没有区段（Mix 的已删掉）：不切换、不开始，提示没有符合要求的书籍。
  await js(
    `(()=>{const b=[...mvCtx.books.values()].find(b=>b.title==='Mix');b.bookmarks=[];mvCtx.emit('marks',b);})()`,
  );
  await js(`${T}.setMode('mixed');${T}.setSectionsImage(true);${T}.setSectionsMedia(true)`);
  const before = await js('mvCtx.current.title');
  await js('notice.textContent=""');
  await js('mvCtx.step(1)');
  assert.equal(await js('mvCtx.current.title'), before, 'No book fits: stays');
  await wait(() => js(`notice.textContent==='没有符合要求的书籍'`), 'the notice for no matching book');
  await js('notice.textContent=""');
  assert.equal(await js(`${T}.start()`), false, 'Nothing to start');
  assert.equal(await js(`${T}.running`), false);
  await wait(() => js(`notice.textContent==='没有符合要求的书籍'`), 'the notice when starting');
  await js(`${T}.setSectionsImage(false);${T}.setSectionsMedia(false)`);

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
  return 'comic / media / sections-only folding into rows, dimmed thumbnails, jumps onto rows, exit, steady reading position with a transition, stepping and starting among matching books, the section timeline on the progress bar, and fold rows in a windowed book';
});
