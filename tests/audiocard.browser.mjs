// 音频播放面板的卡片：纯色底，右侧方形小图是书的封面（没有封面时为按文件名配色的浅色占位图），封面更换后跟着变；
// 缩略图栏、书签面板里的音频用同一张图；书签面板顶部按钮与「设置为封面」；不论有无封面，未选中的卡片连同小图压暗、选中的不压暗也不描边。独立临时配置 + OPFS 测试数据，音频由 tests/media-fixtures.mjs 现场生成。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
const t = await openBrowser({
  name: 'audiocard',
  size: '800,900',
  autoplay: true,
  media: true,
  lang: 'en-US',
  open: false,
});
const { cdp, js, wait, delay, shot, tap, settled } = t;
try {
  await cdp('Emulation.setDeviceMetricsOverride', { width: 800, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: t.origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  // 页面里的工具：卡片与音频的图（art）的状态、位置，以及颜色的亮度。
  const helpers = `window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
    window.card=name=>node(name)?.querySelector('.mv-card');
    window.art=name=>card(name)?.querySelector(':scope>.mv-art');
    window.toPage=async name=>{let from=0;for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=from;from+=300;await frame();continue;}
      const want=n.offsetTop+n.offsetHeight/2-reader.clientHeight/2;if(Math.abs(reader.scrollTop-Math.max(0,Math.min(want,reader.scrollHeight-reader.clientHeight)))<1&&i>2){await frame();if(Math.abs(n.offsetTop+n.offsetHeight/2-reader.clientHeight/2-want)<1)return true;}
      reader.scrollTop=want;await frame();}return false;};
    const nums=s=>(s.match(/[\\d.]+/g)||[]).map(Number);
    window.lum=([r,g,b])=>{const f=c=>{c/=255;return c<=.03928?c/12.92:((c+.055)/1.055)**2.4;};return .2126*f(r)+.7152*f(g)+.0722*f(b);};
    window.box=el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
    window.artLook=el=>{const s=getComputedStyle(el),note=el.querySelector(':scope>.mv-note'),stops=[...s.backgroundImage.matchAll(/rgba?\\(([^)]*)\\)/g)].map(m=>lum(nums(m[1])));
      return {cover:el.classList.contains('has-cover'),url:el.style.getPropertyValue('--cover'),image:s.backgroundImage,light:stops.length?Math.min(...stops):null,
        note:note?getComputedStyle(note).display:null,hue:el.style.getPropertyValue('--art-h'),filter:s.filter,opacity:s.opacity,
        icons:[...el.children].filter(c=>c.matches('svg.i')).length};};
    window.look=name=>{const k=card(name),s=getComputedStyle(k),n=node(name);
      return {playing:n.classList.contains('playing'),selected:n.classList.contains('selected'),dim:s.filter,big:getComputedStyle(n.querySelector('.mv-big')).opacity,art:artLook(art(name)),
        image:s.backgroundImage,color:s.backgroundColor,border:s.borderTopColor,ring:s.boxShadow,eq:getComputedStyle(k.querySelector('.mv-eq')).display,
        play:getComputedStyle(k.querySelector('.mv-play')).backgroundColor,fill:getComputedStyle(k.querySelector('.mv-fill')).backgroundColor};};
    window.parts=name=>{const k=card(name);return {node:box(node(name)),card:box(k),art:box(art(name)),head:box(k.querySelector('.mv-head')),
      subs:box(k.querySelector('.mv-subs')),shell:box(k.querySelector('.mv-shell')),border:parseFloat(getComputedStyle(k).borderTopWidth)};};
    window.coverPixel=async id=>{const {getThumb}=await import('./src/reader/thumbs.ts'),th=await getThumb(id+':custom'),bmp=await createImageBitmap(await (await fetch(th.url)).blob());
      const c=new OffscreenCanvas(1,1),g=c.getContext('2d');g.drawImage(bmp,bmp.width/2,bmp.height/2,1,1,0,0,1,1);return [...g.getImageData(0,0,1,1).data.slice(0,3)];};`;
  await js(helpers);
  const store = `import('./src/core/store.ts')`;
  const record = (title) =>
    js(`${store}.then(async({storage})=>(await storage().books.getAll()).find(b=>b.title===${JSON.stringify(title)}))`);
  const songs = ['02 a.wav', '03 b.wav', '04 c.wav'];
  const lookAll = async () =>
    Object.fromEntries(await Promise.all(songs.map(async (n) => [n, await js(`look(${JSON.stringify(n)})`)])));
  const accent = 'rgb(255, 122, 89)';
  const near = (a, b, d = 1) => Math.abs(a - b) <= d;
  // 选中（播放中）的卡片：不压暗、没有大播放键、不描边，播放中只多了音柱和强调色的进度条；未选中的两张压暗（连同小图）并显示大播放键。
  // 卡片底色、边框不因播放或选中改变；播放键只换图标。
  async function playOne() {
    await js(`toPage('03 b.wav')`);
    await tap('#reader .page[data-name="03 b.wav"] .mv-play');
    await wait(() => js(`node('03 b.wav').classList.contains('playing')`), 'playing');
    await settled(); // 等过渡结束
    const all = await lookAll(),
      on = all['03 b.wav'];
    assert.deepEqual(
      [on.playing, on.selected, on.dim, on.big, on.eq, on.fill, on.image, on.ring],
      [true, true, 'none', '0', 'flex', accent, 'none', 'none'],
      JSON.stringify(on),
    );
    assert.notEqual(on.play, accent, 'The play button only changes its icon');
    for (const n of ['02 a.wav', '04 c.wav']) {
      const o = all[n];
      assert.deepEqual(
        [o.playing, o.selected, o.dim, o.big, o.eq, o.ring, o.image],
        [false, false, 'brightness(0.55)', '1', 'none', 'none', 'none'],
        n,
      );
      assert.notEqual(o.fill, accent);
      assert.equal(o.border, on.border, 'No accent border');
      assert.equal(o.color, on.color, 'Same background');
    }
    return all;
  }
  async function stop() {
    await tap('#reader .page[data-name="03 b.wav"] .mv-play');
    await wait(() => js(`!node('03 b.wav').classList.contains('playing')`), 'stopped');
  }
  // 卡片排版：纯色底；右侧方形小图与「文件名行 + 字幕区」等高；壳占满整行；卡片高度、4 行字幕区不变；上下各 24px 空白。
  async function layout(name) {
    const p = await js(`parts(${JSON.stringify(name)})`),
      pad = 14 + p.border;
    assert.ok(near(p.card.height, p.node.height - 48), 'Card height unchanged: ' + JSON.stringify(p));
    assert.ok(near(p.subs.height, 104), 'Four subtitle lines');
    assert.ok(near(p.art.width, p.art.height) && near(p.art.width, 132), 'Square picture: ' + JSON.stringify(p.art));
    assert.ok(near(p.art.right, p.card.right - pad), 'Picture on the right');
    assert.ok(
      near(p.art.top, p.head.top) && near(p.art.bottom, p.subs.bottom),
      'As tall as the name row and subtitles',
    );
    assert.ok(p.head.right <= p.art.left - 8 && p.subs.right <= p.art.left - 8, 'Text keeps clear of the picture');
    assert.ok(near(p.shell.left, p.head.left) && near(p.shell.right, p.card.right - pad), 'Controls span the card');
    assert.ok(p.shell.top >= p.art.bottom, 'Controls below the picture');
  }
  const menuAt = async (x, y) => {
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, button: 'right', clickCount: 1, x, y });
    await wait(() => js(`!document.querySelector('.bm-panel').hidden`), 'panel');
    await settled(); // 等弹出动画（缩放）结束
  };
  const closePanel = async () => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await wait(() => js(`document.querySelector('.bm-panel').hidden`), 'panel closed');
  };

  // ---- 有封面的书：第一张图是白色，三段音频并排，第五张图（红色）供设封面，然后是一段视频（之后再有一张图，视频才能滚到视窗中央）。
  const svg = (c) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="${c}"/></svg>`;
  await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Album',{create:true});
    await mvMedia.write(dir,'01.svg',new Blob([${JSON.stringify(svg('#fff'))}],{type:'image/svg+xml'}));
    for(const n of ${JSON.stringify(songs)})await mvMedia.write(dir,n,mvMedia.wav({seconds:6}));
    await mvMedia.write(dir,'05.svg',new Blob([${JSON.stringify(svg('#c33'))}],{type:'image/svg+xml'}));
    await mvMedia.write(dir,'06 v.webm',await mvMedia.webm({seconds:1.5,width:320,height:180}));
    await mvMedia.write(dir,'07.svg',new Blob([${JSON.stringify(svg('#fff'))}],{type:'image/svg+xml'}));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js(`bookTitle.textContent==='Album'`), 'album');
  // 默认封面在后台生成：已经显示的卡片在封面生成后换上小图（'cover' 事件）。
  await js(`toPage('03 b.wav')`);
  await wait(() => js(`art('03 b.wav')?.classList.contains('has-cover')`), 'default cover');
  const album = await record('Album');
  // 书签：第五张图（供「设置封面」选用，缩略图按测试图生成），以及 03 b.wav 里 2 秒处的音频书签。
  await js(`${store}.then(async({storage})=>{const b=(await storage().books.getAll()).find(b=>b.title==='Album');
    b.bookmarks=[{id:'m1',page:'05.svg',f:.5,created:1},{id:'m2',page:'03 b.wav',t:2,created:2,name:'03 b-Bookmark1'}];await storage().books.put(b);
    const {makeThumb}=await import('./src/reader/thumbs.ts'),dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Album');
    const th=await makeThumb(await (await dir.getFileHandle('05.svg')).getFile(),{width:240});await storage().thumbs.put(${JSON.stringify(album.id)}+':bm:m1',{blob:th.blob,w:th.w,h:th.h});})`);
  await cdp('Page.reload');
  await wait(() => js(`bookTitle.textContent==='Album'&&!!document.querySelector('#reader .page')`), 'reloaded');
  await js(helpers);
  await js(`toPage('03 b.wav')`);
  await wait(() => js(`${JSON.stringify(songs)}.every(n=>art(n)?.classList.contains('has-cover'))`), 'covers');
  const before = await lookAll();
  for (const [n, o] of Object.entries(before)) {
    assert.match(o.art.url, /^url\("blob:/, n);
    assert.match(o.art.image, /^url\("blob:/, 'The cover itself, not dimmed: ' + o.art.image);
    assert.deepEqual([o.art.note, o.image], ['none', 'none'], 'No note over a cover; plain card: ' + n);
  }
  await layout('03 b.wav');
  await playOne();
  await shot('audiocard-cover');
  await stop();

  // 缩略图栏里的音频与音频书签同一种样子：整块是封面，没有大图标和遮罩；小音乐图标 + 时长在右下（名称条之上），文件名在最下的名称条上。
  const stripTile = `document.querySelector('#preview .page[data-name="03 b.wav"] .mv-tile.audio')`;
  await js(`document.querySelector('[data-act="preview"]').click()`); // 固定显示缩略图栏
  await wait(() => js(`${stripTile}?.classList.contains('has-cover')`), 'strip tile cover');
  const strip =
    await js(`(t=>({look:artLook(t),tile:box(t),badge:box(t.querySelector('.t-type')),badgeIcon:t.querySelector('.t-type use').getAttribute('href'),
    name:box(t.querySelector('.mid-name')),nameText:t.querySelector('.mid-name').textContent}))(${stripTile})`);
  assert.match(strip.look.image, /^url\("blob:/, 'Strip tile shows the cover: ' + strip.look.image);
  assert.deepEqual(
    [strip.look.icons, strip.look.note, strip.badgeIcon, strip.nameText], // 缩略图上的文件名不带扩展名
    [0, 'none', '#i-music', '03 b'],
  );
  assert.ok(
    near(strip.badge.right, strip.tile.right - 5) && near(strip.badge.bottom, strip.name.top - 4),
    'Type and duration at the bottom right, above the name: ' + JSON.stringify(strip),
  );
  assert.ok(near(strip.name.bottom, strip.tile.bottom) && strip.name.top > strip.badge.bottom, 'Name at the bottom');
  // 截图：指针移到缩略图栏上（专注模式下侧栏悬停才显示内容）。
  await js(`${stripTile}.scrollIntoView({block:'center'})`);
  const st = await js(`box(${stripTile})`);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: st.left + st.width / 2, y: st.top + st.height / 2 });
  await delay(700);
  await shot('audiocard-strip');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 300, y: 450 });

  // 书签面板里的音频书签：显示封面，不压暗、没有大图标；右下角仍是小音乐图标 + 时间。
  await menuAt(400, 300);
  const audioMark = `document.querySelector('.bm-panel .bm-item[data-id="m2"]')`;
  await wait(
    () => js(`${audioMark}?.querySelector('.bm-ph.audio')?.classList.contains('has-cover')`),
    'audio bookmark cover',
  );
  const mark =
    await js(`(t=>({look:artLook(t.querySelector('.bm-ph')),thumb:box(t.querySelector('.bm-thumb')),badge:box(t.querySelector('.t-type')),
    icon:t.querySelector('.t-type use').getAttribute('href'),time:t.querySelector('.t-type').textContent}))(${audioMark})`);
  assert.match(mark.look.image, /^url\("blob:/);
  assert.deepEqual([mark.look.icons, mark.look.note, mark.look.filter, mark.look.opacity], [0, 'none', 'none', '1']);
  assert.deepEqual([mark.icon, mark.time], ['#i-music', '0:02']);
  assert.ok(
    mark.badge.right <= mark.thumb.right &&
      mark.badge.right >= mark.thumb.right - 8 &&
      mark.badge.bottom <= mark.thumb.bottom,
    'Type chip bottom right',
  );
  // 面板顶部：「添加书签」「标记范围」两个等大的图标按钮在一行，右边是小的「设置为封面」「设置为视频的图」；「添加书签」正好在鼠标下。
  const top = await js(
    `[...document.querySelectorAll('.bm-top button')].map(b=>({...box(b),text:b.textContent,label:b.getAttribute('aria-label'),disabled:b.disabled}))`,
  );
  assert.deepEqual(
    top.map((b) => [b.text, b.label]),
    [
      ['', 'Add bookmark'],
      ['', 'Mark range'],
      ['', 'Set as cover'],
      ['', 'Set as video thumbnail'],
    ],
  );
  const [addB, secB, coverB, artB] = top;
  assert.ok(
    near(addB.left + addB.width / 2, 400) && near(addB.top + addB.height / 2, 300),
    'Add bookmark under the cursor',
  );
  assert.ok(
    near(addB.width, secB.width) && near(addB.height, secB.height) && near(addB.top, secB.top),
    'Same size, one row',
  );
  assert.ok(addB.height >= 36 && addB.height <= 44, 'Medium buttons: ' + addB.height);
  assert.ok(
    coverB.width < addB.width && coverB.height < addB.height && coverB.left > secB.right,
    'Small cover button beside',
  );
  assert.ok(
    near(artB.width, coverB.width) && near(artB.top, coverB.top) && artB.left >= coverB.right,
    'Video thumbnail button right of the cover button',
  );
  // 视窗中心是音频：没有画面可作封面，也不是视频，两个按钮禁用。
  assert.equal(coverB.disabled, true, 'No cover from audio');
  assert.equal(artB.disabled, true, 'No video thumbnail from audio');
  await shot('audiocard-panel');
  await closePanel();

  // 换封面（书架卡片「更多」→「设置封面」）：已显示的卡片小图跟着换，不必重建。
  await js(`window.__art=art('03 b.wav');0`);
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open'), 'shelf');
  await wait(() => js(`!!document.querySelector('#books .book')`), 'more button');
  await js(
    `__hover(document.querySelector('#books .book')).querySelector('.actions .more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='Set cover').click()`,
  );
  await wait(
    () => js(`document.querySelector('.cover-pick')?.open&&!!document.querySelector('.cover-pick .cp-item')`),
    'picker',
  );
  // 音频书签不能选作封面：只列出图片书签。
  assert.equal(await js(`document.querySelectorAll('.cover-pick .cp-item').length`), 1);
  await js(`document.querySelector('.cover-pick .cp-item').click()`);
  await wait(async () => !!(await record('Album')).customCover, 'custom cover saved');
  const customUrl = () =>
    js(
      `import('./src/reader/thumbs.ts').then(async({getThumb})=>(await getThumb(${JSON.stringify(album.id + ':custom')})).url)`,
    );
  const custom = await customUrl();
  await wait(
    async () => (await js(`art('03 b.wav').style.getPropertyValue('--cover')`)).includes(custom),
    'art follows',
  );
  assert.equal(await js(`window.__art===art('03 b.wav')`), true, 'The same picture, updated in place');
  for (const n of songs)
    assert.ok((await js(`art(${JSON.stringify(n)}).style.getPropertyValue('--cover')`)).includes(custom), n);
  await js('shelf.close()');
  await wait(() => js('!shelf.open'));

  // 「设置为封面」（书签面板的小按钮）：不用书签，直接以当前画面作封面，完成后提示。图片：视窗中心处按封面比例截取。
  const setHere = async () => {
    const was = (await record('Album')).customCover.at;
    await menuAt(400, 300);
    assert.equal(await js(`document.querySelector('.bm-cover').disabled`), false);
    await tap('.bm-cover');
    await wait(async () => (await record('Album')).customCover.at !== was, 'cover set from the view');
    await wait(() => js(`document.querySelector('.bm-panel').hidden`), 'panel closes');
    await wait(() => js(`document.getElementById('notice').textContent==='Cover set'`), 'notice');
    return (await record('Album')).customCover;
  };
  await js(`toPage('05.svg')`);
  let cc = await setHere();
  assert.equal(cc.bm, null, 'Not from a bookmark');
  assert.ok(near(cc.r, 1.42, 0.01), 'Cover proportions: ' + cc.r);
  const red = await js(`coverPixel(${JSON.stringify(album.id)})`);
  assert.ok(red[0] > 150 && red[1] < 90 && red[2] < 90, 'Taken from the page in the middle: ' + red);
  const fromImage = await customUrl();
  assert.notEqual(fromImage, custom);
  // 视频：取它的当前帧（画面比例是视频的，不按封面比例裁切）。
  await js(`toPage('06 v.webm')`);
  cc = await setHere();
  assert.ok(near(cc.r, 180 / 320, 0.02), 'Video frame: ' + cc.r);
  const fromVideo = await customUrl();
  assert.notEqual(fromVideo, fromImage);
  // 音频的图随 'cover' 事件更新。
  await js(`toPage('03 b.wav')`);
  await wait(
    async () => (await js(`art('03 b.wav').style.getPropertyValue('--cover')`)).includes(fromVideo),
    'follows',
  );
  // 「设置为视频的图」（书签面板顶部，视窗中心是视频时可用）：以当前画面写入这个视频的图，完成后提示；书的封面不变。
  await js(`toPage('06 v.webm')`);
  await menuAt(400, 300);
  assert.equal(await js(`document.querySelector('.bm-vart').disabled`), false, 'A video can set its thumbnail');
  await js('notice.textContent=""');
  await tap('.bm-vart');
  await wait(
    () =>
      js(
        `${store}.then(async({storage})=>/^set@\\d+$/.test((await storage().thumbs.get(${JSON.stringify(album.id + ':vt:06 v.webm')}))?.src??''))`,
      ),
    'video thumbnail set from the view',
  );
  await wait(() => js(`document.querySelector('.bm-panel').hidden`), 'panel closes');
  await wait(() => js(`document.getElementById('notice').textContent==='Video thumbnail set'`), 'notice');
  assert.equal(await customUrl(), fromVideo, 'The cover is not touched');
  // 重置封面：音频的图回到默认封面。
  await js(`mvCtx.pickCover([...mvCtx.books.values()].find(b=>b.title==='Album'))`);
  await wait(() => js(`document.querySelector('.cover-pick')?.open`), 'picker');
  await js(`document.querySelector('.cover-pick .cp-foot button').click()`);
  await wait(async () => !(await record('Album')).customCover, 'cover reset');
  await js(`toPage('03 b.wav')`);
  const def = await js(
    `import('./src/reader/thumbs.ts').then(async({getThumb})=>(await getThumb(${JSON.stringify(album.id + ':cover')})).url)`,
  );
  await wait(
    async () => (await js(`art('03 b.wav').style.getPropertyValue('--cover')`)).includes(def),
    'art back to the default cover',
  );

  // ---- 没有封面的书（只有音频，文字封面）：浅色占位图（按文件名配色，同名同色），播放中照样一眼可辨。
  const albumHue = await js(`art('02 a.wav').style.getPropertyValue('--art-h')`);
  await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Tunes',{create:true});
    for(const n of ${JSON.stringify(songs)})await mvMedia.write(dir,n,mvMedia.wav({seconds:6}));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#bar [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js(`bookTitle.textContent==='Tunes'`), 'tunes');
  await wait(async () => !!(await record('Tunes'))?.fp?.text, 'text cover');
  await js(`toPage('03 b.wav')`);
  await settled();
  const plain = await lookAll();
  for (const [n, o] of Object.entries(plain)) {
    assert.deepEqual([o.art.cover, o.art.note, o.image], [false, 'block', 'none'], n);
    assert.match(o.art.image, /^linear-gradient\(/, n);
    assert.ok(o.art.light > 0.4, 'A light placeholder: ' + o.art.light);
  }
  assert.equal(new Set(Object.values(plain).map((o) => o.art.hue)).size, 3, 'Each file its own colour');
  assert.equal(plain['02 a.wav'].art.hue, albumHue, 'Same file name, same colour');
  await layout('03 b.wav');
  const plainStrip = await js(`artLook(${stripTile})`);
  assert.deepEqual([plainStrip.cover, plainStrip.note, plainStrip.icons], [false, 'block', 0]);
  assert.equal(plainStrip.hue, plain['03 b.wav'].art.hue, 'The strip tile uses the same placeholder');
  await playOne();
  await shot('audiocard-plain');
  {
    await js(`${stripTile}.scrollIntoView({block:'center'})`);
    const st = await js(`box(${stripTile})`);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: st.left + st.width / 2, y: st.top + st.height / 2 });
    await delay(700);
    await shot('audiocard-plain-strip');
  }
  // 全屏缩略图里的音频：同一张占位图，小音乐图标在右下（名称条之上），文件名在最下。
  await js('reader.focus()');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86 });
  const ovTile = 'document.querySelector(\'#overview .ov-item[data-i="1"] .mv-tile.audio\')';
  await wait(() => js(`overview.open&&!!${ovTile}`), 'full-screen thumbnails');
  await settled();
  const ov = await js(
    `(t=>({look:artLook(t),tile:box(t),badge:box(t.querySelector('.t-type')),name:box(t.querySelector('.mid-name'))}))(${ovTile})`,
  );
  assert.deepEqual(
    [ov.look.cover, ov.look.note, ov.look.icons, ov.look.hue],
    [false, 'block', 0, plain['03 b.wav'].art.hue],
  );
  assert.ok(
    near(ov.badge.right, ov.tile.right - 5) &&
      near(ov.badge.bottom, ov.name.top - 4) &&
      near(ov.name.bottom, ov.tile.bottom),
    JSON.stringify(ov),
  );
  // 当前页的页码在文件名条上方，不盖住文件名。
  const ovN = await js(`box(document.querySelector('#overview .ov-item.is-cur .ov-n'))`),
    ovName = await js(`box(document.querySelector('#overview .ov-item.is-cur .mid-name'))`);
  assert.ok(ovN.bottom <= ovName.top + 0.5, 'Page number above the name: ' + JSON.stringify([ovN, ovName]));
  await shot('audiocard-overview');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await wait(() => js('!overview.open'), 'overview closed');
  // 播放中从书签面板添加书签（当前播放时间）：音频书签同样是占位图。
  await menuAt(400, 300);
  await tap('.bm-add');
  await wait(() => js(`!!document.querySelector('.bm-panel .bm-item .bm-ph.audio')`), 'audio bookmark');
  const plainMark = await js(`artLook(document.querySelector('.bm-panel .bm-item .bm-ph.audio'))`);
  assert.deepEqual(
    [plainMark.cover, plainMark.note, plainMark.icons, plainMark.hue],
    [false, 'block', 0, plain['03 b.wav'].art.hue],
  );
  assert.match(plainMark.image, /^linear-gradient\(/);
  await shot('audiocard-plain-panel');
  await closePanel();
  await stop();

  t.pass(
    'audio card on a plain background with the cover (or a light per-file placeholder) as a square picture on the right; strip tiles and audio bookmarks show the same picture without an icon or dimming; the bookmark panel top has two icon buttons and a small set-as-cover button; set as cover takes the picture in the middle (image crop, video frame, disabled on audio); pictures follow cover changes in place; the selected card is not dimmed and has no outline, unselected cards are dimmed with their pictures and show a big play button',
  );
} finally {
  await t.close();
}
