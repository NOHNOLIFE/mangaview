// 书签格（图片化列表的格子，{HiBako_H}/pwa/docs/guide/ui/tile-ui.md）在各书签列表里的一致性（端到端，独立临时配置 + OPFS 里现场生成的测试图、音频、视频，不读用户的书库或浏览器配置）：
// 书架书签栏、书签面板（3 列）、全屏书架书签、设置封面、折叠块：槽位象限与不相交、节点预算、档位、名称条的主名规则（默认名不显示）、
// hot / cur 环（同样式、不缩放、几何不变）、全屏书签的 cur（最近书签）、改名 / 删除按钮在 TR（图标悬停时才画）、异常（页不存在）、用户跳转时的闪一次、减少动态效果。
// 数值与规则只写在 core/tilespec.ts 与 tests/tilecheck.mjs，这里不再重复。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';
import * as tc from './tilecheck.mjs';
import { BUDGET, tierOf } from '../src/core/tilespec.ts';

await browserTest({ name: 'tiles.marks', media: true, lang: 'en-US', size: '1100,900' }, async (t) => {
  const { js, wait, delay, shot, cdp, key } = t;
  await tc.install(t);
  const q = (s) => JSON.stringify(s);
  await js(
    "localStorage.setItem('mv2:preview','true');localStorage.setItem('mv2:shelfmarks','true');localStorage.setItem('mv2:focusMode','false');",
  );
  await cdp('Page.reload');
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  // 截图用的「花哨」图：高频条纹 / 棋盘 + 白块，状态环、角标与名称条在上面也要一眼看清。
  const svg = (i, w, h) =>
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    w +
    '" height="' +
    h +
    '"><defs><pattern id="p" width="' +
    (i % 2 ? 2 : 8) +
    '" height="' +
    (i % 2 ? 2 : 8) +
    '" patternUnits="userSpaceOnUse"><rect width="100%" height="100%" fill="#fff"/><rect width="' +
    (i % 2 ? 1 : 4) +
    '" height="' +
    (i % 2 ? 2 : 4) +
    '" fill="#000"/></pattern></defs><rect width="100%" height="100%" fill="url(#p)"/><rect width="100%" height="25%" y="75%" fill="hsl(' +
    i * 47 +
    ',60%,50%)"/><text x="50%" y="55%" font-size="200" text-anchor="middle" fill="white" stroke="black" font-family="sans-serif">' +
    i +
    '</text></svg>';
  const pics = [
    ['00.svg', svg(0, 1600, 900)],
    ...Array.from({ length: 5 }, (_, i) => ['0' + (i + 1) + '.svg', svg(i + 1, 800, 1120)]),
  ];
  const SONG = 'a long song file name for testing.wav';
  await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('TilesMarks',{create:true});
    for(const [name,body] of ${JSON.stringify(pics)})await mvMedia.write(dir,name,new Blob([body],{type:'image/svg+xml'}));
    await mvMedia.write(dir,${JSON.stringify(SONG)},mvMedia.wav({seconds:10}));
    await mvMedia.write(dir,'clip.webm',await mvMedia.webm({seconds:2.5,width:320,height:180}));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(
    () => js('document.querySelector(\'#reader [data-name="01.svg"] img\')?.naturalHeight===1120'),
    'the book',
  );
  // 书签：音频（没改名 / 改过名）、视频、图片（没改名 / 改过名）、页已不存在的一个（gone）；自定义封面用 i1。
  await js(`import('./src/core/store.ts').then(async({storage})=>{const b=(await storage().books.getAll()).find(b=>b.title==='TilesMarks');b.bookmarks=[
    {id:'s1',page:${JSON.stringify(SONG)},t:2,created:2,name:'Bookmark1'},
    {id:'s2',page:${JSON.stringify(SONG)},t:5,created:2,name:'A rather long bookmark name here',named:true},
    {id:'c1',page:'clip.webm',t:1,created:2,name:'Bookmark1'},
    {id:'i1',page:'01.svg',f:0.5,created:1},{id:'i2',page:'02.svg',f:0.5,created:1,name:'Named',named:true},
    {id:'i3',page:'03.svg',f:0.5,created:1},{id:'i4',page:'04.svg',f:0.5,created:1},{id:'g1',page:'gone.svg',f:0.5,created:1}];
    b.customCover={bm:'i1',r:1.4,at:1};await storage().books.put(b);})`);
  await cdp('Page.reload');
  await wait(() => js("bookTitle.textContent==='TilesMarks'&&!!document.querySelector('#reader .page')"), 'reload');
  await tc.install(t);
  await wait(
    () =>
      js(
        "!!document.querySelector('#shelfmarks .bm-item .bm-ph.audio.has-cover')&&document.querySelectorAll('#shelfmarks .bm-item').length===8",
      ),
    'the dock',
  );
  const mid = (sel) =>
    js(
      '(r=>({x:(r.left+r.right)/2,y:(r.top+r.bottom)/2}))(document.querySelector(' +
        q(sel) +
        ').getBoundingClientRect())',
    );
  const move = (p) => cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  const attr = (sel, a) => js('document.querySelector(' + q(sel) + ')?.getAttribute(' + q(a) + ')');

  // ==== 1. 书架书签栏（lite）====
  const D = (id) => '#shelfmarks .bm-item[data-id="' + id + '"]';
  await delay(300);
  await js('mvCtx.view.jump({i:2,f:0.5})');
  await wait(
    () => js("document.querySelector('#shelfmarks .bm-item.is-cur')?.dataset.id==='i2'"),
    'cur follows the reading position',
  );
  await tc.quadrants(t, D('s1'), ['tr', 'br', 'nm']);
  await tc.quadrants(t, D('i2'), ['tr', 'nm']);
  await tc.nodeBudget(t, D('s1'), BUDGET.lite);
  await tc.nodeBudget(t, D('i2'), BUDGET.lite);
  await tc.nodeBudget(t, D('i1'), BUDGET.lite);
  const dockTier = await attr('#shelfmarks .sm-list', 'data-tier');
  const dockW = await js('document.querySelector(' + q(D('i1')) + ').offsetWidth');
  assert.equal(dockTier, tierOf(dockW, dockTier), 'The dock tier follows the cell width: ' + [dockTier, dockW]);
  // 名称条的主名：没改名的图片没有；改名的图片是书签名（带书签图标）；没改名的媒体是文件名；改名的媒体是书签名。
  const bars = await js(
    "Object.fromEntries([...document.querySelectorAll('#shelfmarks .bm-item')].map(e=>[e.dataset.id,[e.querySelector(':scope>.t-nm')?.textContent??null,!!e.querySelector(':scope>.t-nm>svg')]]))",
  );
  assert.deepEqual(bars, {
    i1: [null, false],
    i2: ['Named', true],
    i3: [null, false],
    i4: [null, false],
    g1: [null, false],
    s1: [SONG.slice(0, -4), false],
    s2: ['A rather long bookmark name here', true],
    c1: ['clip', false],
  });
  // 页不存在：bad（异常标记 + 灰化），不是旧的 .gone 样式。
  assert.deepEqual(
    await js(
      "(e=>[e.classList.contains('is-bad'),!!e.querySelector(':scope>.t-warn'),e.classList.contains('gone')])(document.querySelector(" +
        q(D('g1')) +
        '))',
    ),
    [true, true, true],
  );
  // 改名 / 删除在 TR；图标悬停（聚焦）时才画。
  assert.equal(
    await js('document.querySelector(' + q(D('i3')) + ").querySelectorAll(':scope>.t-tr>button').length"),
    2,
  );
  assert.equal(
    await js('document.querySelector(' + q(D('i3')) + ").querySelectorAll('svg').length"),
    0,
    'No icons before the first hover',
  );
  const p3 = await mid(D('i3'));
  await move(p3);
  await wait(() => js('document.querySelector(' + q(D('i3')) + ").classList.contains('is-hot')"), 'hot');
  assert.equal(
    await js('document.querySelector(' + q(D('i3')) + ").querySelectorAll(':scope>.t-tr>button>svg').length"),
    2,
    'Icons drawn on the first hover',
  );
  assert.equal(await js("document.querySelectorAll('#shelfmarks .is-hot').length"), 1, 'One hot tile');
  await tc.noOverlap(t, D('i3'));
  await shot('tiles-marks-dock');
  // cur 与 hot 的环不缩放、几何不变。
  const cur = await js("document.querySelector('#shelfmarks .bm-item.is-cur')?.dataset.id");
  assert.ok(cur, 'The nearest bookmark is cur in the dock');
  assert.equal(await attr('#shelfmarks .bm-item.is-cur', 'aria-current'), 'location');
  await tc.geometry(t, D('i4'), 'document.querySelector(' + q(D('i4')) + ").classList.add('is-hot')", [
    D('i3'),
    D('i2'),
  ]);
  await js('document.querySelector(' + q(D('i4')) + ").classList.remove('is-hot')");

  // ==== 2. 书签面板（3 列、lite）====
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: 560, y: 400, button: 'right', clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 560, y: 400, button: 'right', clickCount: 1 });
  await wait(() => js('!document.querySelector(".bm-panel").hidden'), 'the bookmark panel');
  await wait(
    () =>
      js(
        "(d=>!!d&&d.getAnimations({subtree:true}).every(a=>a.playState!=='running'))(document.querySelector('.bm-panel'))",
      ),
    'panel animations',
  );
  const P = (id) => '.bm-panel .bm-item[data-id="' + id + '"]';
  const tops = await js(
    "[...document.querySelectorAll('.bm-panel .bm-item')].slice(0,4).map(e=>Math.round(e.getBoundingClientRect().top))",
  );
  assert.ok(tops[0] === tops[1] && tops[1] === tops[2] && tops[3] > tops[2], 'Three columns: ' + tops);
  const panelW = await js("document.querySelector('.bm-panel .bm-item').offsetWidth");
  const panelTier = await attr('.bm-panel .bm-grid', 'data-tier');
  assert.equal(panelTier, tierOf(panelW, panelTier), 'The panel tier follows the cell width: ' + [panelTier, panelW]);
  assert.equal(panelTier, 'm', 'Three columns land in the M tier');
  await tc.quadrants(t, P('s1'), ['tr', 'br', 'nm']);
  await tc.nodeBudget(t, P('s1'), BUDGET.lite);
  assert.equal(await js("document.querySelectorAll('.bm-panel .is-cur').length"), 1, 'One cur tile');
  // hot / cur 环：同样式（与全屏书签、设置封面比，后面）；这里 cur 是强调色环。
  assert.match(
    (await tc.ringStyle(t, '.bm-panel .bm-item.is-cur')).ring,
    /rgb\(255, 122, 89\)/,
    'cur ring is the accent',
  );
  await tc.geometry(t, P('i4'), 'document.querySelector(' + q(P('i4')) + ").classList.add('is-hot')", [
    P('i3'),
    P('s1'),
  ]);
  await js('document.querySelector(' + q(P('i4')) + ").classList.remove('is-hot')");
  const hotStyle = {};
  await move(await mid(P('i3')));
  await wait(() => js('document.querySelector(' + q(P('i3')) + ").classList.contains('is-hot')"), 'panel hot');
  hotStyle.panel = await tc.ringStyle(t, P('i3'));
  assert.match(hotStyle.panel.ring, /rgb\(255, 255, 255\)|rgba\(255, 255, 255/, 'hot ring is white');
  await shot('tiles-marks-panel');
  // 减少动态效果：切换 hot 不产生动画。
  await tc.reducedMotion(t, P('i3'), 'document.querySelector(' + q(P('i2')) + ").classList.toggle('is-hot')");
  await key('Escape');
  await wait(() => js('document.querySelector(".bm-panel").hidden'), 'panel closed');

  // ==== 3. 用户跳转时 cur 闪一次；被动跟随不闪 ====
  assert.equal(await tc.flashes(t), 0, 'No flash on mount');
  const target = D('i4');
  assert.notEqual(await attr(target, 'data-id'), cur);
  await move(await mid(target));
  await cdp('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...(await mid(target)),
    button: 'left',
    clickCount: 1,
  });
  await cdp('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...(await mid(target)),
    button: 'left',
    clickCount: 1,
  });
  await wait(async () => (await tc.flashes(t)) > 0, 'the cur ring flashes after a jump');
  await wait(
    () => js("document.querySelector('#shelfmarks .bm-item.is-cur')?.dataset.id==='i4'"),
    'cur moved to the target',
  );
  assert.equal(await js("document.querySelectorAll('#shelfmarks .is-cur').length"), 1);

  // ==== 4. 折叠块（图片模式：音频与视频的书签合成折叠块）====
  await js("mvCtx.transport.setMode('comic')");
  await wait(() => js("!!document.querySelector('#shelfmarks .bm-fold')"), 'a fold tile in the dock');
  const F = '#shelfmarks .bm-fold';
  assert.deepEqual(
    await js("(e=>[e.classList.contains('tile'),e.dataset.kind])(document.querySelector(" + q(F) + '))'),
    [true, 'fold'],
  );
  await tc.nodeBudget(t, F, BUDGET.lite);
  await move(await mid(F));
  await wait(() => js('document.querySelector(' + q(F) + ").classList.contains('is-hot')"), 'fold hot');
  await tc.geometry(t, F, 'document.querySelector(' + q(F) + ").classList.add('is-cur')", [D('i3')]);
  await js('document.querySelector(' + q(F) + ").classList.remove('is-cur')");
  await js("mvCtx.transport.setMode('mixed')").catch(() => {});
  await move({ x: 600, y: 600 });

  // ==== 5. 全屏书架书签（full）：cur = 打开时的最近书签；选中 = hot ====
  await js('reader.focus()');
  await key('c');
  await wait(() => js('document.querySelector("#shelfOverview")?.open'), 'full-screen bookmarks');
  await wait(
    () =>
      js(
        "(d=>!!d&&d.getAnimations({subtree:true}).every(a=>a.playState!=='running'))(document.querySelector('#shelfOverview'))",
      ),
    'overview animations',
  );
  const O = (id) => '#shelfOverview .ov-mark[data-id="' + id + '"]';
  assert.equal(
    await js("document.querySelectorAll('#shelfOverview .ov-mark.is-cur').length"),
    1,
    'One cur tile in full screen',
  );
  assert.equal(await attr('#shelfOverview .ov-mark.is-cur', 'aria-current'), 'location');
  assert.equal(
    await js("document.querySelector('#shelfOverview .ov-mark.is-cur').dataset.id"),
    'i4',
    'cur is the nearest bookmark (the last jump)',
  );
  assert.equal(
    await js("document.querySelectorAll('#shelfOverview .ov-mark.is-hot').length"),
    1,
    'The selected tile is the hot one',
  );
  assert.equal(await js("document.querySelector('#shelfOverview .ov-mark.sel').classList.contains('is-hot')"), true);
  const ovTier = await attr('#shelfOverview .ov-marks', 'data-tier');
  const ovW = await js("document.querySelector('#shelfOverview .ov-mark').offsetWidth");
  assert.equal(ovTier, tierOf(ovW, ovTier), 'The full-screen tier follows the cell width: ' + [ovTier, ovW]);
  await tc.quadrants(t, O('s1'), ['tr', 'bl', 'br', 'nm']);
  await tc.nodeBudget(t, O('s1'), BUDGET.full);
  await tc.nodeBudget(t, O('i2'), BUDGET.full);
  assert.equal(
    await js('document.querySelectorAll(' + q(O('i2') + ' > .t-tr > button') + ').length'),
    1,
    'Only the rename button in full screen',
  );
  // 悬停 / 选中：不缩放，几何不变，环与书签栏的同样式。
  await move(await mid(O('i3')));
  await wait(() => js('document.querySelector(' + q(O('i3')) + ").classList.contains('sel')"), 'selected');
  await tc.noOverlap(t, O('i3'));
  hotStyle.ov = await tc.ringStyle(t, O('i3'));
  assert.equal(hotStyle.ov.ring, hotStyle.panel.ring, 'Same hot ring as the panel');
  assert.equal(hotStyle.ov.tf, 'none', 'The selected tile is not scaled');
  assert.equal(await js('getComputedStyle(document.querySelector(' + q(O('i3')) + ')).transform'), 'none');
  await wait(
    async () =>
      (await js('getComputedStyle(document.querySelector(' + q(O('i3') + ' > .t-bl > .t-idx') + ')).opacity')) === '1',
    'The page number shows on the hot tile',
  );
  await shot('tiles-marks-fullscreen');
  await js('mvCtx.overview.shelfmarks.close()');
  await wait(() => js('!document.querySelector("#shelfOverview").open'), 'closed');

  // ==== 6. 设置封面（full）：cur = 当前封面所用的书签 ====
  await js('barTitle.click()');
  await wait(() => js('shelf.open&&!!document.querySelector("#books .book .actions .more")'), 'the shelf');
  await js(
    "document.querySelector('#books .book .actions .more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='Set cover').click()",
  );
  await wait(
    () =>
      js("document.querySelector('.cover-pick')?.open&&document.querySelectorAll('.cover-pick .cp-item').length>=5"),
    'cover pick',
  );
  await delay(300);
  const C = '.cover-pick .cp-item';
  assert.equal(
    await js("document.querySelectorAll('.cover-pick .cp-item.is-cur').length"),
    1,
    'The current cover bookmark is cur',
  );
  assert.equal(await attr('.cover-pick .cp-item.is-cur', 'aria-current'), 'true');
  assert.equal(await js("document.querySelector('.cover-pick .cp-item').classList.contains('tile')"), true);
  assert.equal(
    await js("document.querySelectorAll('.cover-pick .cp-item > .t-tr').length"),
    0,
    'No hover buttons in the cover picker',
  );
  const cpTier = await attr('.cover-pick .cp-grid', 'data-tier');
  const cpW = await js("document.querySelector('.cover-pick .cp-item').offsetWidth");
  assert.equal(cpTier, tierOf(cpW, cpTier), 'The picker tier follows the cell width: ' + [cpTier, cpW]);
  await tc.nodeBudget(t, C, BUDGET.full);
  await move(await mid(C + ':nth-child(2)'));
  await wait(
    () => js("document.querySelector('.cover-pick .cp-item:nth-child(2)').classList.contains('is-hot')"),
    'cover hot',
  );
  hotStyle.cp = await tc.ringStyle(t, C + ':nth-child(2)');
  assert.equal(hotStyle.cp.ring, hotStyle.panel.ring, 'Same hot ring in the cover picker');
  await shot('tiles-marks-coverpick');
  await js("document.querySelector('.cover-pick').close()");
  await js('shelf.close()');
  await wait(() => js('!shelf.open'), 'shelf closed');
  return 'bookmark tiles share the tile kit in the dock, panel (3 columns), full screen, cover picker and fold tiles: slots, budgets, tiers, name bar rule, hot / cur rings, flash on jump';
});
