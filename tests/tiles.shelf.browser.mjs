// 书架格子（shelf/card.mjs、actions.mjs、select.mjs、layout.mjs）与图片化列表规格的一致性测试：槽位象限、状态样式与组合（与共用件的参照格逐项比对）、
// 几何不变、节点预算、三档下的悬停按钮个数与「⋯」菜单、过期 / 缺卷的异常格、多选勾、悬停委托与滚动抑制、书详情框的接入、减少动态效果。
// 通用断言在 tests/tilecheck.mjs，数值在 core/tilespec.mjs；独立临时配置 + OPFS 里现场生成的「花哨」测试图，不读取任何真实数据。
// 观感自查：MV_SHOTS=<目录> 时存各状态的截图（tiles-shelf-*.png）。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';
import * as tc from './tilecheck.mjs';
import { GEOM, ACTIONS_MAX, BUDGET } from '../src/core/tilespec.mjs';

const PHOTO = 'Photo with a rather long title that keeps going and going';
const ICONS = ['#i-to-top', '#i-tag', '#i-archive', '#i-star', '#i-more'];

await browserTest({ name: 'tiles-shelf', media: true, lang: 'en-US', size: '1100,640' }, async (t) => {
  const { js, wait, delay, cdp, move, shot, settled } = t;
  await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
  await tc.install(t);
  // 书：几种「花哨」的封面（高频条纹、渐变、白、黑、与强调色同色的橙）、一本含音频的、一本将过期、一本缺卷，外加填充书让书架能滚动。
  await js(`(async()=>{
    const root=await (await navigator.storage.getDirectory()).getDirectoryHandle('lib',{create:true});
    const svg=(inner)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900">'+inner+'</svg>'],{type:'image/svg+xml'});
    const rect=c=>'<rect width="100%" height="100%" fill="'+c+'"/>';
    let stripes=rect('#fff');for(let x=0;x<600;x+=2)stripes+='<rect x="'+x+'" width="1" height="900" fill="#000"/>';
    const PIC={Stripes:stripes,Photo:'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fde68a"/><stop offset=".5" stop-color="#f97316"/><stop offset="1" stop-color="#1e3a8a"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>',White:rect('#fff'),Black:rect('#000'),Orange:rect('#ff7a59'),Gone:rect('#456'),Lost:rect('#654')};
    const make=async(name,inner,n,wav)=>{const d=await root.getDirectoryHandle(name,{create:true});for(let i=0;i<n;i++)await mvMedia.write(d,'p'+i+'.svg',svg(inner));if(wav)await mvMedia.write(d,'a.wav',mvMedia.wav({seconds:0.5}));};
    await make('Stripes',PIC.Stripes,3,true);await make(${JSON.stringify(PHOTO)},PIC.Photo,2);
    for(const n of ['White','Black','Orange','Gone','Lost'])await make(n,PIC[n],2);
    for(let i=1;i<=14;i++)await make('Fill '+String(i).padStart(2,'0'),rect('hsl('+i*47+',45%,40%)'),1);
    window.showDirectoryPicker=async()=>root;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  const records = () => js(`import('./src/core/store.mjs').then(({library})=>library('getAll'))`);
  await wait(async () => {
    const r = await records();
    return r.length === 21 && r.every((b) => b.fp?.thumb);
  }, '21 books with covers');
  const vm = (code) =>
    js(`(async()=>{const {books}=await import('./src/core/books.mjs');const {select}=await import('./src/reader/session.mjs');const ctx=window.mvCtx;
      const byTitle=s=>[...books.values()].find(b=>b.title===s);${code}})()`);
  // 数据：书签、评分、标签、读到的位置、虚拟书、过期（源都找不到）、缺卷（多一个找不到的源）。
  await vm(`const S=byTitle('Stripes'),P=byTitle(${JSON.stringify(PHOTO)}),W=byTitle('White'),G=byTitle('Gone'),L=byTitle('Lost');
    const bm=(id,p)=>({id,page:p.name,y:0.2,t:null,created:Date.now()});
    S.bookmarks=[bm('s1',S.pages[0]),bm('s2',S.pages[1])];S.rating=8.5;S.tags=['alpha','beta'];
    W.rating=3;W.bookmarks=[bm('w1',W.pages[0])];
    const {put}=await import('./src/core/prefs.mjs');put('pos:'+S.id,{name:S.pages[1].name,f:0});
    const mix=ctx.virtual.create({title:'Mix',items:[{book:S,page:S.pages[0]},{book:P,page:P.pages[0]}]});mix.rating=7;mix.bookmarks=[bm('m1',mix.pages[0])];
    for(const s of G.sources)s.missing=true;
    L.sources=[...L.sources,{key:'ghost',missing:true}];
    select(byTitle('Orange'));return 1`);
  await wait(() => js("bookTitle.textContent==='Orange'"), 'Orange is current');
  const ids = await vm('return Object.fromEntries([...books.values()].map(b=>[b.title,b.id]))');
  const sel = (title) => '#books .book[data-id="' + ids[title] + '"]';
  const q1 = (title) => JSON.stringify(sel(title));
  await js('barTitle.click()');
  await wait(() => js('shelf.open'), 'the shelf');
  await js('document.querySelector(\'[data-view="all"]\').click()');
  await wait(() => js("document.querySelectorAll('#books .book').length>=10"), 'cards');
  await js('mvCtx.drawShelf()');
  await delay(600);

  // 再点一次已激活的页签会关闭书架，所以只在要换的时候点。
  let view = 'all';
  const setView = async (v) => {
    if (v === view) return;
    await js(`document.querySelector('#views [data-view="${v}"]').click()`);
    view = v;
    await delay(500);
  };
  const tierNow = () => js("document.querySelector('#books .book').closest('[data-tier]').dataset.tier");
  // 把这张卡片滚到视窗中央（没挂载的先一页页往下找，到底回到顶部）。
  const show = async (title) => {
    for (let i = 0; i < 40; i++) {
      const r = await js(
        `(()=>{const c=document.querySelector(${q1(title)});if(c){c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect();return [r.left,r.top,r.width,r.height]}
          books.scrollTop=books.scrollTop+books.clientHeight*0.8>=books.scrollHeight-books.clientHeight?0:books.scrollTop+books.clientHeight*0.8;return null})()`,
      );
      if (r) return r;
      await delay(150);
    }
    throw Error('No card: ' + title);
  };
  // 真实鼠标移到卡片下半部（避开右上的按钮），等到它成为悬停的那一张。
  const hover = async (title) => {
    await show(title);
    await move(4, 4);
    await delay(250);
    const [l, tp, w, h] = await show(title);
    await move(l + w * 0.5, tp + h * 0.7);
    await wait(() => js(`document.querySelector(${q1(title)}).classList.contains('is-hot')`), 'hot ' + title);
    await delay(150);
  };
  const cls = async (title, rm, add) => {
    await show(title);
    return js(
      `(()=>{const e=document.querySelector(${q1(title)});e.classList.remove(...${JSON.stringify(rm)});e.classList.add(...${JSON.stringify(add)});return 1})()`,
    );
  };
  const STATES = ['is-hot', 'is-cur', 'is-picked', 'is-bad', 'is-load'];
  const icons = (title) =>
    js(
      `[...document.querySelector(${q1(title)}).querySelectorAll(':scope>.t-tr>*')].map(x=>x.querySelector('use')?.getAttribute('href')??'slot')`,
    );
  const hotCount = () => js("document.querySelectorAll('#books .book.is-hot').length");

  // 1. 静止状态（L 档）：BL 书签数与评分、BR 类型图标、pg 进度；没有「在读」胶囊、没有旧的遮罩 / 名称 / 角标；悬停层（名称条、按钮）不显示。
  assert.equal(await tierNow(), 'l', 'The window is wide enough for the L tier');
  await move(4, 4);
  await show('Stripes');
  await delay(300);
  let q = await tc.quadrants(t, sel('Stripes'), ['bl', 'br', 'pg']);
  assert.ok(q.bl.vis && q.br.vis && q.pg.vis, 'BL, BR and the progress bar show at rest');
  assert.ok(!q.nm?.vis && !q.tr?.vis, 'The name bar and the buttons show only on hover');
  assert.equal(
    await js(`document.querySelector(${q1('Stripes')}+' .t-bl').textContent`),
    '28.5',
    'Bookmark count, then the rating (L tier)',
  );
  assert.deepEqual(
    await js(
      `[...new Set([...document.querySelectorAll('#books .book>*')].map(x=>x.className.split(' ')[0]))].filter(c=>!/^(t-|bk$|el$)/.test(c)&&c!=='pick'&&c!=='cover'&&c!=='art')`,
    ),
    [],
    'Cards hold only kit slots (plus cover / pick): no pill, veil, flag or corner of the old design',
  );
  assert.ok(
    await js(`document.querySelector(${q1('Orange')}).classList.contains('is-cur')`),
    'The current book has the current state',
  );
  assert.ok(
    await js(
      "(()=>{const n=document.querySelectorAll('#books .book').length,tr=document.querySelectorAll('#books .book>.t-tr').length;return n>=8&&tr<=3})()",
    ),
    'The button layer is built on demand: only the hovered / selected cards have one',
  );
  await tc.nodeBudget(t, sel('Stripes'), BUDGET.full);
  await show('Mix');
  await tc.nodeBudget(t, sel('Mix'), BUDGET.full);
  await tc.quadrants(t, sel('Mix'), ['bl', 'br']);
  assert.ok(await js(`!!document.querySelector(${q1('Mix')}+' .t-br .virt-mark')`), 'The virtual-book mark is in BR');
  await shot('tiles-shelf-rest');

  // 2. 悬停（L 档）：白环 + 名称条两行（书名；「N 页 · 进度」）+ 右上五个按钮（置顶、编辑标签、移到书库、评分、更多），都在卡片里；同一时刻只有一张悬停、也只有它是选中的卡片。
  await hover('Stripes');
  await shot('tiles-shelf-hot-stripes');
  q = await tc.quadrants(t, sel('Stripes'), ['tr', 'bl', 'br', 'nm', 'pg']);
  assert.ok(q.tr.vis && q.nm.vis, 'The buttons and the name bar show on hover');
  await tc.noOverlap(t, sel('Stripes'));
  assert.equal(await hotCount(), 1, 'One hot card');
  assert.equal(
    await js(`document.querySelector(${q1('Stripes')}).classList.contains('active')`),
    true,
    'The hot card is the selected card',
  );
  const nm = await js(`document.querySelector(${q1('Stripes')}+' .t-nm').innerText`);
  assert.ok(
    /Stripes/.test(nm) && /4 pages/.test(nm) && /25%/.test(nm),
    'Two rows: title, then pages and progress: ' + JSON.stringify(nm),
  );
  assert.deepEqual(await icons('Stripes'), ICONS);
  const g =
    await js(`(()=>{const c=document.querySelector(${q1('Stripes')}).getBoundingClientRect(),l=[...document.querySelectorAll(${q1('Stripes')}+'>.t-tr>*')].map(x=>x.getBoundingClientRect());
    return {n:l.length,w:l.map(r=>Math.round(r.width)),h:l.map(r=>Math.round(r.height)),right:Math.round(c.right-l.at(-1).right),top:Math.round(l[0].top-c.top),gaps:l.slice(1).map((r,i)=>Math.round(r.left-l[i].right)),row:l.every(r=>r.top===l[0].top)}})()`);
  assert.deepEqual(
    g,
    {
      n: 5,
      w: Array(5).fill(GEOM.l.btn),
      h: Array(5).fill(GEOM.l.btn),
      right: GEOM.l.m,
      top: GEOM.l.m,
      gaps: Array(4).fill(4),
      row: true,
    },
    'Five 28px buttons, 6px from the corner, 4px apart, in one row',
  );
  // 悬停停留片刻弹出书详情框（标签、评分明细），在按钮上不弹。
  await wait(() => js("!!document.querySelector('.bp:popover-open')"), 'the book peek');
  assert.ok(
    await js(`document.querySelector('.bp .bp-tags').textContent.includes('alpha')`),
    'The peek lists the tags',
  );
  const [bx, by] = await js(
    `(()=>{const r=document.querySelector(${q1('Stripes')}+' .t-tr .more').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`,
  );
  await move(bx, by);
  await wait(() => js("!document.querySelector('.bp:popover-open')"), 'no peek on a button');
  // 移到另一张：只剩一张悬停。
  await hover('Black');
  assert.equal(await hotCount(), 1);
  assert.equal(await js(`document.querySelector(${q1('Stripes')}).classList.contains('is-hot')`), false);
  await shot('tiles-shelf-hot-black');

  assert.equal(await js('shelf.open'), true, 'shelf still open after step 2');
  // 3. 状态样式与参照格一致：同一套 token 的格子（共用件造的）与书架卡片在 hot / cur / picked 及组合、bad、load 下的环、提亮与罩层完全相同。
  await js(`(async()=>{const tk=await import('/src/ui/tilekit.mjs');const r=document.createElement('div');r.style.cssText='position:fixed;left:-3000px;top:0;width:200px';
    r.dataset.tier=document.querySelector('#books .book').closest('[data-tier]').dataset.tier;document.body.append(r);
    const el=tk.tileRoot(document.createElement('article'),{kind:'book',profile:'full'});el.id='refTile';el.style.cssText='position:relative;width:150px;height:210px';r.append(el);})()`);
  await move(4, 4);
  await delay(300);
  const COMBOS = [
    [],
    ['is-hot'],
    ['is-cur'],
    ['is-cur', 'is-hot'],
    ['is-picked'],
    ['is-picked', 'is-cur', 'is-hot'],
    ['is-bad'],
    ['is-load'],
  ];
  for (const c of COMBOS) {
    await cls('White', STATES, c);
    await js(
      `(()=>{const e=document.getElementById('refTile');e.classList.remove(...${JSON.stringify(STATES)});e.classList.add(...${JSON.stringify(c)});return 1})()`,
    );
    await settled();
    await tc.sameStyle(t, { sel: sel('White') }, { sel: '#refTile' }, [
      'ring',
      'lift',
      'tint',
      'opacity',
      'tintOpacity',
    ]);
  }
  // 几何不变：状态不改变卡片与邻居的位置和大小，也不缩放。
  await cls('White', STATES, []);
  for (const c of [['is-hot'], ['is-cur'], ['is-picked'], ['is-bad'], ['is-load'], ['is-hot', 'is-cur', 'is-picked']])
    await tc.geometry(
      t,
      sel('White'),
      `document.querySelector(${q1('White')}).classList.add(...${JSON.stringify(c)})`,
      [sel('Black')],
    );
  await cls('White', STATES, []);
  // 减少动态效果：各层过渡为 0。
  await tc.reducedMotion(t, sel('White'), `document.querySelector(${q1('White')}).classList.toggle('is-hot')`);
  await cls('White', STATES, []);

  assert.equal(await js('shelf.open'), true, 'shelf still open after step 3');
  // 4. 异常：过期的书（Gone）与缺卷的书（Lost）静止时右上是异常标记（--warn），悬停时让位给按钮；名称条的第二行是异常说明。
  await move(4, 4);
  for (const [title, v] of [
    ['Lost', 'all'],
    ['Gone', 'expired'],
  ]) {
    await setView(v);
    await show(title);
    await delay(200);
    const warn =
      await js(`(()=>{const c=document.querySelector(${q1(title)}),w=c.querySelector(':scope>.t-warn');if(!w)return null;const r=w.getBoundingClientRect(),b=c.getBoundingClientRect();
      return {bad:c.classList.contains('is-bad'),label:w.getAttribute('aria-label')||w.title,right:r.left+r.width/2>b.left+b.width/2,top:r.top+r.height/2<b.top+b.height/2,shown:__tc.shown(w),dbg:[r.left,r.top,r.width,r.height,b.left,b.top,b.width,b.height,getComputedStyle(w).opacity,getComputedStyle(w).visibility,getComputedStyle(w).display,c.className,c.style.cssText,c.isConnected,c.parentElement?.className,getComputedStyle(c).display,c.parentElement?.getBoundingClientRect().height,shelf.open,innerWidth+'x'+innerHeight,document.getElementById('books').getBoundingClientRect().height,document.querySelector('.bp:popover-open')?1:0].join('|')}})()`);
    assert.ok(
      warn && warn.bad && warn.label && warn.right && warn.top && warn.shown,
      title + ' has the warning mark in TR: ' + JSON.stringify(warn),
    );
    await shot('tiles-shelf-bad-' + title.toLowerCase());
    await hover(title);
    await shot('tiles-shelf-bad-' + title.toLowerCase() + '-hot');
    assert.equal(
      await js(`__tc.shown(document.querySelector(${q1(title)}+'>.t-warn'))`),
      false,
      'The warning mark gives way to the buttons',
    );
    assert.deepEqual(
      await icons(title),
      ['#i-to-top', '#i-link', title === 'Gone' ? 'slot' : '#i-archive', '#i-star', '#i-more'],
      title + ' buttons keep the same positions',
    );
    assert.match(
      await js(`document.querySelector(${q1(title)}+' .t-nm').innerText`),
      title === 'Gone' ? /expired|Expired|not found|missing/i : /1|volume|missing/i,
    );
  }
  await setView('all');

  // 5. 多选：右键选中（TL 打勾圆标 + 蓝罩，没有环）；与当前、悬停叠加时三种标记各在自己的层上。
  const rclick = async (title) => {
    await hover(title);
    const [l, tp, w, h] = await show(title);
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', {
        type,
        button: 'right',
        buttons: 2,
        clickCount: 1,
        x: l + w * 0.5,
        y: tp + h * 0.7,
      });
    await delay(300);
  };
  await rclick('White');
  q = await tc.quadrants(t, sel('White'), ['tl']);
  assert.ok(q.tl.vis, 'The tick shows in TL');
  assert.equal(
    await js(
      `(()=>{const c=document.querySelector(${q1('White')}),s=getComputedStyle(c.querySelector(':scope>.t-tick'));return [s.backgroundColor,getComputedStyle(c,'::before').opacity]})()`,
    ).then((x) => x.join()),
    'rgb(47, 125, 255),1',
    'A blue tick and a blue tint',
  );
  await shot('tiles-shelf-picked-hot-white');
  await rclick('Orange');
  await tc.quadrants(t, sel('Orange'), ['tl']);
  assert.equal(
    await js(`document.querySelector(${q1('Orange')}).className.match(/is-(hot|cur|picked)/g).sort().join()`),
    'is-cur,is-hot,is-picked',
  );
  await shot('tiles-shelf-picked-cur-hot-orange');
  await move(4, 4);
  await delay(400);
  await shot('tiles-shelf-picked-cur-orange');
  await rclick('White');
  await rclick('Orange');
  assert.equal(
    await js("document.querySelectorAll('#books .book.is-picked').length"),
    0,
    'Right-click again deselects',
  );

  // 6. 悬停委托：不监听 pointermove，不给卡片挂监听器；滚动中悬停不跟着在指针下滑过的卡片跑，停下后回到指针所在的那一张。
  await js(
    `(()=>{window.__added=[];const o=EventTarget.prototype.addEventListener;EventTarget.prototype.addEventListener=function(t,...a){__added.push([t,this instanceof Element&&!!this.closest('.book')]);return o.call(this,t,...a)};})()`,
  );
  await hover('Fill 05');
  const [px, py] = await js(
    `(()=>{const c=document.querySelector('#books .book.is-hot').getBoundingClientRect();return [c.left+c.width/2,c.top+c.height*0.7]})()`,
  );
  await js(
    `(()=>{window.__flips=0;new MutationObserver(ms=>{for(const m of ms)if(m.target.classList.contains('is-hot')&&!(m.oldValue||'').includes('is-hot'))__flips++}).observe(document.getElementById('books'),{subtree:true,attributes:true,attributeFilter:['class'],attributeOldValue:true})})()`,
  );
  for (let i = 0; i < 6; i++) {
    await js('books.scrollTop+=90');
    await delay(20);
  }
  assert.equal(
    await js('__flips'),
    0,
    'The hot card does not follow the cards sliding under a still pointer while scrolling',
  );
  await delay(500);
  const under = await js(`document.elementFromPoint(${px},${py})?.closest('.book')?.dataset.id`);
  assert.equal(
    await js("document.querySelector('#books .book.is-hot')?.dataset.id"),
    under,
    'After the scroll settles, hot is the card under the pointer',
  );
  await js('mvCtx.drawShelf()');
  await js('books.scrollTop=0');
  await delay(400);
  const added = await js('__added');
  assert.ok(!added.some(([type]) => type === 'pointermove'), 'No pointermove listener');
  assert.ok(!added.some(([, inCard]) => inCard), 'Redrawing and scrolling add no listeners to cards');

  // 7. 三档：窗口变窄时卡片档位降低，悬停按钮个数不超过该档上限，放不下的收进「⋯」菜单（评分、置顶、标签、移到书库一个不少）；都在卡片里。
  const seen = new Set();
  for (const width of [1100, 360, 300, 220]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: 640, deviceScaleFactor: 1, mobile: false });
    await delay(700);
    const tier = await tierNow();
    seen.add(tier);
    await hover('Stripes');
    const ic = await icons('Stripes');
    assert.ok(
      ic.length <= ACTIONS_MAX[tier],
      width + 'px ' + tier + ': at most ' + ACTIONS_MAX[tier] + ' buttons, got ' + ic.join(),
    );
    assert.equal(ic.at(-1), '#i-more', 'The last button is "more"');
    const inside = await js(
      `(()=>{const c=document.querySelector(${q1('Stripes')}).getBoundingClientRect();return [...document.querySelectorAll(${q1('Stripes')}+'>.t-tr>*')].every(x=>{const r=x.getBoundingClientRect();return r.left>=c.left-.5&&r.right<=c.right+.5&&r.top>=c.top-.5&&r.width<=${GEOM[tier].btn}+.5})})()`,
    );
    assert.ok(inside, width + 'px: buttons stay inside the card');
    // 书名条只在 L 档（M、S 档的书名在读屏名称与书详情框里）；评分角标只在 L 档。
    assert.equal(
      await js(
        `(()=>{const c=document.querySelector(${q1('Stripes')}),nm=c.querySelector(':scope>.t-nm'),r=c.querySelector(':scope>.t-bl>.t-min-l');return (!!nm&&__tc.shown(nm))||(!!r&&__tc.shown(r))})()`,
      ),
      tier === 'l',
      tier + ': name bar and rating only in the L tier',
    );
    const menu = await js(
      `(()=>{document.querySelector(${q1('Stripes')}+' .t-tr .more').click();return [...cardMenu.querySelectorAll('[role=menuitem] use')].map(u=>u.getAttribute('href'))})()`,
    );
    const all = new Set([...ic, ...menu]);
    for (const need of ['#i-to-top', '#i-tag', '#i-archive', '#i-star'])
      assert.ok(all.has(need), width + 'px ' + tier + ': ' + need + ' is a button or a menu item');
    await js('cardMenu.hidePopover()');
    await tc.nodeBudget(t, sel('Stripes'), BUDGET.full);
    await tc.noOverlap(t, sel('Stripes'));
    await shot('tiles-shelf-tier-' + width);
  }
  await cdp('Emulation.clearDeviceMetricsOverride');
  assert.deepEqual([...seen].sort().join(), 'l,m,s', 'All three tiers were exercised');
});
