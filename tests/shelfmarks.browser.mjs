// 书架书签与单列工具栏端到端测试：独立临时配置 + OPFS 测试图，不读取用户的书库或浏览器配置。
import assert from 'node:assert/strict';
import { openBrowser, answerConfirm, dwell } from './harness.mjs';
import { BAR_H, BAR_GAP } from '../src/reader/limits.ts';

const t = await openBrowser({ name: 'shelfmarks', lang: 'en-US' });
const { cdp, js, wait, delay, shot, origin } = t;
try {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  // 默认不常驻（缩略图栏同样默认不常驻）。
  assert.equal(
    await js(
      `document.getElementById('shelfmarks').hidden&&!document.body.classList.contains('shelfmarks')&&!document.body.classList.contains('docked')`,
    ),
    true,
    'Not pinned by default',
  );
  // 两本 10 页的书：Alpha、Beta（书架顺序按书名）。图与默认尺寸 800×1120 相同，便于按像素换算位置。
  async function book(name, first) {
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('${name}',{create:true});
      for(let i=0;i<10;i++){const out=await (await dir.getFileHandle(i+'.svg',{create:true})).createWritable();
        await out.write('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="hsl('+i*47+',55%,38%)"/></svg>');await out.close();}
      window.showDirectoryPicker=async()=>dir;document.querySelector('${first ? '#empty' : '#bar'} [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() =>
      js(
        `bookTitle.textContent==='${name}'&&document.querySelector('#reader [data-name="0.svg"] img')?.naturalHeight===1120`,
      ),
    );
    await js('reader.focus()');
  }
  const ph = () => js('reader.clientWidth*1.4'),
    H = () => js('reader.clientHeight');
  const Z = BAR_H + 2 * BAR_GAP; // 首页之前、末页之后的保险区（reader/view.ts 的 ZONE_H）
  const goto = async (n, f) => js(`reader.scrollTop=${Z + (n + f) * (await ph()) - (await H()) / 2}`);
  // 正文变宽 / 变窄后，ResizeObserver 才按新宽度重排（保持屏幕中央的页）；在那之前按新宽度换算的滚动位置会落到旧布局的别的页上。
  // 等 n 页正文的总高度与当前宽度一致，再按像素滚动。
  const laid = (n) =>
    wait(
      async () =>
        Math.abs((await js('parseFloat(reader.firstElementChild.style.height)')) - n * (await ph()) - 2 * Z) < 1,
    );
  const center = async () => {
    await js(
      'new Promise(r=>{let last=-1,n=0,k=0;const f=()=>{const t=reader.scrollTop;if(t===last){if(++n>=3)return r();}else n=0;last=t;if(++k>90)return r();requestAnimationFrame(f);};f();})',
    ); // 跳转是滑过去的（ctx.motion）：等停稳
    const p = await ph();
    return js(
      `(()=>{const c=Math.round((reader.scrollTop-${Z}+reader.clientHeight/2)/${p}*100)/100;return [bookTitle.textContent,Math.floor(c),+(c-Math.floor(c)).toFixed(2)];})()`,
    );
  };
  // 提示几秒后就消失，而跳转要滑一阵、等停稳才断言：页面里记下出现过的提示文字（每次按键前清空），断言看这份记录，不看此刻的文字。
  // （页面重新载入后记录消失，每次按键前确认一次。）
  const watch = () =>
    js(
      `window.said?said.length=0:(window.said=[],new MutationObserver(()=>{const t=notice.textContent;if(t&&said.at(-1)!==t)said.push(t);}).observe(notice,{childList:true,characterData:true,subtree:true}))`,
    );
  const said = (what, note = 'the notice "' + what + '"') =>
    wait(() => js(`said.includes(${JSON.stringify(what)})`), note);
  const codes = { f: ['KeyF', 70, 'f'], F: ['KeyF', 70, 'F'] };
  async function key(name, type, shift) {
    const [code, vk, t] = codes[name];
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: name,
      code,
      windowsVirtualKeyCode: vk,
      ...(shift ? { modifiers: 8 } : {}),
      ...(type === 'keyDown' ? { text: t } : {}),
    });
  }
  const tap = async (shift = false) => {
    const k = shift ? 'F' : 'f';
    await watch();
    await key(k, 'keyDown', shift);
    await delay(40);
    await key(k, 'keyUp', shift);
  };
  // 长按满时间才保存书签，定时器在机器忙时会晚：按着等到书签真的存下（总数加一）再松开，不按固定的 700 ms。
  const hold = async () => {
    const before = await count();
    await key('f', 'keyDown');
    await wait(async () => (await count()) > before, 'the long press saves a bookmark');
    await key('f', 'keyUp');
  };
  const count = () =>
    js('JSON.parse(localStorage.getItem("mv2:last"))').then((id) =>
      js(
        `import('./src/core/store.ts').then(async({storage})=>(await storage().books.getAll()).reduce((n,b)=>n+b.bookmarks.length,0))`,
      ),
    );
  const mouse = (type, x, y, button = 'none') =>
    cdp('Input.dispatchMouseEvent', { type, x, y, button, clickCount: button === 'none' ? 0 : 1 });
  const click = async (x, y) => {
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, 'left');
    await mouse('mouseReleased', x, y, 'left');
  };
  const box = (sel) =>
    js(
      `(()=>{const r=document.querySelector('${sel}').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};})()`,
    );

  await book('Alpha', true);
  await goto(2, 0.5);
  await hold();
  await wait(async () => (await count()) === 1);
  await goto(6, 0.5);
  await hold();
  await wait(async () => (await count()) === 2);
  await book('Beta', false);
  await goto(3, 0.5);
  await hold();
  await wait(async () => (await count()) === 3);
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open')); // 书架顺序按名称，便于断言
  await js(`sortBtn.click();sortPop.querySelector('[data-sort="nameAsc"]').click();shelf.close()`);
  // 关闭时：短按只在本书内循环。
  await js('reader.scrollTop=0');
  await tap();
  await wait(async () => (await center())[1] === 3);
  await said('Bookmark 1 / 1');
  assert.equal(await js('document.getElementById("shelfmarks").hidden'), true);

  // 开启：左侧常驻列表，正文让出宽度；按书架顺序分组。
  const btn = '#bar [data-act="shelfmarks"]';
  assert.equal(await js(`document.querySelector('${btn}').hidden`), false);
  await js(`document.querySelector('${btn}').click()`);
  await wait(() =>
    js(
      `!document.getElementById('shelfmarks').hidden&&document.querySelector('${btn}').getAttribute('aria-pressed')==='true'`,
    ),
  );
  const dock = await box('#shelfmarks'),
    reader = await box('#reader');
  assert.ok(Math.abs(dock.width - 260) <= 1 && dock.left === 0, 'Dock is 260px at the left: ' + dock.width);
  assert.ok(Math.abs(reader.left - dock.right) <= 1, 'Reader starts after the dock');
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('#shelfmarks .sm-book')].map(s=>[s.getAttribute('aria-label'),[...s.querySelectorAll('.bm-item')].map(p=>p.getAttribute('aria-label')).join(),s.classList.contains('current')])`,
    ),
    [
      ['Alpha', 'Alpha · Page 3,Alpha · Page 7', false],
      ['Beta', 'Beta · Page 4', true],
    ],
  );
  // 紧凑显示：不显示书名、文件名或页码文字；缩略图比例限制在 3:4 ~ 4:3。
  assert.equal(await js(`document.querySelector('#shelfmarks .sm-list').innerText.trim()`), '');
  const ar = await js(
    `(()=>{const r=document.querySelector('#shelfmarks .bm-thumb').getBoundingClientRect();return r.width/r.height;})()`,
  );
  assert.ok(ar >= 0.74 && ar <= 1.34, 'Thumbnail is not a strip: ' + ar);
  assert.equal(await js(`document.querySelector('#shelfmarks .sm-head').textContent`), 'Full screen3');
  await wait(() =>
    js(`[...document.querySelectorAll('#shelfmarks .bm-item img')].every(i=>i.complete&&i.naturalWidth>0)`),
  );
  await shot('shelfmarks');
  // 悬停不跳转，点击才跳转（跨书）。
  const item = (b, n) => box(`#shelfmarks .sm-book:nth-child(${b}) .bm-item:nth-child(${n}) .bm-thumb`);
  await laid(10); // 打开列表后正文变窄重排，等位置稳定再比较
  // 格子无缝拼接（同缩略图栏）：组占满列表宽度（到调宽手柄或滚动条），格子之间没有间距、没有圆角；组之间留空。260px 宽时是两列（格子最小宽 106px，列表可用宽约 243px）。
  {
    const g = await js(`(()=>{const R=e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom];},
      s=[...document.querySelectorAll('#shelfmarks .sm-book')],l=document.querySelector('#shelfmarks .sm-list'),a=[...s[0].querySelectorAll('.bm-item')],
      g=document.querySelector('#shelfmarks .sm-grip').getBoundingClientRect();
      return {list:R(l),grip:l.getBoundingClientRect().left+l.clientWidth-parseFloat(getComputedStyle(l).paddingRight),groups:s.map(R),items:a.map(R),radius:getComputedStyle(a[0].querySelector('.bm-thumb')).borderTopLeftRadius};})()`);
    const [i1, i2] = g.items;
    assert.equal(g.radius, '0px', 'Square tiles');
    assert.ok(
      Math.abs(g.groups[0][0] - g.list[0]) <= 0.5 && Math.abs(g.groups[0][2] - g.grip) <= 0.5,
      'Group spans the list up to the resize grip: ' + JSON.stringify(g),
    );
    assert.ok(
      Math.abs(i1[0] - g.groups[0][0]) <= 0.5 && Math.abs(i1[1] - g.groups[0][1]) <= 0.5,
      'No padding: ' + JSON.stringify(g),
    );
    assert.ok(
      Math.abs(i2[0] - i1[2]) <= 0.5 && i2[1] === i1[1],
      'Two columns, no gap between tiles: ' + JSON.stringify(g),
    );
    assert.ok(Math.abs(g.groups[1][1] - g.groups[0][3] - 6) <= 0.5, 'Space between books: ' + JSON.stringify(g));
  }
  // 最小宽度（与缩略图栏共用的 SIDE_MIN，123px）：拖到最窄正好是一列 106px 的格子（不被调宽手柄、滚动条挡住），再拖回 260px。
  {
    const grip = await box('#shelfmarks .sm-grip');
    await mouse('mouseMoved', grip.x, grip.y);
    await mouse('mousePressed', grip.x, grip.y, 'left');
    await mouse('mouseMoved', 5, grip.y, 'left');
    await mouse('mouseReleased', 5, grip.y, 'left');
    await laid(10);
    // 书签栏的列表在 ResizeObserver 之后的下一帧才按新宽度重排：等格子变窄再量。
    await wait(() =>
      js(
        `(l=>{const a=l.querySelector('.bm-item');return !!a&&a.getBoundingClientRect().width<=l.clientWidth-parseFloat(getComputedStyle(l).paddingRight)+.5})(document.querySelector('#shelfmarks .sm-list'))`,
      ),
    );
    const n =
      await js(`import('./src/core/tilegrid.ts').then(m=>{const d=document.getElementById('shelfmarks'),l=d.querySelector('.sm-list'),
      a=[...d.querySelectorAll('.sm-book:nth-child(1) .bm-item')].map(e=>e.getBoundingClientRect()),g=d.querySelector('.sm-grip').getBoundingClientRect();
      return {min:m.SIDE_MIN,w:d.offsetWidth,cols:new Set(a.map(r=>Math.round(r.left))).size,tile:a[0].width,fits:a.every(r=>r.right<=g.left+g.width/2+.5&&r.left>=0),
        room:l.clientWidth-parseFloat(getComputedStyle(l).paddingRight)};})`);
    assert.equal(n.w, n.min, 'Dragged to the minimum: ' + JSON.stringify(n));
    assert.ok(
      n.cols === 1 && n.tile >= 106 && n.tile <= 118 && n.fits,
      'One column of the narrowest tiles: ' + JSON.stringify(n),
    );
    await shot('shelfmarks-min');
    const g2 = await box('#shelfmarks .sm-grip');
    await mouse('mouseMoved', g2.x, g2.y);
    await mouse('mousePressed', g2.x, g2.y, 'left');
    await mouse('mouseMoved', 260, g2.y, 'left');
    await mouse('mouseReleased', 260, g2.y, 'left');
    await wait(async () => Math.abs((await box('#shelfmarks')).width - 260) <= 1, 'back to 260px');
    await wait(
      () =>
        js(
          `(a=>a.length===2&&a[0].top===a[1].top&&a[0].width>=106)([...document.querySelectorAll('#shelfmarks .sm-book:nth-child(1) .bm-item')].map(e=>e.getBoundingClientRect()))`,
        ),
      'tiles laid out again at the wider width',
    );
    await laid(10);
  }
  let p = await item(1, 2);
  const before = await center();
  const tile = `document.querySelector('#shelfmarks .sm-book:nth-child(1) .bm-item:nth-child(2)')`,
    look = () =>
      js(
        `(e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height,getComputedStyle(e,'::after').boxShadow,getComputedStyle(e,'::after').content==='none'?'0':getComputedStyle(e,'::after').opacity];})(${tile})`,
      );
  await mouse('mouseMoved', 700, 500); // 先移开：rest 是没有悬停时的样子
  await delay(200);
  const rest = await look();
  await mouse('mouseMoved', p.x, p.y);
  await delay(300);
  assert.deepEqual(await center(), before, 'Hover does not jump');
  // 悬停：is-hot 的环（白色内描边，::after），格子的尺寸与位置不变；与当前标记（is-cur，强调色环，不缩放）区分开。
  {
    const hot = await look();
    assert.deepEqual(hot.slice(0, 4), rest.slice(0, 4), 'Hover keeps the tile in place');
    assert.ok(
      /rgb\(255, 255, 255\)|rgba\(255, 255, 255/.test(hot[4]) && rest[5] === '0' && hot[5] === '1',
      'Hover ring: ' + hot.slice(4),
    );
    assert.deepEqual(
      await js(
        `(e=>[getComputedStyle(e).transform,/rgb\\(255, 122, 89\\)/.test(getComputedStyle(e,'::after').boxShadow)])(document.querySelector('#shelfmarks .bm-item.is-cur'))`,
      ),
      ['none', true],
      'The current mark has the accent ring and does not shrink',
    );
    await shot('shelfmarks-hover');
  }
  await click(p.x, p.y);
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Alpha', 6, 0.5]));
  assert.equal(
    await js(
      `document.querySelector('#shelfmarks .sm-book:nth-child(1)').classList.contains('current')&&document.querySelector('#shelfmarks .sm-book:nth-child(1) .bm-item:nth-child(2)').classList.contains('is-cur')`,
    ),
    true,
  );
  assert.equal(await js('document.activeElement===reader'), true, 'Focus returns to the reader');
  // 总控栏的循环不是跨书循环（默认本书循环）时：只在本书的书签之间跳，到头回到本书第一个，不进入别的书。
  await tap();
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Alpha', 2, 0.5]));
  await said('Back to the first bookmark');
  await tap();
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Alpha', 6, 0.5]));
  await js(`document.querySelector('#controlbar [data-id="loop"]').click()`); // 本书 → 跨书循环
  assert.equal(await js(`document.querySelector('#controlbar [data-id="loop"]').dataset.loop`), 'books');
  // 跨书循环时：短按 F 沿列表跨书前进，末尾回到开头。
  await tap();
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Beta', 3, 0.5]));
  await said('Bookmark 3 / 3 · Beta');
  await tap();
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Alpha', 2, 0.5]));
  await said('Back to the first bookmark');
  await tap();
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Alpha', 6, 0.5]));
  await said('Bookmark 2 / 3');
  // 从书中间开始：先找本书屏幕中心之后的书签。
  await goto(1, 0);
  await tap();
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Alpha', 2, 0.5]));
  await said('Bookmark 1 / 3');
  p = await item(2, 1);
  await click(p.x, p.y);
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Beta', 3, 0.5]));
  // Shift+F 沿列表跨书后退，开头之前回到末尾。
  await tap(true);
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Alpha', 6, 0.5]));
  await said('Bookmark 2 / 3 · Alpha');
  await tap(true);
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Alpha', 2, 0.5]));
  await said('Bookmark 1 / 3');
  await tap(true);
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Beta', 3, 0.5]));
  await said('Back to the last bookmark');
  // 从书中间开始反向：先找本书屏幕中心之前的书签，没有则是前一本书的最后一个。
  await goto(1, 0);
  await tap(true);
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Alpha', 6, 0.5]));
  await said('Bookmark 2 / 3 · Alpha');
  p = await item(2, 1);
  await click(p.x, p.y);
  await wait(async () => JSON.stringify(await center()) === JSON.stringify(['Beta', 3, 0.5]));
  // 在列表里删除书签（格子高，先把它滚进列表的可见范围）。
  await js(
    `document.querySelector('#shelfmarks .sm-book:nth-child(1) .bm-item:nth-child(1)').scrollIntoView({block:'center'})`,
  );
  await delay(100);
  p = await item(1, 1);
  await mouse('mouseMoved', p.x, p.y);
  const del = await box('#shelfmarks .sm-book:nth-child(1) .bm-item:nth-child(1) .bm-del');
  await click(del.x, del.y);
  await wait(async () => (await count()) === 2);
  await wait(() => js(`document.querySelectorAll('#shelfmarks .bm-item').length===2`));
  assert.equal((await center())[0], 'Beta', 'Deleting does not switch books');

  // 工具栏：顶部居中于阅读区（不压在常驻书签列表上），放不下时次要按钮收进「⋯」；书名行是面板里的下一行。
  await js('tab.click()');
  await wait(() => js('!bar.hidden'));
  await js('Promise.all([...bar.getAnimations(),...barTitle.getAnimations()].map(a=>a.finished)).then(()=>true)');
  const bar = await box('#bar'),
    rd = await box('#reader'),
    head = await box('#barTitle');
  assert.ok(
    bar.left >= rd.left + 7 && bar.right <= rd.right - 7 && Math.abs(bar.x - rd.x) <= 1,
    'Toolbar is centred over the reader: ' + JSON.stringify([bar, rd]),
  );
  // 常驻书签栏让阅读区变窄：栏上可见的按钮都在面板范围内；被收起的按钮不在栏上，而在「⋯」弹层里（弹层打开时可用、也在窗口内）。
  assert.equal(
    await js(
      `[...bar.querySelectorAll('.bar-tools > .tb')].filter(b=>!b.hidden).every(b=>{const r=b.getBoundingClientRect(),o=bar.getBoundingClientRect();return r.left>=o.left&&r.right<=o.right&&r.bottom<=o.bottom;})`,
    ),
    true,
    'Visible buttons stay inside the toolbar',
  );
  assert.equal(
    await js(`bar.querySelectorAll('.bar-tools > .tb[data-id="github"],.bar-tools > .tb[data-act="help"]').length`),
    0,
    'Collapsed buttons left the tool row',
  );
  assert.equal(
    await js(`!!bar.querySelector('.bar-tools > .bar-more')`),
    true,
    'A "more" button holds the collapsed ones',
  );
  await js(`bar.querySelector('.bar-more').click()`);
  await wait(() => js(`bar.querySelector('.bar-more-pop').matches(':popover-open')`), 'the more menu opens');
  assert.equal(
    await js(
      `(()=>{const p=bar.querySelector('.bar-more-pop'),bs=[...p.querySelectorAll('.tb')],r=p.getBoundingClientRect();return bs.length>0&&bs.every(b=>{const q=b.getBoundingClientRect();return q.width>0&&q.left>=r.left&&q.right<=r.right&&q.top>=r.top&&q.bottom<=r.bottom&&q.right<=innerWidth&&q.bottom<=innerHeight;});})()`,
    ),
    true,
    'Collapsed buttons are available inside the more menu',
  );
  await js(`bar.querySelector('.bar-more-pop').hidePopover()`);
  // 书架书签和缩略图栏的按钮相邻，左右顺序与侧栏位置一致。
  assert.equal(
    await js(`document.querySelector('#bar [data-act="shelfmarks"]').nextElementSibling.dataset.act`),
    'preview',
  );
  assert.ok(
    head.top >= (await box('#bar .bar-tools')).bottom - 1 &&
      head.bottom <= bar.bottom &&
      head.left >= bar.left &&
      head.right <= bar.right &&
      Math.abs(head.x - rd.x) <= 1,
    'Title row is the second row of the toolbar panel: ' + JSON.stringify([head, bar]),
  );
  await shot('toolbar-over-dock');
  await mouse('mouseMoved', bar.x, bar.y);
  await mouse('mouseMoved', 400, 600);
  await wait(() => js('bar.hidden'));
  assert.equal(await js('barTitle.getClientRects().length'), 0, 'Title hides with the toolbar panel');
  // 专注模式（默认开）：鼠标不在列表上时内容透明但仍占位，底色是侧栏的中性深色（底色 A，比阅读区暗一档，不取画面边缘颜色）；悬停时恢复。
  const opacity = (sel) => js(`getComputedStyle(document.querySelector('${sel}')).opacity`);
  await wait(async () => (await opacity('#shelfmarks .sm-list')) === '0');
  assert.ok(Math.abs((await box('#reader')).left - dock.right) <= 1, 'Dock keeps its space');
  assert.equal(await js('document.querySelector(".ambient")'), null, 'No ambient colour layers');
  assert.equal(
    await js(`getComputedStyle(document.getElementById('shelfmarks')).backgroundColor`),
    await js('getComputedStyle(document.documentElement).backgroundColor'),
    'Neutral side background (A, darker than the reading area)',
  );
  await shot('focus-idle');
  await tap();
  await wait(async () => (await center())[0] === 'Alpha'); // 跨书跳到下一个书签（后面的检查以 Alpha 为当前书）
  await mouse('mouseMoved', dock.x, dock.y);
  await wait(async () => (await opacity('#shelfmarks .sm-list')) === '1');
  assert.equal(
    await js(`getComputedStyle(document.getElementById('shelfmarks'),'::before').opacity`),
    '1',
    'Solid layer fades in on hover',
  );
  await mouse('mouseMoved', 400, 600);
  await wait(async () => (await opacity('#shelfmarks .sm-list')) === '0');
  // 停靠的缩略图栏同样处理。
  await js(`document.querySelector('#bar [data-act="preview"]').click()`);
  await wait(() => js(`document.body.classList.contains('docked')`));
  await wait(async () => (await opacity('#preview')) === '0');
  assert.equal(
    await js(`getComputedStyle(document.getElementById('panel')).backgroundColor`),
    await js('getComputedStyle(document.documentElement).backgroundColor'),
    'The docked thumbnail bar hides on background A as well',
  );
  const pv = await box('#panel');
  await mouse('mouseMoved', pv.x, pv.y);
  await wait(async () => (await opacity('#preview')) === '1');
  await mouse('mouseMoved', 400, 600);
  await js(`document.querySelector('#bar [data-act="preview"]').click()`);
  // 关闭专注模式：内容始终显示。
  await js(`localStorage.setItem('mv2:focusMode','false')`);
  await cdp('Page.reload');
  await wait(() => js(`bookTitle.textContent==='Alpha'`));
  await mouse('mouseMoved', 400, 600);
  await delay(300);
  assert.equal(await opacity('#shelfmarks .sm-list'), '1');
  assert.equal(await js(`document.body.classList.contains('focus-mode')`), false);
  // 开关状态持久保存。
  await cdp('Page.reload');
  await wait(() => js(`bookTitle.textContent==='Alpha'&&!document.getElementById('shelfmarks').hidden`));
  await wait(() => js(`document.querySelectorAll('#shelfmarks .bm-item').length===2`));
  // 列表定位：书签多到列表需要滚动时，切书后列表滚到当前书里离阅读位置最近的书签（强调色环 .is-cur）；阅读滚动时标记跟随（节流），但不滚动列表；
  // 鼠标在列表上时不抢滚动位置；切到没有书签的书时列表不动。
  const original = await js(
    `import('./src/core/store.ts').then(async({storage})=>(await storage().books.getAll()).map(b=>[b.id,b.bookmarks]))`,
  );
  await js(`(async()=>{const {storage}=await import('./src/core/store.ts');for(const b of await storage().books.getAll()){
    b.bookmarks=[...b.bookmarks,...Array.from({length:20},(_,k)=>({id:b.title+k,page:(k>>1)+'.svg',f:k%2?.75:.25,created:k+10}))];await storage().books.put(b);}})()`);
  await cdp('Page.reload');
  await wait(() =>
    js(`bookTitle.textContent==='Alpha'&&document.querySelectorAll('#shelfmarks .bm-item').length===42`),
  );
  const smList = 'document.querySelector("#shelfmarks .sm-list")';
  assert.ok(await js(`${smList}.scrollHeight>${smList}.clientHeight+200`), 'The list scrolls');
  const marked = () =>
    js(`(()=>{const all=document.querySelectorAll('#shelfmarks .bm-item.is-cur'),a=all[0],l=${smList}.getBoundingClientRect();if(all.length!==1)return all.length+' marked';
    const r=a.getBoundingClientRect();return (r.top>=l.top-1&&r.bottom<=l.bottom+1?'':'hidden ')+a.getAttribute('aria-label');})()`);
  const listTop = () => js(`${smList}.scrollTop`),
    nav = (d) => js(`document.querySelector('#controlbar [data-act="${d}"]').click()`);
  await mouse('mouseMoved', 600, 400);
  await goto(4, 0.75);
  await wait(async () => /^(hidden )?Alpha · Page 5$/.test(await marked()));
  // 格子高（不窄于 106px）：先让当前标记贴着列表顶部，下一格也完整可见；读到下一个书签时标记跟过去，列表不动。
  await js(
    `(()=>{const l=${smList},a=l.querySelector('.bm-item.is-cur');l.scrollTop+=Math.floor(a.getBoundingClientRect().top-l.getBoundingClientRect().top)-4;})()`,
  );
  await delay(100);
  let top = await listTop();
  await goto(5, 0.3);
  await wait(async () => (await marked()) === 'Alpha · Page 6');
  assert.equal(await listTop(), top, 'Reading does not scroll the list');
  // 最近书签是阅读位置之前的一个（1.svg 的 0.25 处在后面，不算）。
  await goto(1, 0.2);
  await wait(async () => /^(hidden )?Alpha · Page 1$/.test(await marked()));
  await nav('next');
  await wait(async () => (await marked()) === 'Beta · Page 4' && (await listTop()) > 0); // 切到 Beta：滚到它离阅读位置最近的书签
  await shot('shelfmarks-locate');
  // 指针在列表上：切书不抢滚动位置。
  const dk = await box('#shelfmarks');
  await mouse('mouseMoved', dk.x, dk.y);
  await js(`${smList}.scrollTop=1e6`);
  top = await listTop();
  await nav('prev');
  await wait(() => js(`bookTitle.textContent==='Alpha'`));
  await delay(300);
  assert.equal(await listTop(), top, 'No auto-scroll while hovered');
  assert.match(await marked(), /^hidden Alpha/);
  await mouse('mouseMoved', 600, 400);
  await nav('next');
  await wait(() => js(`bookTitle.textContent==='Beta'`));
  await nav('prev');
  await wait(async () => /^Alpha · Page \d+$/.test(await marked()));
  // 没有书签的书：最近书签是列表里前面一本书（Beta）的最后一个，高亮并滚到它。
  await book('Gamma', false);
  // 新添加的书排在最前：再按名称整理一次，让它排到 Beta 之后。
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open'));
  await js(`sortBtn.click();sortPop.querySelector('[data-sort="nameAsc"]').click()`);
  await wait(() => js(`notice.textContent==='3 books arranged'`));
  await js('shelf.close()');
  // 列表只在切书时自己滚动：切到 Beta 再切回 Gamma。
  await nav('prev');
  await wait(() => js(`bookTitle.textContent==='Beta'`));
  await nav('next');
  await wait(() => js(`bookTitle.textContent==='Gamma'`));
  await wait(async () => (await marked()) === 'Beta · Page 10', 'The last bookmark of the book before');
  await js(`(async()=>{const {storage}=await import('./src/core/store.ts');const all=await storage().books.getAll(),keep=new Map(${JSON.stringify(original)});
    for(const b of all){if(b.title==='Gamma')await storage().books.delete(b.id);else{b.bookmarks=keep.get(b.id);await storage().books.put(b);}}
    localStorage.setItem('mv2:last',JSON.stringify(all.find(b=>b.title==='Alpha').id));})()`);
  await cdp('Page.reload');
  await wait(() => js(`bookTitle.textContent==='Alpha'&&document.querySelectorAll('#shelfmarks .bm-item').length===2`));
  // 书架页「清空书架」：二次确认，取消则不删除；确认后删除书架上全部书目，书签列表随之清空。
  // 书架筛选生效且结果里没有书签：提示可能是筛选导致的；清除筛选后恢复。没有筛选时才提示书架上还没有书签。
  const filterBy = (q) =>
    js(
      `(()=>{shelf.showModal();query.value=${JSON.stringify(q)};query.dispatchEvent(new Event('input',{bubbles:true}));shelf.close();})()`,
    );
  await filterBy('zzz-no-match');
  await wait(() => js(`!document.querySelector('#shelfmarks .bm-item')`));
  assert.equal(
    await js(`document.querySelector('#shelfmarks .bm-empty').firstChild.textContent`),
    'No bookmarks in the current shelf filter results — clear or change the filters',
  );
  await js('reader.focus()');
  await cdp('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'c',
    code: 'KeyC',
    windowsVirtualKeyCode: 67,
    text: 'c',
  });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'c', code: 'KeyC', windowsVirtualKeyCode: 67 });
  await wait(() => js(`notice.textContent.startsWith('No bookmarks in the current shelf filter results')`));
  assert.equal(await js('shelfOverview.open'), false);
  await filterBy('');
  await wait(() => js(`document.querySelectorAll('#shelfmarks .bm-item').length===2`));
  const total = () =>
    js('import("./src/core/store.ts").then(async({storage})=>(await storage().books.getAll()).length)');
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open'));
  await js(`document.querySelector('#views [data-view="shelf"][aria-selected="false"]')?.click()`); // 再点已激活的页签会关闭书架
  const clear = `[...bulkActions.querySelectorAll('button')].find(b=>b.textContent.startsWith('Clear shelf'))`;
  assert.equal(await js(`${clear}?.textContent`), 'Clear shelf (2)');
  await js(answerConfirm(false) + `;${clear}.click()`);
  await delay(300);
  assert.equal(await total(), 2, 'Cancel keeps the books');
  await js(answerConfirm(true) + `;${clear}.click()`);
  await wait(async () => (await total()) === 0);
  assert.match(await js('window.asked[0]'), /^Clear the shelf\? .* all 2 books/);
  assert.equal(await js(`!!${clear}`), false);
  await js('shelf.close()');
  await wait(() =>
    js(`!!document.querySelector('#shelfmarks .bm-empty')&&!document.querySelector('#shelfmarks .bm-item')`),
  );
  assert.match(
    await js(`document.querySelector('#shelfmarks .bm-empty').textContent`),
    /^No bookmarks in the current list yet/,
    'No filter: the shelf has no bookmarks',
  );
  // 关闭：正文恢复全宽。
  await js(`document.querySelector('${btn}').click()`);
  await wait(() => js('document.getElementById("shelfmarks").hidden'));
  assert.equal((await box('#reader')).left, 0);
  assert.equal(await js(`document.querySelector('${btn}').getAttribute('aria-pressed')`), 'false');
  // 未常驻：鼠标贴近左缘稍停弹出浮动列表（不挤压正文），移开后淡出收起。
  await mouse('mouseMoved', 400, 400);
  await mouse('mouseMoved', 56, 400);
  await delay(400);
  assert.equal(await js('document.getElementById("shelfmarks").hidden'), true, '56px from the edge does not trigger');
  const waited = await dwell(
    t,
    `(s=>!s.hidden&&s.classList.contains('floating'))(document.getElementById('shelfmarks'))`,
    () => mouse('mouseMoved', 40, 400),
  );
  assert.ok(waited >= 40, 'Edge needs a short dwell: ' + waited);
  assert.equal((await box('#reader')).left, 0, 'Floating list overlays the reader');
  await mouse('mouseMoved', 100, 300);
  await delay(300);
  assert.equal(await js('document.getElementById("shelfmarks").hidden'), false, 'Stays open while hovered');
  await mouse('mouseMoved', 600, 300);
  await wait(() => js('document.getElementById("shelfmarks").classList.contains("leaving")'));
  await wait(() => js('document.getElementById("shelfmarks").hidden'));
  // 散图图集（页名带相对目录、同名图加序号）：书架书签的当前标记、F 跳转按页名工作，不受显示名影响。
  await js(`(async()=>{const root=await navigator.storage.getDirectory();
    for(const r of ['LA','LB']){const d=await (await root.getDirectoryHandle(r,{create:true})).getDirectoryHandle('P',{create:true});
      for(let i=0;i<3;i++){const out=await (await d.getFileHandle(i+'.svg',{create:true})).createWritable();await out.write('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="hsl('+(r==='LA'?i*40:200+i*40)+',50%,40%)"/></svg>');await out.close();}}
    const q=[await (await root.getDirectoryHandle('LA')).getDirectoryHandle('P'),await (await root.getDirectoryHandle('LB')).getDirectoryHandle('P')];
    DataTransferItem.prototype.getAsFileSystemHandle=function(){return Promise.resolve(q.shift()??null);};
    const drag=(type,x,y)=>{const dt=new DataTransfer();for(let i=0;i<2;i++)dt.items.add(new File([],'dir'+i));window.dispatchEvent(new DragEvent(type,{dataTransfer:dt,clientX:x,clientY:y,bubbles:true,cancelable:true}));};
    drag('dragenter',10,10);const z=dropLoose.getBoundingClientRect();drag('drop',z.left+z.width/2,z.top+z.height/2);})()`);
  await wait(() =>
    js(
      `import('./src/core/store.ts').then(async({storage})=>(await storage().books.getAll()).find(b=>!b.title)?.pages.map(p=>p.name).join()==='P/0.svg,P/0.svg (2),P/1.svg,P/1.svg (2),P/2.svg,P/2.svg (2)')`,
    ),
  );
  await wait(() =>
    js(
      `bookTitle.textContent==='Loose images'&&document.querySelector('#reader [data-name="P/0.svg (2)"] img')?.naturalHeight===1120`,
    ),
  );
  await js('reader.focus()');
  await js(`document.querySelector('${btn}').click()`);
  await wait(() => js('!document.getElementById("shelfmarks").hidden'));
  await laid(6);
  await goto(1, 0.5);
  await hold();
  await wait(async () => (await count()) === 1);
  await goto(3, 0.5);
  await hold();
  await wait(async () => (await count()) === 2);
  assert.deepEqual(
    await js(
      `import('./src/core/store.ts').then(async({storage})=>(await storage().books.getAll()).find(b=>!b.title).bookmarks.map(m=>[m.page,Math.round(m.f*100)/100]))`,
    ),
    [
      ['P/0.svg (2)', 0.5],
      ['P/1.svg (2)', 0.5],
    ],
  );
  await wait(() => js(`document.querySelectorAll('#shelfmarks .bm-item').length===2`));
  const looseMarked = () =>
    js(
      `[...document.querySelectorAll('#shelfmarks .sm-book.current .bm-item.is-cur')].map(a=>a.getAttribute('aria-label')).join()`,
    );
  await wait(async () => (await looseMarked()) === 'Loose images · Page 4');
  await goto(1, 0.6);
  await wait(async () => (await looseMarked()) === 'Loose images · Page 2');
  await js('reader.scrollTop=0');
  await tap();
  await wait(async () => {
    const c = await center();
    return c[1] === 1 && c[2] === 0.5;
  });
  await tap();
  await wait(async () => {
    const c = await center();
    return c[1] === 3 && c[2] === 0.5;
  });
  t.pass(
    'shelf bookmark dock, filtered-empty hint, hover vs click, cross-book F and Shift+F, delete, top toolbar, title row, focus mode, persistence, list locating the nearest bookmark, floating at the left edge, loose album page names',
  );
} finally {
  await t.close();
}
