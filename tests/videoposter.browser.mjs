// 视频未播放时的画面（media/shell.ts poster）：显示视频的图（记忆图 :vt:，reader/frames.ts frameKey），按 contain 铺满画面，而不是首帧；
// 开始播放、被定位到别处即收起；挂源后定位到记住的播放位置不算（重开后仍显示）；图后来才有时（'thumbs' 事件）跟着换上；没有图时照旧显示画面。
// 独立临时配置 + OPFS 测试数据，视频由 tests/media-fixtures.mjs 现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'videoposter', size: '800,900', media: true, autoplay: true, lang: 'en-US' },
  async ({ js, wait, delay, cdp, shot }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    const helpers = `window.book=t=>[...mvCtx.books.values()].find(b=>b.title===t);window.pg=(t,n)=>book(t).pages.find(p=>p.name===n);
    window.Q=()=>mvCtx.media.queue;window.P=()=>mvCtx.player.list().find(p=>p.page.name==='01 v.webm');
    window.poster=()=>{const p=P(),img=p?.node.querySelector('.mv-poster');if(!img)return null;const r=img.getBoundingClientRect(),v=p.el.getBoundingClientRect();
      return {shown:!img.hidden&&getComputedStyle(img).display!=='none'&&img.naturalWidth===160,fit:getComputedStyle(img).objectFit,
        same:Math.abs(r.width-v.width)<1&&Math.abs(r.height-v.height)<1&&Math.abs(r.top-v.top)<1};};`;
    await js(helpers);
    await js(`(async()=>{const r=await navigator.storage.getDirectory(),d=await r.getDirectoryHandle('Vid',{create:true});
    await mvMedia.write(d,'00.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="120"><rect width="100%" height="100%" fill="teal"/></svg>'],{type:'image/svg+xml'}));
    await mvMedia.write(d,'01 v.webm',await mvMedia.webm({seconds:3}));await mvMedia.write(d,'02 a.wav',mvMedia.wav({seconds:2}));
    window.showDirectoryPicker=async()=>d;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js('P()?.state==="ready"&&P().el.readyState>=2'), 'the video shows a frame');
    const key = await js(`book('Vid').id+':vt:01 v.webm'`);
    const has = () =>
      js(`import('./src/core/store.ts').then(({storage})=>storage().thumbs.get('${key}')).then(r=>!!r)`);
    // 没有图时照旧显示画面。
    if (!(await has())) assert.equal((await js('poster()')).shown, false, 'No image: the frame shows as before');
    // 图来了（'thumbs' 事件）：未播放的视频换上它，与画面同一个框、按 contain 铺满。
    await js(`(async()=>{const c=document.createElement('canvas');c.width=160;c.height=90;const g=c.getContext('2d');g.fillStyle='#0c0';g.fillRect(0,0,160,90);
    const blob=await new Promise(r=>c.toBlob(r,'image/webp'));const {storage}=await import('./src/core/store.ts');
    await storage().thumbs.put('${key}',{blob,w:160,h:90,src:'set@0'});(await import('./src/reader/thumbs.ts')).forget('${key}');mvCtx.emit('thumbs',['${key}']);})()`);
    await wait(() => js('poster()?.shown'), 'the video image covers the first frame');
    assert.deepEqual(await js('poster()'), { shown: true, fit: 'contain', same: true });
    await shot('videoposter-shown');
    // 被定位到别处（拖进度条）：收起，显示那一处的画面。
    await js('mvCtx.player.api.seek(P(),1.5)');
    await wait(() => js('poster().shown===false'), 'a seek shows the frame');
    // 重开：建播放器时就取已有的图。
    await cdp('Page.reload');
    await wait(() => js('!!window.mvCtx&&!!document.querySelector("#reader .page.media.video")'), 'reopened');
    await js(helpers);
    await wait(() => js('poster()?.shown'), 'the image again after reopening');
    // 开始播放即收起；暂停后仍是画面。
    await js(`Q().play({book:book('Vid'),page:pg('Vid','01 v.webm')})`);
    await wait(() => js('Q().playing()&&P().el.currentTime>0.8'), 'the video plays');
    assert.equal((await js('poster()')).shown, false, 'Playing hides it');
    await js('mvCtx.player.api.pause(P())');
    await delay(200);
    assert.equal((await js('poster()')).shown, false, 'Paused after playing: the frame stays');
    // 记住了播放位置（片子太短，播放中记下的会因接近结尾被清掉，这里直接写入）：重开后挂源时定位到那里不算，仍显示视频的图。
    await js(`(async()=>{const b=book('Vid');b.mediaPos=[{page:'01 v.webm',t:1.5}];await mvCtx.persist(b);})()`);
    await cdp('Page.reload');
    await wait(() => js('!!window.mvCtx&&!!document.querySelector("#reader .page.media.video")'), 'reopened');
    await js(helpers);
    await wait(() => js('P()?.state==="ready"&&P().el.currentTime>0.5'), 'resumed at the remembered position');
    await delay(300);
    assert.equal((await js('poster()')).shown, true, 'The resume seek keeps the image');
    return 'an unplayed video shows its video image (contain) instead of the first frame; play / seek hide it, the resume seek does not';
  },
);
