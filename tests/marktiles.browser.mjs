// 书签格子的文字布局与全屏缩略图里音频的比例（端到端，独立临时配置 + OPFS 里现场生成的测试图、音频、视频，不读用户的书库或浏览器配置）：
// 名称条在最底下、占满宽度，只放一个主名（没改名的媒体书签是文件名，改过名的是书签名；默认名「书签N」不显示），其上是 BR 的类型胶囊（图标 + 时间点），
// 就地改名的输入框盖在名称条上；书签面板、书架书签栏、全屏书签（三种显示模式）、设置封面逐处核对。格子的槽位、状态环等一致性见 tiles.marks.browser.mjs。
// 全屏缩略图、全屏书签的瀑布流里音频按封面图的比例（没有封面时是占位图的正方形），封面换了原地重排、选中项不跳。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'marktiles', media: true, lang: 'en-US', size: '1100,900' },
  async ({ js, wait, delay, shot, cdp, key }) => {
    await js(
      `localStorage.setItem('mv2:preview','true');localStorage.setItem('mv2:shelfmarks','true');localStorage.setItem('mv2:focusMode','false');`,
    );
    await cdp('Page.reload');
    await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
    // 第一张图（默认封面）是 16:9 的横图，其余是竖图；一段音频（长文件名）、一段视频。
    const svg = (i, w, h) =>
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      w +
      '" height="' +
      h +
      '"><rect width="100%" height="100%" fill="hsl(' +
      i * 47 +
      ',55%,38%)"/><text x="50%" y="55%" font-size="200" text-anchor="middle" fill="white" font-family="sans-serif">' +
      i +
      '</text></svg>';
    const pics = [
      ['00.svg', svg(0, 1600, 900)],
      ...Array.from({ length: 5 }, (_, i) => ['0' + (i + 1) + '.svg', svg(i + 1, 800, 1120)]),
    ];
    const SONG = 'a long song file name for testing.wav';
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Tiles',{create:true});
      for(const [name,body] of ${JSON.stringify(pics)})await mvMedia.write(dir,name,new Blob([body],{type:'image/svg+xml'}));
      await mvMedia.write(dir,${JSON.stringify(SONG)},mvMedia.wav({seconds:10}));
      await mvMedia.write(dir,'clip.webm',await mvMedia.webm({seconds:2.5,width:320,height:180}));
      window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(
      () => js(`document.querySelector('#reader [data-name="01.svg"] img')?.naturalHeight===1120`),
      'the book',
    );
    // 书签：两个音频书签（一个名称很长）、一个视频书签、一个没改名和一个改过名的图片书签。
    await js(`import('./src/core/store.ts').then(async({storage})=>{const b=(await storage().books.getAll()).find(b=>b.title==='Tiles');b.bookmarks=[
      {id:'s1',page:${JSON.stringify(SONG)},t:2,created:2,name:'Bookmark1'},
      {id:'s2',page:${JSON.stringify(SONG)},t:5,created:2,name:'A rather long bookmark name here',named:true},
      {id:'c1',page:'clip.webm',t:1,created:2,name:'Bookmark1'},
      {id:'i1',page:'01.svg',f:0.5,created:1},{id:'i2',page:'02.svg',f:0.5,created:1,name:'Named',named:true}];await storage().books.put(b);})`);
    await cdp('Page.reload');
    await wait(() => js(`bookTitle.textContent==='Tiles'&&!!document.querySelector('#reader .page')`), 'reload');
    await wait(() => js(`!!document.querySelector('#shelfmarks .bm-item .bm-ph.audio.has-cover')`), 'the cover');
    // 页面里的几何工具：格子里各部分的矩形。
    await js(`window.R=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height};};
      window.cell=item=>{const q=s=>item.querySelector(':scope>'+s);return {h:R(item),nm:R(q('.t-nm')),badge:R(q('.t-br>.t-type')),text:q('.t-nm')?.textContent??null,
        bars:item.querySelectorAll(':scope>.t-nm').length,chipText:q('.t-br>.t-type')?.textContent??null};};`);
    // 缩略图的格子在虚拟列表里，可能在两次读取之间被回收重建：滚到底和量尺寸放在同一次取值里，取到才算数。
    const thumb = await wait(
      () =>
        js(
          `(()=>{document.querySelector('#preview').scrollTop=1e6;const t=document.querySelector('#preview .page[data-name="${SONG}"] .mv-tile.audio');
            return t?.querySelector(':scope>.t-nm')&&t.querySelector(':scope>.t-br>.t-type')?{text:t.querySelector(':scope>.t-nm').textContent}:null;})()`,
        ),
      'the audio thumbnail',
    );
    assert.equal(
      thumb.text.replace(/\s+/g, ' '),
      SONG.replace(/\.wav$/, ''),
      'The thumbnail strip shows the file name without its extension',
    );
    // 等打开的动画（缩放淡入）结束再量位置。
    const settle = (sel) =>
      wait(
        () =>
          js(
            `(d=>!!d&&d.getAnimations({subtree:true}).every(a=>a.playState!=='running'))(document.querySelector('${sel}'))`,
          ),
        'animations of ' + sel,
      );
    const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.75, what + ': ' + a + ' vs ' + b);
    const apart = (a, b) => a.r <= b.l + 0.5 || b.r <= a.l + 0.5 || a.b <= b.t + 0.5 || b.b <= a.t + 0.5;
    // 一个媒体书签格子：名称条在最底下、占满宽度，只有一条，文字是主名；类型胶囊（时间点）在名称条上方、靠右（离右缘一个槽位边距）。
    function check(c, text, where) {
      near(c.nm.b, c.h.b, where + ' bar at the bottom');
      near(c.nm.l, c.h.l, where + ' bar spans the cell');
      near(c.nm.r, c.h.r, where + ' bar spans the cell');
      assert.equal(c.bars, 1, where + ' only one name bar');
      assert.equal(c.text.replace(/\s+/g, ' '), text, where + ' the main name');
      assert.ok(c.badge.b <= c.nm.t + 0.5, where + ' chip above the bar');
      assert.ok(c.badge.r <= c.h.r && c.badge.r >= c.h.r - 10, where + ' chip at the right end');
      assert.ok(apart(c.nm, c.badge), where + ' bar and chip do not overlap');
    }
    // 没改名的媒体书签是文件名（不带扩展名），改过名的（s2）是书签名。
    const TEXT = { s1: SONG.slice(0, -4), s2: 'A rather long bookmark name here', c1: 'clip' };
    async function checkList(root, where) {
      const cells = await js(
        `[...document.querySelectorAll('${root}')].filter(e=>['s1','s2','c1'].includes(e.dataset.id)).map(e=>({id:e.dataset.id,...cell(e)}))`,
      );
      assert.equal(cells.length, 3, where + ': three media bookmarks');
      for (const c of cells) check(c, TEXT[c.id], where + ' ' + c.id);
      return cells;
    }
    // 图片书签：改过名的在下沿有名称条，没改名的没有（默认名不显示）。
    async function images(root, where) {
      const got = await js(
        `[...document.querySelectorAll('${root}')].filter(e=>['i1','i2'].includes(e.dataset.id)).map(e=>{const s=e.querySelector(':scope>.t-nm');
          return [e.dataset.id,s?.textContent??null,!!s&&Math.abs(s.getBoundingClientRect().bottom-e.getBoundingClientRect().bottom)<0.75];})`,
      );
      assert.deepEqual(
        got,
        [
          ['i1', null, false],
          ['i2', 'Named', true],
        ],
        where + ': image bookmarks',
      );
    }

    // ==== 1. 书架书签栏（格子不窄于 106px，与全屏书签同样的边距）====
    await delay(300);
    await shot('marktiles-dock');
    await checkList('#shelfmarks .bm-item', 'dock');
    await images('#shelfmarks .bm-item', 'dock');
    assert.equal(
      await js(`!!document.querySelector('#shelfmarks .bm-item[data-id="s1"] .t-br>.t-type>svg')`),
      true,
      'The type chip keeps its icon',
    );

    // ==== 2. 书签面板 + 就地改名 ====
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 560, y: 400, button: 'right', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 560, y: 400, button: 'right', clickCount: 1 });
    await wait(() => js('!document.querySelector(".bm-panel").hidden'), 'the bookmark panel');
    await settle('.bm-panel');
    await shot('marktiles-panel');
    await checkList('.bm-panel .bm-item', 'panel');
    await images('.bm-panel .bm-item', 'panel');
    await js(`document.querySelector('.bm-panel .bm-item[data-id="s1"] .bm-ren').click()`);
    await wait(() => js(`!!document.querySelector('.bm-panel .bm-item[data-id="s1"] .bm-edit')`), 'the rename box');
    const ed = await js(
      `(e=>({e:R(e.querySelector('.bm-edit')),...cell(e)}))(document.querySelector('.bm-panel .bm-item[data-id="s1"]'))`,
    );
    assert.ok(ed.e.t <= ed.nm.t + 0.5, 'The rename box covers the name bar');
    near(ed.e.b, ed.h.b, 'The rename box sits at the bottom of the cell');
    near(ed.e.w, ed.h.w, 'The rename box spans the cell');
    await shot('marktiles-rename');
    await key('Escape');
    await wait(() => js(`!document.querySelector('.bm-edit')`), 'rename cancelled');
    await key('Escape');
    await wait(() => js('document.querySelector(".bm-panel").hidden'), 'panel closed');

    // ==== 3. 全屏书签：全图显示 / 填充 / 瀑布流 ====
    await js('reader.focus()');
    await key('c');
    await wait(() => js('document.querySelector("#shelfOverview")?.open'), 'full-screen bookmarks');
    await settle('#shelfOverview');
    const ovView = () => js('document.querySelector("#shelfOverview").dataset.view');
    for (let n = 0; n < 3; n++) {
      const mode = await ovView();
      await shot('marktiles-ovmarks-' + mode);
      const cells = await checkList('#shelfOverview .ov-mark', 'full-screen ' + mode);
      await images('#shelfOverview .ov-mark', 'full-screen ' + mode);
      if (mode === 'masonry') {
        const r = await js(
          `mvCtx.bookCover(mvCtx.current).then(u=>new Promise(ok=>{const i=new Image();i.onload=()=>ok(i.naturalHeight/i.naturalWidth);i.src=u;}))`,
        );
        assert.ok(r < 0.7, 'The cover is the wide first image: ' + r);
        for (const c of cells.filter((c) => c.id !== 'c1'))
          near(c.h.h / c.h.w, r, 'Audio bookmark follows the cover ratio in masonry');
      }
      await js('document.querySelector("#shelfOverview .ov-layout").click()');
      await delay(300);
    }
    // 改名后原地更新名称条。
    await js(`document.querySelector('#shelfOverview .ov-mark[data-id="s1"] .bm-ren').click()`);
    await wait(
      () => js(`!!document.querySelector('#shelfOverview .ov-mark[data-id="s1"] .bm-edit')`),
      'rename in full screen',
    );
    await cdp('Input.insertText', { text: 'Chorus' });
    await key('Enter', { code: 'Enter' });
    await wait(
      () => js(`document.querySelector('#shelfOverview .ov-mark[data-id="s1"] .t-nm')?.textContent==='Chorus'`),
      'renamed in place',
    );
    assert.equal(await js(`document.querySelectorAll('#shelfOverview .ov-mark[data-id="s1"] .t-nm').length`), 1);
    await js('mvCtx.overview.shelfmarks.close()');
    await wait(() => js('!document.querySelector("#shelfOverview").open'), 'closed');

    // ==== 4. 设置封面（视频书签与图片书签） ====
    await js(`barTitle.click()`);
    await wait(() => js('shelf.open&&!!document.querySelector("#books .book .actions .more")'), 'the shelf');
    await js(
      `__hover(document.querySelector('#books .book')).querySelector('.actions .more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='Set cover').click()`,
    );
    await wait(
      () => js(`document.querySelector('.cover-pick')?.open&&!!document.querySelector('.cover-pick .cp-item .t-type')`),
      'cover pick',
    );
    await settle('.cover-pick');
    await shot('marktiles-coverpick');
    const cp = await js(`(e=>cell(e))(document.querySelector('.cover-pick .cp-item .t-type').closest('.cp-item'))`);
    check(cp, 'clip', 'cover pick');
    await js(`document.querySelector('.cover-pick').close()`);
    await js('shelf.close()');
    await wait(() => js('!shelf.open'), 'shelf closed');

    // ==== 5. 全屏缩略图：音频按封面图的比例（瀑布流），全图显示 / 填充不变 ====
    await js('reader.focus()');
    await key('v');
    await wait(() => js('document.querySelector("#overview")?.open'), 'full-screen thumbnails');
    await settle('#overview');
    // 按布局尺寸比较。
    const size = (sel) => js(`(n=>n&&{w:n.offsetWidth,h:n.offsetHeight})(document.querySelector('${sel}'))`);
    const audioCell = () => size('#overview .ov-item:has(.mv-tile.audio)');
    const imgCell = () => size('#overview .ov-item[data-i="3"]');
    while ((await js('document.querySelector("#overview").dataset.view')) !== 'masonry') {
      const [a, i] = [await audioCell(), await imgCell()];
      near(
        a.h,
        i.h,
        'Grid cells keep one size (' + (await js('document.querySelector("#overview").dataset.view')) + ')',
      );
      await js('document.querySelector("#overview .ov-layout").click()');
      await delay(300);
    }
    await wait(async () => {
      const a = await audioCell();
      return a && Math.abs(a.h / a.w - 900 / 1600) < 0.02;
    }, 'audio follows the cover ratio');
    await shot('marktiles-ovpages-masonry');
    // 封面换了（这里换成一张 1:2 的竖图）：原地重排，已建的格子不重建，选中项不跳。
    const sel0 = await js(`(n=>{n._keep=1;return R(n);})(document.querySelector('#overview .ov-item.is-hot'))`);
    await js(`(()=>{const tall='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="400"><rect width="100%" height="100%" fill="teal"/></svg>');
      const own=mvCtx.bookCover;mvCtx.bookCover=b=>b===mvCtx.current?Promise.resolve(tall):own(b);window.mvAudioNode=document.querySelector('#overview .ov-item:has(.mv-tile.audio)');mvCtx.emit('cover',mvCtx.current);})()`);
    await wait(async () => {
      const a = await audioCell();
      return a && Math.abs(a.h / a.w - 2) < 0.02;
    }, 'relaid out with the new cover ratio');
    assert.ok(
      await js(`document.querySelector('#overview .ov-item:has(.mv-tile.audio)')===mvAudioNode`),
      'Cell kept, not rebuilt',
    );
    const sel1 = await js(`(n=>n._keep===1&&R(n))(document.querySelector('#overview .ov-item.is-hot'))`);
    assert.ok(sel1, 'Selected cell kept');
    near(sel1.t, sel0.t, 'Selected cell does not jump');
    await js('mvCtx.overview.thumbs.close()');
    await wait(() => js('!document.querySelector("#overview").open'), 'closed');
    // 比例的规则：没有封面时是占位图的正方形；有封面时是封面图的比例（限制在 0.4 ~ 2.5）。
    assert.deepEqual(
      await js(`import('./src/media/art.ts').then(async m=>{const u=(w,h)=>'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"/>');
        return [m.ART_RATIO,await m.artRatio({bookCover:async()=>null},{id:'none'}),m.knownRatio({id:'none'}),await m.artRatio({bookCover:async()=>u(400,100)},{id:'wide'}),
          await m.artRatio({bookCover:async()=>u(100,300)},{id:'tall'}),await m.artRatio({},{id:'bare'})];})`),
      [1, 1, 1, 0.4, 2.5, 1],
    );
    return 'media bookmark tiles lay out file name, name and badge like the thumbnail in the panel, dock, full screen (3 modes) and cover pick; audio follows the cover ratio in masonry';
  },
);
