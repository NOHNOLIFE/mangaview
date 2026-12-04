// 书签的端到端测试（缩略图栏上的标记、全屏界面搜索、全屏书架书签、「标记范围」入口、自定义封面、备份）：独立临时配置 + OPFS 测试图，不读取用户的书库或浏览器配置。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
import { BAR_H, BAR_GAP } from '../src/reader/limits.ts';

const t = await openBrowser({ name: 'marksoverview', lang: 'en-US', open: false });
const { cdp, js, wait, delay, shot, origin } = t;
try {
  // 缩略图栏常驻（正文让出宽度），书架书签不常驻。
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `try{if(!localStorage.getItem('mv2:preview'))localStorage.setItem('mv2:preview','true');localStorage.setItem('mv2:shelfmarks','false');localStorage.setItem('mv2:focusMode','false');}catch{}`,
  });
  await cdp('Page.navigate', { url: origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  // 30 张 800×1120 的图（未加载时也不会因测量而移位），最后一张是 800×4000 的长条（测试封面按书签位置截取）。
  const svg = (i, h) =>
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="' +
    h +
    '"><rect width="100%" height="100%" fill="hsl(' +
    i * 47 +
    ',55%,38%)"/><text x="400" y="600" font-size="260" text-anchor="middle" fill="white" font-family="sans-serif">' +
    i +
    '</text></svg>';
  const pics = Array.from({ length: 30 }, (_, i) => [i + '.svg', svg(i, i === 29 ? 4000 : 1120)]);
  await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Sections',{create:true});
    for(const [name,body] of ${JSON.stringify(pics)}){const out=await (await dir.getFileHandle(name,{create:true})).createWritable();await out.write(body);await out.close();}
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js(`document.querySelector('#reader [data-name="0.svg"] img')?.naturalHeight===1120`));
  await js('reader.focus()');
  const H = await js('reader.clientHeight'),
    W = await js('reader.clientWidth'),
    ph = W * 1.4;
  const Z = BAR_H + 2 * BAR_GAP; // 首页之前的保险区（reader/view.ts 的 ZONE_H）
  const goto = (n, f) => js(`reader.scrollTop=${Z + n * ph + f * ph - H / 2}`);
  const center = () =>
    js(
      `(()=>{const c=(reader.scrollTop-${Z}+reader.clientHeight/2)/${ph};return [Math.floor(c),+(c-Math.floor(c)).toFixed(2)];})()`,
    );
  const store = `import('./src/core/store.ts')`;
  const record = (title = 'Sections') =>
    js(`${store}.then(async({storage})=>(await storage().books.getAll()).find(b=>b.title===${JSON.stringify(title)}))`);
  const thumbKeys = () => js(`${store}.then(({storage})=>storage().thumbs.getAllKeys())`);
  const marks = async () => (await record()).bookmarks.map((b) => [b.page, +b.f.toFixed(2)]); // 两位：滚动位置取整带来的千分之一误差随阅读区宽度变化
  const text = () => js(`document.getElementById('notice').textContent`);
  const said = async (msg) => {
    await wait(async () => (await text()) === msg);
    await js('notice.textContent=""');
  };
  const codes = {
    f: ['KeyF', 70, 'f'],
    F: ['KeyF', 70, 'F'],
    v: ['KeyV', 86, 'v'],
    c: ['KeyC', 67, 'c'],
    '/': ['Slash', 191, '/'],
    Enter: ['Enter', 13, '\r'],
    Escape: ['Escape', 27, ''],
    ArrowLeft: ['ArrowLeft', 37, ''],
    ArrowRight: ['ArrowRight', 39, ''],
    ArrowDown: ['ArrowDown', 40, ''],
  };
  async function key(name, type, mods = 0) {
    const [code, vk, t] = codes[name];
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: name,
      code,
      windowsVirtualKeyCode: vk,
      modifiers: mods,
      ...(type === 'keyDown' && t && !(mods & 2) ? { text: t } : {}),
    });
  }
  const tap = async (name, mods = 0) => {
    await key(name, 'keyDown', mods);
    await delay(40);
    await key(name, 'keyUp', mods);
  };
  // 长按 F 添加书签；长按 Shift+F 标记范围（进度环文字、配色不同）。
  async function hold(sec = false) {
    const name = sec ? 'F' : 'f',
      mods = sec ? 8 : 0;
    await key(name, 'keyDown', mods);
    await delay(320);
    assert.equal(
      await js('document.querySelector(".hold .hold-text").textContent'),
      sec ? 'Keep holding to mark a range' : 'Keep holding to add a bookmark',
    );
    // 标记范围用 --virt 配色，普通书签用强调色（亮色提示上各深一档：style.css 的 --hint-virt / --hint-accent）。
    assert.deepEqual(
      await js(
        'Array.from(document.querySelectorAll(".hold .hold-dial .i, .hold .hold-ring .fill"),e=>getComputedStyle(e)[e.matches(".i")?"color":"stroke"])',
      ),
      sec ? ['rgb(106, 66, 214)', 'rgb(106, 66, 214)'] : ['rgb(200, 67, 31)', 'rgb(200, 67, 31)'],
    );
    await delay(380);
    await key(name, 'keyUp', mods);
  }
  const mouse = (type, x, y, button = 'none', mods = 0) =>
    cdp('Input.dispatchMouseEvent', { type, x, y, button, clickCount: button === 'none' ? 0 : 1, modifiers: mods });
  const click = async (x, y) => {
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, 'left');
    await mouse('mouseReleased', x, y, 'left');
  };
  const rect = (sel) =>
    js(
      `(()=>{const r=document.querySelector('${sel}').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};})()`,
    );
  async function menu(x, y) {
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, 'right');
    await mouse('mouseReleased', x, y, 'right');
    await wait(() => js('!document.querySelector(".bm-panel").hidden'));
    await delay(200);
  }
  const closeMenu = async () => {
    await tap('Escape');
    await wait(() => js('document.querySelector(".bm-panel").hidden'));
  };

  // ==== 1. 添加书签；长按 Shift+F 标记范围：只转给 ctx.range.mark（这里换成桩；真实的行为在 range 测试里），不新增书签 ====
  await goto(3, 0.5);
  await js('mvCtx.range={...mvCtx.range,mark:()=>{window.__ranged=(window.__ranged??0)+1;}}');
  await hold(true);
  await wait(() => js('window.__ranged===1'));
  assert.deepEqual((await record()).bookmarks, [], 'Marking a range adds no bookmark');
  await goto(3, 0.2);
  await hold();
  await said('Bookmark added');
  await goto(8, 0.5);
  await hold();
  await said('Bookmark added');
  // 同一页两个书签（角标带数量）。
  await goto(20, 0.1);
  await hold();
  await said('Bookmark added');
  await goto(20, 0.8);
  await hold();
  await said('Bookmark added');
  assert.deepEqual(await marks(), [
    ['3.svg', 0.2],
    ['8.svg', 0.5],
    ['20.svg', 0.1],
    ['20.svg', 0.8],
  ]);

  // ==== 2. 书签面板：按钮、一格一个书签、点哪张跳哪里 ====
  await goto(12, 0.5);
  await menu(300, 400);
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('.bm-top button')].map(b=>[b.textContent,b.getAttribute('aria-label'),b.title])`,
    ),
    [
      ['', 'Add bookmark', 'Add bookmark (Hold F / Enter)'],
      ['', 'Mark range', 'Mark range (Hold Shift+F / Shift+Enter)'],
      ['', 'Set as cover', 'Set as cover'],
      ['', 'Set as video thumbnail', 'Set as video thumbnail'],
    ],
  );
  assert.equal(await js(`document.querySelector('.bm-vart').disabled`), true, 'An image page has no video thumbnail');
  const sec = await rect('.bm-range');
  await click(sec.x, sec.y);
  await wait(() => js('window.__ranged===2'));
  assert.equal(await js('document.querySelector(".bm-panel").hidden'), false, 'Marking a range leaves the panel open');
  assert.equal(await js(`document.querySelector('.bm-head .count').textContent`), '4');
  assert.deepEqual(await js(`[...document.querySelectorAll('.bm-item')].map(e=>e.getAttribute('aria-label'))`), [
    'Page 4',
    'Page 9',
    'Page 21',
    'Page 21',
  ]);
  await wait(() => js(`[...document.querySelectorAll('.bm-item img')].every(i=>i.complete&&i.naturalWidth>0)`));
  await shot('marks-panel');
  // 点一项：跳到那个书签的位置并关闭面板。
  let p = await rect('.bm-item:nth-child(2) .bm-thumb');
  await click(p.x, p.y);
  await wait(() => js('document.querySelector(".bm-panel").hidden'));
  await wait(async () => JSON.stringify(await center()) === '[8,0.5]', 'slides to the bookmark'); // 书签跳转滑过去（ctx.motion）
  // 删除：面板里悬停删除，缩略图一并删除。
  const rec0 = await record();
  await menu(300, 400);
  p = await rect('.bm-item:nth-child(1) .bm-thumb');
  await mouse('mouseMoved', p.x, p.y);
  await wait(() => js(`getComputedStyle(document.querySelector('.bm-item:nth-child(1) .t-tr')).opacity==='1'`));
  p = await rect('.bm-item:nth-child(1) .bm-del');
  await click(p.x, p.y);
  await wait(async () => (await record()).bookmarks.length === 3);
  assert.ok(
    !(await thumbKeys()).includes(rec0.id + ':bm:' + rec0.bookmarks[0].id),
    'The thumbnail goes with the bookmark',
  );
  await closeMenu();
  // 再加回去，下面按这五个书签测。
  await goto(3, 0.2);
  await hold();
  await said('Bookmark added');
  assert.equal((await record()).bookmarks.length, 4);

  // ==== 3. 缩略图栏：书签数（BL）+ 页内位置的刻线，只更新受影响的那一格 ====
  // 页格子（.page.tile）自己带：BL 槽的书签数、.t-tk 的刻线（一个元素的多层渐变：前一半是强调色的刻线，位置 y = 页内比例 × 页高 − 1.5）。
  // 缩略图栏只为可见范围建格子：逐页滚到那一格再读。
  const peek = (name) =>
    js(
      `(async(name)=>{preview.dispatchEvent(new WheelEvent('wheel'));const s=mvCtx.view.panes[1].starts,i=mvCtx.current.pages.findIndex(p=>p.name===name);preview.scrollTop=Math.max(0,s[i]-40);
        for(let k=0;k<60&&!document.querySelector('#preview .page[data-name="'+name+'"]');k++)await new Promise(f=>requestAnimationFrame(f));
        const n=document.querySelector('#preview .page[data-name="'+name+'"]'),c=n.querySelector(':scope>.t-bl>.t-chip'),k=n.querySelector(':scope>.t-tk'),h=n.getBoundingClientRect().height,
          ys=k?getComputedStyle(k).backgroundPositionY.split(',').map(parseFloat):[];
        return {ticks:ys.slice(0,ys.length/2).map(y=>'mark@'+Math.round((y+1.5)/h*100)+'%').join(),count:c?c.textContent:null,svgs:c?c.querySelectorAll('svg').length:0,use:c?.querySelector('use')?.getAttribute('href'),color:c?getComputedStyle(c).color:null}})(${JSON.stringify(name)})`,
    );
  const marked = {};
  for (const n of ['3.svg', '8.svg', '20.svg']) marked[n] = await peek(n);
  assert.deepEqual(Object.fromEntries(Object.entries(marked).map(([n, m]) => [n, m.ticks + '#' + m.count])), {
    '3.svg': 'mark@20%#1',
    '8.svg': 'mark@50%#1',
    '20.svg': 'mark@10%,mark@80%#2',
  });
  // 书签数是一个书签图标 + 数字，强调色。
  assert.deepEqual(
    ['3.svg', '20.svg'].map((n) => [marked[n].svgs, marked[n].use, marked[n].color]),
    [
      [1, '#i-bookmark', 'rgb(255, 122, 89)'],
      [1, '#i-bookmark', 'rgb(255, 122, 89)'],
    ],
  );
  // 书签数在页格子的左下角（BL 槽），刻线在页内的位置、贴左缘。
  await peek('8.svg');
  const pg = await rect('#preview .page[data-name="8.svg"]'),
    bd = await rect('#preview .page[data-name="8.svg"]>.t-bl'),
    tkRect = await rect('#preview .page[data-name="8.svg"]>.t-tk');
  assert.ok(
    bd.left >= pg.left && bd.left < pg.left + 8 && bd.bottom <= pg.bottom && bd.bottom > pg.bottom - 8,
    'The count sits in the bottom-left corner of the page tile',
  );
  assert.ok(
    Math.abs(tkRect.top - pg.top) < 1 && Math.abs(tkRect.height - pg.height) < 1.5,
    'The tick layer covers the page tile',
  );
  // 添加书签只画那一页的标记：期间新建的书签数角标只有那一页的（缩略图栏窗口外的页不建格子；别页的标记不重画）。
  await js(
    `window.__added=[];new MutationObserver(rs=>{for(const r of rs)for(const n of r.addedNodes)if(n.nodeType===1)__added.push(...(n.matches('.t-bl')?[n]:n.querySelectorAll?.('.t-bl')??[]))}).observe(preview,{childList:true,subtree:true})`,
  );
  await goto(14, 0.5);
  await hold();
  await said('Bookmark added');
  await wait(() => js(`!!document.querySelector('#preview .page[data-name="14.svg"]>.t-bl')`));
  assert.deepEqual(
    await js('[...new Set(__added.map(n=>n.parentElement.dataset.name))]'),
    ['14.svg'],
    "Only the new bookmark's page got a count",
  );
  await js('reader.focus()');

  // ==== 4. 全屏缩略图：角标、搜索框 ====
  const sheetOpen = (id) =>
    js(`document.getElementById('${id}').open&&!document.getElementById('${id}').classList.contains('closing')`);
  await goto(12, 0.5);
  await tap('v');
  await wait(() => sheetOpen('overview'));
  await delay(250);
  const ov = (i) => `#overview .ov-item[data-i="${i}"]`;
  assert.deepEqual(
    await js(
      `[2,3,5,8,12,14,20,1].map(i=>{const m=document.querySelector('${ov('X')}'.replace('X',i)+' .ov-mk');return m?[...m.querySelectorAll('use')].map(u=>u.getAttribute('href').slice(3)).join('+')+'#'+m.textContent:'';})`,
    ),
    ['', 'bookmark#1', '', 'bookmark#1', '', 'bookmark#1', 'bookmark#2', ''],
  );
  // 角标是叠加层：有角标的格子与相邻格子同样大小、同一行对齐。
  const [c1, c2] = await Promise.all([rect(ov(1)), rect(ov(2))]);
  assert.deepEqual([c2.width, c2.height, c2.top], [c1.width, c1.height, c1.top]);
  // 打开时焦点在列表上；/ 聚焦搜索框，输入即过滤（文件名），键盘只在结果内移动。
  assert.equal(await js(`document.activeElement.classList.contains('ov-scroll')`), true);
  for (let k = 0; k < 10; k++) await tap('ArrowLeft'); // 选中一个不在搜索结果里的页（2.svg）
  assert.equal(await js(`document.querySelector('#overview .ov-item.is-hot').dataset.i`), '2');
  await tap('/');
  assert.equal(await js(`document.activeElement.matches('#overview .ov-find input')`), true);
  assert.equal(await js(`document.querySelector('#overview .ov-find input').placeholder`), 'Search file names');
  const titles = () => js(`[...document.querySelectorAll('#overview .ov-item')].map(n=>n.title).sort().join()`);
  await cdp('Input.insertText', { text: '1' });
  await wait(
    async () =>
      (await titles()) === '1.svg,10.svg,11.svg,12.svg,13.svg,14.svg,15.svg,16.svg,17.svg,18.svg,19.svg,21.svg',
  );
  assert.equal(
    await js(`document.querySelector('#overview .ov-item.is-hot').title`),
    '1.svg',
    'Selection moves to the first result',
  );
  await tap('Enter');
  assert.equal(await js(`document.activeElement.classList.contains('ov-scroll')`), true, 'Enter returns to the list');
  await tap('ArrowRight');
  assert.equal(
    await js(`document.querySelector('#overview .ov-item.is-hot').title`),
    '10.svg',
    'Keyboard moves within the results',
  );
  // 搜索框内 Esc：先清空并回到列表（界面不关闭），列表复原、选中回到当前页；再按一次才关闭。
  await tap('/');
  await tap('Escape');
  await delay(100);
  assert.equal(await sheetOpen('overview'), true);
  assert.equal(await js(`document.querySelector('#overview .ov-find input').value`), '');
  assert.equal(await js(`document.activeElement.classList.contains('ov-scroll')`), true);
  await wait(async () => (await titles()).split(',').length > 12);
  assert.equal(await js(`document.querySelector('#overview .ov-item.is-hot').dataset.i`), '12');
  // 没有结果：提示并给出一键清除；Ctrl+F 也聚焦搜索框。
  await tap('f', 2);
  assert.equal(
    await js(`document.activeElement.matches('#overview .ov-find input')`),
    true,
    'Ctrl+F focuses the search box',
  );
  await cdp('Input.insertText', { text: 'zzz' });
  await wait(() => js(`!document.querySelector('#overview .ov-none').hidden`));
  assert.equal(await js(`document.querySelector('#overview .ov-none').textContent`), 'No matching itemsClear search');
  assert.equal(await js(`document.querySelectorAll('#overview .ov-item').length`), 0);
  await shot('sections-overview-none');
  const clr = await rect('#overview .ov-none button');
  await click(clr.x, clr.y);
  await wait(() =>
    js(
      `document.querySelector('#overview .ov-none').hidden&&document.querySelectorAll('#overview .ov-item').length>12`,
    ),
  );
  assert.equal(await js(`document.querySelector('#overview .ov-item.is-hot').dataset.i`), '12');
  // 搜索词只在本次打开期间有效：关闭后再打开即清空。
  await tap('/');
  await cdp('Input.insertText', { text: '2' });
  await tap('Enter');
  await tap('Escape');
  await wait(async () => !(await js(`document.getElementById('overview').open`)));
  await tap('v');
  await wait(() => sheetOpen('overview'));
  assert.equal(await js(`document.querySelector('#overview .ov-find input').value`), '');
  await tap('Escape');
  await wait(async () => !(await js(`document.getElementById('overview').open`)));
  // 各种窗口宽度下，两个全屏界面的标题行（含搜索框）都不溢出。
  for (const width of [360, 500, 800]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
    await delay(150);
    for (const [k, id] of [
      ['v', 'overview'],
      ['c', 'shelfOverview'],
    ]) {
      await tap(k);
      await wait(() => sheetOpen(id));
      await delay(200);
      assert.ok(
        await js(
          `[...document.querySelectorAll('#${id} .ov-head > *')].every(e=>{const r=e.getBoundingClientRect();return !r.width||r.left>=-.5&&r.right<=innerWidth+.5;})`,
        ),
        id + ' title row fits at ' + width,
      );
      assert.ok(
        await js(`document.querySelector('#${id} .ov-find').getBoundingClientRect().width>=100`),
        id + ' search box usable at ' + width,
      );
      if (width === 360) await shot(id + '-narrow');
      await tap('Escape');
      await wait(async () => !(await js(`document.getElementById('${id}').open`)));
    }
  }
  await cdp('Emulation.clearDeviceMetricsOverride');
  await delay(150);
  await js('reader.focus()');
  // ==== 5. 全屏书架书签：成组显示（一格一个书签，按位置排序）、搜索（作品名 / 文件名）、点书签跳过去 ====
  await tap('c');
  await wait(() => sheetOpen('shelfOverview'));
  await delay(200);
  const sm = () => js(`[...document.querySelectorAll('#shelfOverview .ov-mark')].map(n=>n.getAttribute('aria-label'))`);
  assert.deepEqual(await sm(), [
    'Sections · Page 4',
    'Sections · Page 9',
    'Sections · Page 15',
    'Sections · Page 21',
    'Sections · Page 21',
  ]);
  assert.equal(
    await js(`document.querySelector('#shelfOverview .ov-find input').placeholder`),
    'Search titles, file names',
  );
  await tap('/');
  await cdp('Input.insertText', { text: '8.svg' });
  await wait(async () => (await sm()).length === 1);
  assert.deepEqual(await sm(), ['Sections · Page 9'], 'The file name matches too');
  await js(
    `(()=>{const q=document.querySelector('#shelfOverview .ov-find input');q.value='sections';q.dispatchEvent(new Event('input'));})()`,
  );
  await wait(async () => (await sm()).length === 5);
  await js(
    `(()=>{const q=document.querySelector('#shelfOverview .ov-find input');q.value='nothing here';q.dispatchEvent(new Event('input'));})()`,
  );
  await wait(() => js(`!document.querySelector('#shelfOverview .ov-none').hidden`));
  assert.equal((await sm()).length, 0);
  await tap('Escape');
  await tap('Escape');
  await wait(async () => !(await js(`document.getElementById('shelfOverview').open`)));
  await tap('c');
  await wait(() => sheetOpen('shelfOverview'));
  await delay(200);
  p = await js(
    `(()=>{const r=document.querySelectorAll('#shelfOverview .ov-mark')[2].getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`,
  );
  await click(p.x, p.y);
  await wait(async () => !(await js(`document.getElementById('shelfOverview').open`)));
  await wait(async () => JSON.stringify(await center()) === '[14,0.5]', 'Clicking a bookmark slides to it');
  await js('reader.focus()');
  // ==== 8. 自定义封面 ====
  // 长条页上加一个书签：封面按卡片比例（高:宽 1.42）以书签位置为中心截取。
  await js(`reader.scrollTop=${Z + 29 * ph}+reader.clientWidth*5*.6-reader.clientHeight/2`);
  await wait(() => js(`document.querySelector('#reader [data-name="29.svg"] img')?.naturalHeight===4000`));
  await js(`reader.scrollTop=${Z + 29 * ph}+reader.clientWidth*5*.6-reader.clientHeight/2`);
  await delay(200);
  await hold();
  await said('Bookmark added');
  // 另一本没有书签的书。
  await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Plain',{create:true});
    for(const [name,body] of ${JSON.stringify(pics.slice(0, 3))}){const out=await (await dir.getFileHandle(name,{create:true})).createWritable();await out.write(body);await out.close();}
    window.showDirectoryPicker=async()=>dir;const b=document.createElement('button');b.dataset.act='folder';document.body.append(b);b.click();b.remove();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(async () => !!(await record('Plain')));
  const sections = await record(),
    fp = JSON.stringify(sections.fp);
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open'));
  const card = (t) =>
    `[...document.querySelectorAll('#books .book')].find(b=>b.querySelector('.pick').getAttribute('aria-label')==='${t}')`;
  await wait(() =>
    js(
      `!!${card('Sections')}?.querySelector('.cover img')?.complete&&!!${card('Plain')}?.querySelector('.cover img')?.complete`,
    ),
  );
  await wait(async () => !!(await record()).fp?.thumb);
  await js(
    `window.__plain=${card('Plain')}.querySelector('.cover img');window.__old=${card('Sections')}.querySelector('.cover img').src`,
  );
  // 卡片的操作按钮多了「设置封面」，按钮换行也不溢出卡片。
  const coverBtn = (t) =>
    js(
      `__hover(${card(t)}).querySelector('.actions .more').click();[...cardMenu.querySelectorAll('[role=menuitem]')].find(x=>x.textContent==='Set cover').click()`,
    );
  const over = await js(
    `(()=>{const el=${card('Sections')},r=el.getBoundingClientRect();return [...__hover(el).querySelectorAll('.actions button')].every(b=>{const q=b.getBoundingClientRect();return q.left>=r.left-.5&&q.right<=r.right+.5;});})()`,
  );
  assert.ok(over, 'Card actions stay inside the card');
  // 没有书签的书：提示先添加书签，不提供其他来源。
  await coverBtn('Plain');
  await wait(() => js(`document.querySelector('.cover-pick')?.open`));
  assert.equal(
    await js(`document.querySelector('.cover-pick .cp-hint').textContent`),
    'This book has no bookmarks yet. Add a bookmark first, then pick it here.',
  );
  assert.equal(await js(`document.querySelectorAll('.cover-pick .cp-item').length`), 0);
  assert.equal(await js(`document.querySelector('.cover-pick .cp-foot button').disabled`), true);
  await tap('Escape');
  await wait(() => js(`!document.querySelector('.cover-pick').open`));
  assert.equal(await js('shelf.open'), true, 'Esc closes only the picker');
  // 列出本书全部书签的缩略图，点选即设为封面。
  await coverBtn('Sections');
  await wait(() => js(`document.querySelector('.cover-pick')?.open`));
  assert.deepEqual(
    await js(`[...document.querySelectorAll('.cover-pick .cp-item')].map(b=>b.getAttribute('aria-label'))`),
    ['Page 4', 'Page 9', 'Page 15', 'Page 21', 'Page 21', 'Page 30'],
  );
  assert.equal(
    await js(`document.querySelector('.cover-pick .cp-foot button').disabled`),
    true,
    'Nothing to reset yet',
  );
  await shot('cover-pick');
  await js(`[...document.querySelectorAll('.cover-pick .cp-item')].at(-1).click()`);
  await wait(async () => !!(await record()).customCover);
  await said('Cover set');
  const custom = await js(
    `${store}.then(async({storage})=>{const t=await storage().thumbs.get(${JSON.stringify(sections.id + ':custom')});return t&&[t.blob.type,t.w,t.h];})`,
  );
  assert.deepEqual(custom, ['image/webp', 320, 454], 'Cropped around the bookmark at the cover ratio');
  assert.equal(JSON.stringify((await record()).fp), fp, 'The custom cover does not touch the recognition fingerprint');
  // 只更新这一张卡片：它的封面换成新图，其他卡片的封面节点不动。
  await wait(() =>
    js(
      `${card('Sections')}.querySelector('.cover img')?.src!==window.__old&&!!${card('Sections')}.querySelector('.cover img')?.complete`,
    ),
  );
  assert.equal(await js('window.__plain.isConnected'), true, 'Other cards are left alone');
  // 删除那个书签后封面不变。
  await js(`${store}.then(()=>0)`);
  await js(`shelf.close()`);
  await wait(() => js('!shelf.open'));
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open'));
  await js(
    `[...document.querySelectorAll('#books .book .pick')].find(p=>p.getAttribute('aria-label')==='Sections').click()`,
  );
  await wait(() => js('!shelf.open'));
  await js('reader.focus()');
  await menu(300, 400);
  p = await rect('.bm-item:last-child .bm-thumb');
  await mouse('mouseMoved', p.x, p.y);
  p = await rect('.bm-item:last-child .bm-del');
  await click(p.x, p.y);
  await wait(async () => (await record()).bookmarks.length === 5);
  await closeMenu();
  assert.ok(
    (await record()).customCover && (await thumbKeys()).includes(sections.id + ':custom'),
    'Deleting the bookmark keeps the custom cover',
  );
  // 重置封面：恢复默认封面，自定义封面的小图删除，同样只更新这一张卡片。
  await js(`barTitle.click()`);
  await wait(() => js('shelf.open'));
  await wait(() =>
    js(
      `!!${card('Sections')}?.querySelector('.cover img')?.complete&&!!${card('Plain')}?.querySelector('.cover img')?.complete`,
    ),
  );
  await js(
    `window.__plain=${card('Plain')}.querySelector('.cover img');window.__old=${card('Sections')}.querySelector('.cover img').src`,
  );
  await coverBtn('Sections');
  await wait(() => js(`document.querySelector('.cover-pick')?.open`));
  assert.equal(await js(`document.querySelector('.cover-pick .cp-foot button').textContent`), 'Reset cover');
  await js(`document.querySelector('.cover-pick .cp-foot button').click()`);
  await wait(async () => !(await record()).customCover);
  await said('Cover reset to the default');
  assert.ok(!(await thumbKeys()).includes(sections.id + ':custom'));
  await wait(() =>
    js(
      `${card('Sections')}.querySelector('.cover img')?.src!==window.__old&&!!${card('Sections')}.querySelector('.cover img')?.complete`,
    ),
  );
  assert.equal(await js('window.__plain.isConnected'), true, 'Other cards are left alone');
  assert.equal(JSON.stringify((await record()).fp), fp, 'Fingerprint unchanged');
  await shot('cover-reset');
  // 再设一次（备份测试用）。
  await coverBtn('Sections');
  await wait(() => js(`document.querySelector('.cover-pick')?.open`));
  await js(`document.querySelector('.cover-pick .cp-item').click()`);
  await wait(async () => !!(await record()).customCover);
  await said('Cover set');
  await js('shelf.close()');
  await wait(() => js('!shelf.open'));
  // ==== 10. 备份：书签与自定义封面随书目和缩略图导出，替换导入后恢复；旧存档里书签上的 end 字段原样保留、不再读写 ====
  await js(`document.querySelector('[data-act="settings"]').click()`);
  await wait(() => js('document.getElementById("settings").open'));
  await js(
    `window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async b=>{window.saved=b;},close:async()=>{window.savedDone=true;}})});(async()=>{settings.querySelector('[data-id=storage] button').click();const p=document.getElementById('storage');for(let i=0;i<200&&!p.open;i++)await new Promise(r=>setTimeout(r,10));p.querySelector('[data-id=bakExport] button').click();})()`,
  );
  const data = JSON.parse(await wait(() => js('window.savedDone&&window.saved.text()')));
  const sb = data.books.find((b) => b.title === 'Sections'),
    mark = sb.bookmarks.find((m) => m.page === '8.svg');
  assert.equal(sb.bookmarks.length, 5);
  assert.equal(mark.f, (await record()).bookmarks.find((m) => m.page === '8.svg').f);
  assert.ok(sb.customCover?.bm);
  const dkeys = data.thumbs.map((x) => x.key);
  assert.ok(
    dkeys.includes(sb.id + ':custom') && dkeys.includes(sb.id + ':bm:' + mark.id),
    'Custom cover and bookmark thumbnails are exported',
  );
  await js(`document.getElementById('storage').close();settings.close()`);
  await js(
    `window.showOpenFilePicker=async()=>[{getFile:async()=>new File([window.saved],'backup.json',{type:'application/json'})}];document.querySelector('[data-act="settings"]').click()`,
  );
  await wait(() => js('document.getElementById("settings").open'));
  await js(
    `(async()=>{settings.querySelector('[data-id=storage] button').click();const p=document.getElementById('storage');for(let i=0;i<200&&!p.open;i++)await new Promise(r=>setTimeout(r,10));p.querySelector('[data-id=bakImport] button').click();})()`,
  );
  await wait(() => js(`document.querySelector('dialog.bak-ask')?.open`));
  await js(`window.before=1;document.querySelector('.bak-ask .bak-actions .danger').click()`);
  await js(`document.querySelector('.bak-ask .bak-actions .danger').click()`);
  await wait(() => js('!window.before&&document.readyState==="complete"'));
  await wait(async () => {
    const b = await record();
    return b && b.customCover && b.bookmarks.length === 5;
  });
  const back = await thumbKeys();
  assert.ok(back.includes(sb.id + ':custom') && back.includes(sb.id + ':bm:' + mark.id), 'Thumbnails restored');
  t.pass(
    'hold F adds a bookmark, hold Shift+F only forwards to ctx.range.mark (a stub here; the panel button, too); panel buttons, one cell per bookmark, jump and delete; thumbnail strip badges and in-page ticks (only the changed page redrawn), full-screen thumbnail badges, full-screen search (/, Ctrl+F, Esc clears first, no-match hint with clear, results-only navigation, cleared on close), shelf bookmark search by title / file name and jump, custom cover (bookmark picker, reset, crop at bookmark, no fingerprint change, one card updated, survives bookmark deletion, no-bookmark hint), backup export / replace import',
  );
} finally {
  await t.close();
}
