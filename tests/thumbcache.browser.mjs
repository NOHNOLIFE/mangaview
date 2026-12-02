// 封面 / 书签缩略图的会话缓存（reader/thumbs.ts 的 getThumb）：按字节 LRU 封顶，命中移到最近使用的一端，淘汰的对象 URL 延后释放；
// 淘汰后回到早先的书，书架封面、音频的图（shelf/bookcover.ts，地址不另缓存）、书签图照常显示（不会用到已释放的地址）。
// 独立临时配置 + OPFS 里现场生成的测试图与音频，不读取用户数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest({ name: 'thumbcache', media: true, lang: 'en-US' }, async ({ js, wait, delay }) => {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  await js(`(async()=>{const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('tc',{create:true});
    const svg=c=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><rect width="100%" height="100%" fill="'+c+'"/><circle cx="150" cy="210" r="90" fill="#fff"/></svg>'],{type:'image/svg+xml'});
    for(const [n,c] of [['A','#a33'],['B','#3a3'],['D','#33a']]){const d=await root.getDirectoryHandle(n,{create:true});
      await mvMedia.write(d,'0.svg',svg(c));await mvMedia.write(d,'1.'+(n==='D'?'wav':'svg'),n==='D'?mvMedia.wav({seconds:0.3}):svg('#888'));}
    window.showDirectoryPicker=async()=>root;document.querySelector('[data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(
    () => js(`[...mvCtx.books.values()].filter(b=>b.fp?.thumb).length===3`),
    'three books with default covers',
  );
  await js(`(async()=>{window.T=await import('./src/reader/thumbs.ts');window.S=await import('./src/core/store.ts');
    const by=t=>[...mvCtx.books.values()].find(b=>b.title===t);window.A=by('A');window.B=by('B');window.D=by('D');
    window.ok=u=>fetch(u).then(r=>r.ok,()=>false);})()`);
  // 1. LRU：上限比三张封面的字节数少一点；命中的移到最近一端，再取第三张时淘汰最久没用的那张，总字节数不超过上限。
  const lru =
    await js(`(async()=>{T.forget('');const k=b=>b.id+':cover',size=async b=>(await S.storage().thumbs.get(k(b))).blob.size;
    T.limitThumbs(await size(A)+await size(B)+await size(D)-1);
    const a=await T.getThumb(k(A)),b=await T.getThumb(k(B)),a2=await T.getThumb(k(A)),d=await T.getThumb(k(D)),s=T.thumbCacheSize();
    const a3=await T.getThumb(k(A)),b2=await T.getThumb(k(B));
    return {hit:a===a2&&a===a3,within:s.bytes<=s.limit,count:s.count,evicted:b2!==b&&b2.url!==b.url,d:!!d};})()`);
  assert.deepEqual(lru, { hit: true, within: true, count: 2, evicted: true, d: true }, JSON.stringify(lru));
  // 2. 淘汰的地址延后释放：先记下书架封面、音频的图（书的当前封面）和书签图的地址，再把上限降到最小、全部淘汰，等它们被释放。
  await js(`(async()=>{T.limitThumbs(48*1024*1024);
    const bm={id:'tc-m1',page:'0.svg',f:0.5,created:Date.now()};A.bookmarks.push(bm);
    const th=await S.storage().thumbs.get(A.id+':cover');await mvCtx.saveThumb(mvCtx.marks.thumbKey(A,bm),th);await mvCtx.persist(A);mvCtx.marks.changed(A);})()`);
  await js('barTitle.click()');
  await wait(() => js('shelf.open'), 'shelf');
  const cardsShown = () =>
    js(
      `(()=>{const l=[...document.querySelectorAll('#books .book img')];return l.length>=3&&l.every(i=>i.complete&&i.naturalWidth>0);})()`,
    );
  await wait(cardsShown, 'covers on the shelf');
  const old = await js(`(async()=>({cards:[...document.querySelectorAll('#books .book img')].map(i=>i.src),
    art:await mvCtx.bookCover(D),mark:(await T.getThumb(mvCtx.marks.thumbKey(A,A.bookmarks.at(-1)))).url}))()`);
  await js('shelf.close()');
  await js('T.limitThumbs(1)');
  assert.equal(await js('T.thumbCacheSize().count'), 0, 'Lowering the limit evicts at once');
  await delay(10500);
  const revoked = await js(
    `Promise.all([...${JSON.stringify(old.cards)},${JSON.stringify(old.art)},${JSON.stringify(old.mark)}].map(ok))`,
  );
  assert.ok(
    revoked.slice(-2).every((x) => !x),
    'The evicted cover and bookmark addresses were released: ' + revoked,
  );
  // 3. 回到早先的书：书架封面、音频的图、书签图都换了新地址并正常显示。
  await js('T.limitThumbs(48*1024*1024)');
  await js('barTitle.click()');
  await wait(() => js('shelf.open'), 'shelf again');
  await wait(cardsShown, 'covers on the shelf after eviction');
  const art =
    await js(`(async()=>{const u=await mvCtx.bookCover(D),el=document.createElement('div');document.body.append(el);mvCtx.coverBg(el,D);
    await new Promise(r=>{const w=()=>el.classList.contains('has-cover')?r():setTimeout(w,20);w();});
    const css=/url\\("?([^")]+)"?\\)/.exec(el.style.getPropertyValue('--cover'))[1];el.remove();
    return {fresh:u!==${JSON.stringify(old.art)},ok:await ok(u),css:await ok(css)};})()`);
  assert.deepEqual(art, { fresh: true, ok: true, css: true }, 'The audio art gets a live cover address');
  await js('shelf.close()');
  await js('mvCtx.select(A)');
  await wait(() => js(`bookTitle.textContent==='A'`), 'book A');
  await js(
    `(()=>{const b=document.createElement('button');b.dataset.act='bookmarks';document.body.append(b);b.click();b.remove();})()`,
  );
  await wait(
    () =>
      js(
        `(()=>{const i=document.querySelector('.bm-panel:not([hidden]) .bm-item img');return !!i&&i.complete&&i.naturalWidth>0&&i.src!==${JSON.stringify(old.mark)};})()`,
      ),
    'the bookmark image in the panel',
  );
  return 'thumbnail cache is an LRU capped by bytes; evicted addresses are released later and covers, audio art and bookmark images reload with live addresses';
});
