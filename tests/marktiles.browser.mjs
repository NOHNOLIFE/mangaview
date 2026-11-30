// 书签格子的文字布局与全屏缩略图里音频的比例（端到端，独立临时配置 + OPFS 里现场生成的测试图、音频、视频，不读用户的书库或浏览器配置）：
// 媒体书签最底下是文件名条（与缩略图里音频的文件名条同一段代码与样式），其上一行左端是书签名、右端是类型角标（位置同缩略图的角标），
// 与页码、区段标记、铅笔 / 删除按钮互不重叠，就地改名的输入框盖住书签名那一行；书签面板、书架书签栏、全屏书签（三种显示模式）、设置封面逐处核对。
// 全屏缩略图、全屏书签的瀑布流里音频按封面图的比例（没有封面时是占位图的正方形），封面换了原地重排、选中项不跳。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'marktiles', media: true, lang: 'en-US', size: '1100,900' },
  async ({ js, wait, delay, shot, cdp, key }) => {
    await js(
      `localStorage.setItem('mv2:preview','true');localStorage.setItem('mv2:shelfmarks','true');localStorage.setItem('mv2:focusMode','false');localStorage.setItem('mv2:autoplay','false');`,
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
    // 书签：两个音频书签（一个带区段、名称很长）、一个视频书签、一个没改名和一个改过名的图片书签。
    await js(`import('./src/core/store.mjs').then(async({library})=>{const b=(await library('getAll')).find(b=>b.title==='Tiles');b.bookmarks=[
      {id:'s1',page:${JSON.stringify(SONG)},t:2,created:2,name:'Bookmark1'},
      {id:'s2',page:${JSON.stringify(SONG)},t:5,created:2,name:'A rather long bookmark name here',end:{page:${JSON.stringify(SONG)},t:8,created:2}},
      {id:'c1',page:'clip.webm',t:1,created:2,name:'Bookmark1'},
      {id:'i1',page:'01.svg',f:0.5,created:1},{id:'i2',page:'02.svg',f:0.5,created:1,name:'Named',named:true}];await library('put',b);})`);
    await cdp('Page.reload');
    await wait(() => js(`bookTitle.textContent==='Tiles'&&!!document.querySelector('#reader .page')`), 'reload');
    await wait(() => js(`!!document.querySelector('#shelfmarks .bm-item .bm-ph.audio.has-cover')`), 'the cover');
    await wait(
      () =>
        js(
          `(document.querySelector('#preview').scrollTop=1e6,!!document.querySelector('#preview .page[data-name="${SONG}"] .mv-tile.audio>.mv-fname'))`,
        ),
      'the audio thumbnail',
    );
    // 页面里的几何工具：格子里各部分的矩形；两两不重叠。
    await js(`window.R=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height};};
      window.cell=(item,holder=item)=>{const q=s=>holder.querySelector(':scope>'+s);return {h:R(holder),strip:R(q('.mv-fname')),row:R(q('.bm-row')),
        name:R(q('.bm-row>.bm-name')),badge:R(q('.bm-row>.bm-type')),n:R(q('.ov-n')),mk:R(q('.bm-mk')),ren:R(item.querySelector('.bm-ren')),del:R(item.querySelector('.bm-del')),
        text:q('.mv-fname')?.textContent??null,label:q('.bm-row>.bm-name')?.textContent??null,strips:holder.querySelectorAll('.mv-strip').length,
        font:q('.mv-fname')&&getComputedStyle(q('.mv-fname')).font,bstyle:(b=>b&&[b.font,b.backgroundColor,b.color,b.borderRadius].join())(holder.querySelector('.bm-type')&&getComputedStyle(holder.querySelector('.bm-type'))),bg:q('.mv-fname')&&getComputedStyle(q('.mv-fname')).backgroundColor};};`);
    const thumb = await js(
      `(t=>({...cell(t),badge:R(t.querySelector(':scope>.bm-type'))}))(document.querySelector('#preview .page[data-name="${SONG}"] .mv-tile.audio'))`,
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
    // 一个媒体书签格子：文件名条在最底下、占满宽度，与缩略图的文件名条同样的文字与样式；其上一行左端书签名、右端类型角标（离右缘 inset），
    // 角标与缩略图的角标同一高度；各部分两两不重叠。
    function check(c, label, where, inset = 4) {
      near(c.strip.b, c.h.b, where + ' strip at the bottom');
      near(c.strip.l, c.h.l, where + ' strip spans the cell');
      near(c.strip.r, c.h.r, where + ' strip spans the cell');
      assert.equal(c.text.replace(/\s+/g, ' '), c.file, where + ' file name without the extension');
      assert.equal(c.font, thumb.font, where + ' strip font as in the thumbnail');
      assert.equal(c.bg, thumb.bg, where + ' strip background as in the thumbnail');
      assert.equal(c.strips, 1, where + ' only the file strip at the bottom');
      assert.equal(c.label, label, where + ' bookmark name');
      near(c.badge.b, c.h.b - 24, where + ' badge right above the strip (as in the thumbnail)');
      near(c.h.b - c.badge.b, thumb.h.b - thumb.badge.b, where + ' badge height as in the thumbnail');
      assert.equal(c.bstyle, thumb.bstyle, where + ' badge style as in the thumbnail');
      near(c.badge.r, c.h.r - inset, where + ' badge at the right end');
      near(c.name.b, c.badge.b, where + ' name on the badge line');
      near(c.name.l, c.h.l + inset, where + ' name at the left end');
      const parts = Object.entries({
        strip: c.strip,
        name: c.name,
        badge: c.badge,
        n: c.n,
        mk: c.mk,
        ren: c.ren,
        del: c.del,
      }).filter(([, r]) => r && r.w > 0);
      for (const [i, [k1, a]] of parts.entries())
        for (const [k2, b] of parts.slice(i + 1))
          assert.ok(apart(a, b), where + ': ' + k1 + ' and ' + k2 + ' do not overlap ' + JSON.stringify([a, b]));
    }
    const FILE = { s1: SONG.slice(0, -4), s2: SONG.slice(0, -4), c1: 'clip' }, // 书签的文件名条不带扩展名
      LABEL = { s1: 'Bookmark1', s2: 'A rather long bookmark name here', c1: 'Bookmark1' };
    async function checkList(root, holderSel, where, inset) {
      const cells = await js(
        `[...document.querySelectorAll('${root}')].filter(e=>['s1','s2','c1'].includes(e.dataset.id)).map(e=>({id:e.dataset.id,end:'end' in e.dataset,...cell(e,${holderSel})}))`,
      );
      assert.equal(cells.length, 4, where + ': three media bookmarks and one section end');
      for (const c of cells)
        check({ ...c, file: FILE[c.id] }, LABEL[c.id], where + ' ' + c.id + (c.end ? ' end' : ''), inset);
      // 名称过长时省略，不挤出角标。
      const long = cells.find((c) => c.id === 's2');
      assert.ok(long.name.r <= long.badge.l - 2, where + ' long name ends before the badge');
      return cells;
    }
    // 图片书签不变：改过名的在下沿有名称条，没改名的没有文字。
    async function images(root, holderSel, where) {
      const got = await js(
        `[...document.querySelectorAll('${root}')].filter(e=>['i1','i2'].includes(e.dataset.id)).map(e=>{const h=${holderSel},s=h.querySelector(':scope>.bm-name');
          return [e.dataset.id,s?.textContent??null,!!s&&Math.abs(s.getBoundingClientRect().bottom-h.getBoundingClientRect().bottom)<0.75,!!h.querySelector(':scope>.bm-row,:scope>.mv-fname')];})`,
      );
      assert.deepEqual(
        got,
        [
          ['i1', null, false, false],
          ['i2', 'Named', true, false],
        ],
        where + ': image bookmarks',
      );
    }

    // ==== 1. 书架书签栏（格子不窄于 106px，与全屏书签同样的边距）====
    await delay(300);
    await shot('marktiles-dock');
    await checkList('#shelfmarks .bm-item', `e.querySelector(':scope>.bm-thumb')`, 'dock');
    await images('#shelfmarks .bm-item', `e.querySelector(':scope>.bm-thumb')`, 'dock');
    assert.equal(
      await js(
        `getComputedStyle(document.querySelector('#shelfmarks .bm-item[data-id="s1"] .bm-row>.bm-type>.i')).display`,
      ),
      'block',
      'Dock cells (at least 106px) keep the type icon',
    );

    // ==== 2. 书签面板 + 就地改名 ====
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 560, y: 400, button: 'right', clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 560, y: 400, button: 'right', clickCount: 1 });
    await wait(() => js('!document.querySelector(".bm-panel").hidden'), 'the bookmark panel');
    await settle('.bm-panel');
    await shot('marktiles-panel');
    await checkList('.bm-panel .bm-item', `e.querySelector(':scope>.bm-thumb')`, 'panel', 3);
    await images('.bm-panel .bm-item', `e.querySelector(':scope>.bm-thumb')`, 'panel');
    await js(`document.querySelector('.bm-panel .bm-item[data-id="s1"] .bm-ren').click()`);
    await wait(() => js(`!!document.querySelector('.bm-panel .bm-item[data-id="s1"] .bm-edit')`), 'the rename box');
    const ed = await js(
      `(e=>({e:R(e.querySelector('.bm-edit')),...cell(e,e.querySelector(':scope>.bm-thumb'))}))(document.querySelector('.bm-panel .bm-item[data-id="s1"]'))`,
    );
    assert.ok(ed.e.t <= ed.row.t + 0.5 && ed.e.b >= ed.row.b - 0.5, 'The rename box covers the name line');
    near(ed.e.b, ed.strip.t, 'The rename box sits right above the file strip');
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
      const cells = await checkList('#shelfOverview .ov-mark', 'e', 'full-screen ' + mode, 4);
      await images('#shelfOverview .ov-mark', 'e', 'full-screen ' + mode);
      // 页码在书签名那一行之上。
      for (const c of cells) assert.ok(c.n.b <= c.name.t + 0.5, 'Page number above the name line (' + mode + ')');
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
    // 改名后原地更新书签名一行。
    await js(`document.querySelector('#shelfOverview .ov-mark[data-id="s1"] .bm-ren').click()`);
    await wait(
      () => js(`!!document.querySelector('#shelfOverview .ov-mark[data-id="s1"] .bm-edit')`),
      'rename in full screen',
    );
    await cdp('Input.insertText', { text: 'Chorus' });
    await key('Enter', { code: 'Enter' });
    await wait(
      () =>
        js(`document.querySelector('#shelfOverview .ov-mark[data-id="s1"] .bm-row>.bm-name')?.textContent==='Chorus'`),
      'renamed in place',
    );
    assert.equal(await js(`document.querySelectorAll('#shelfOverview .ov-mark[data-id="s1"] .mv-strip').length`), 1);
    await js('mvCtx.overview.shelfmarks.close()');
    await wait(() => js('!document.querySelector("#shelfOverview").open'), 'closed');

    // ==== 4. 设置封面（视频书签与图片书签） ====
    await js(`barTitle.click()`);
    await wait(() => js('shelf.open&&!!document.querySelector("#books .book .actions .more")'), 'the shelf');
    await js(
      `document.querySelector('#books .book .actions .more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='Set cover').click()`,
    );
    await wait(
      () => js(`document.querySelector('.cover-pick')?.open&&!!document.querySelector('.cover-pick .cp-item .bm-row')`),
      'cover pick',
    );
    await settle('.cover-pick');
    await shot('marktiles-coverpick');
    const cp = await js(`(e=>cell(e))(document.querySelector('.cover-pick .cp-item .bm-row').parentElement)`);
    check({ ...cp, file: 'clip' }, 'Bookmark1', 'cover pick', cp.h.w <= 110 ? 3 : 4);
    await js(`document.querySelector('.cover-pick').close()`);
    await js('shelf.close()');
    await wait(() => js('!shelf.open'), 'shelf closed');

    // ==== 5. 全屏缩略图：音频按封面图的比例（瀑布流），全图显示 / 填充不变 ====
    await js('reader.focus()');
    await key('v');
    await wait(() => js('document.querySelector("#overview")?.open'), 'full-screen thumbnails');
    await settle('#overview');
    // 按布局尺寸比较（选中项缩小的 transform 不算在内）。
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
    const sel0 = await js(`(n=>{n._keep=1;return R(n);})(document.querySelector('#overview .ov-item.sel'))`);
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
    const sel1 = await js(`(n=>n._keep===1&&R(n))(document.querySelector('#overview .ov-item.sel'))`);
    assert.ok(sel1, 'Selected cell kept');
    near(sel1.t, sel0.t, 'Selected cell does not jump');
    await js('mvCtx.overview.thumbs.close()');
    await wait(() => js('!document.querySelector("#overview").open'), 'closed');
    // 比例的规则：没有封面时是占位图的正方形；有封面时是封面图的比例（限制在 0.4 ~ 2.5）。
    assert.deepEqual(
      await js(`import('./src/media/art.mjs').then(async m=>{const u=(w,h)=>'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"/>');
        return [m.ART_RATIO,await m.artRatio({bookCover:async()=>null},{id:'none'}),m.knownRatio({id:'none'}),await m.artRatio({bookCover:async()=>u(400,100)},{id:'wide'}),
          await m.artRatio({bookCover:async()=>u(100,300)},{id:'tall'}),await m.artRatio({},{id:'bare'})];})`),
      [1, 1, 1, 0.4, 2.5, 1],
    );
    return 'media bookmark tiles lay out file name, name and badge like the thumbnail in the panel, dock, full screen (3 modes) and cover pick; audio follows the cover ratio in masonry';
  },
);
