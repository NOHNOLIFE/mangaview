// 顶部工具栏与底部总控栏（总控栏的布局与控件另见 controlbar.browser.mjs）：边缘悬停弹出、离开收起、设置项、两行面板的布局与窄窗口收进「⋯」、阅读键位。框架见 tests/harness.mjs。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openBrowser, dwell } from './harness.mjs';

const t = await openBrowser({ name: 'toolbar' });
const { cdp, js, wait, delay, origin } = t;
try {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  await js(`localStorage.setItem('mv2:shelfmarks','false')`);
  await cdp('Page.reload');
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Toolbar book',{create:true});
    for(let i=0;i<12;i++){const out=await (await dir.getFileHandle(i+'.svg',{create:true})).createWritable();await out.write('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="teal"/></svg>');await out.close();}
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() =>
    js(`bookTitle.textContent==='Toolbar book'&&!!document.querySelector('#reader [data-name="0.svg"] img')`),
  );
  const height = await js('innerHeight'),
    width = await js('innerWidth'),
    move = (x, y = height / 2) => cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  const geometry = () => js('JSON.stringify([reader.getBoundingClientRect(),reader.clientWidth,reader.scrollTop])');
  const box = (sel) =>
    js(
      `(()=>{const r=document.querySelector('${sel}').getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height,x:r.left+r.width/2,y:r.top+r.height/2};})()`,
    );
  const shot = async (name) => {
    if (process.env.MV_SHOTS)
      await writeFile(
        join(process.env.MV_SHOTS, name + '.png'),
        Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'),
      );
  };
  const settle = (sel) =>
    js(`Promise.all(document.querySelector('${sel}').getAnimations().map(a=>a.finished)).then(()=>true)`);
  // 顶缘悬停约 120ms 弹出；面板浮在正文上，不改变阅读区几何。
  await js('reader.scrollTop=400');
  await delay(100);
  const before = await geometry();
  assert.equal(await js('bar.hidden'), true);
  await move(400, 400);
  const shownBar =
    '!bar.hidden&&document.getElementById("toolbar").classList.contains("open")&&tab.getAttribute("aria-expanded")==="true"';
  const waited = await dwell(t, shownBar, () => move(400, 2));
  assert.ok(waited >= 40, 'Edge needs a short dwell: ' + waited);
  await wait(() => js(shownBar));
  await settle('#bar');
  await settle('#barTitle');
  assert.equal(await geometry(), before, 'Panel overlays the reader without resizing it');
  // 顶部居中的一块两行面板（BAR_H 高，离顶缘 BAR_GAP）：上行一排图标按钮（收起文字但有悬停提示），下行是名称区。
  const panel = await box('#bar'),
    view = await box('#reader');
  assert.equal(panel.top, 12);
  assert.ok(Math.abs(panel.x - view.x) <= 1, 'Toolbar is centred');
  assert.equal(panel.height, 108, 'Panel height is BAR_H');
  assert.equal(
    await js(
      `new Set([...bar.querySelectorAll('.bar-tools > .tb')].filter(b=>!b.hidden).map(b=>Math.round(b.getBoundingClientRect().top))).size`,
    ),
    1,
    'One row of tool buttons',
  );
  assert.deepEqual(
    await js(`['bookmarks','shelfmarks','settings'].map(a=>document.querySelector('#bar [data-act="'+a+'"]').hidden)`),
    [false, false, false],
  );
  assert.equal(
    await js(
      `[...bar.querySelectorAll('.tb')].filter(b=>!b.hidden).every(b=>{const s=b.querySelector('span');return s.textContent.trim()&&b.title===s.textContent&&s.getBoundingClientRect().width<=1;})`,
    ),
    true,
  );
  for (const id of ['bookTitle', 'bookMeta'])
    assert.ok(
      await js(`bar.contains(${id})&&barTitle.contains(${id})&&!bar.querySelector('.bar-tools').contains(${id})`),
    );
  assert.ok(
    await js(`bar.contains(barProgress)&&!barTitle.contains(barProgress)`),
    'Progress line belongs to the panel',
  );
  const heading = await box('#barTitle'),
    tools = await box('.bar-tools');
  assert.ok(
    heading.top >= tools.bottom && heading.bottom <= panel.bottom && heading.height === 44 && tools.height === 44,
    'Title row under the tool row, inside the panel: ' + JSON.stringify([tools, heading]),
  );
  assert.ok(
    Math.abs(heading.left - panel.left - 9) <= 1 && Math.abs(panel.right - heading.right - 9) <= 1,
    'Title row spans the panel',
  );
  assert.ok(tools.top < heading.top, 'Tools next to the window edge, title next to the page');
  const progress = await box('.bar-progress');
  assert.ok(
    progress.height <= 3 && Math.abs(progress.bottom - (panel.bottom - 1)) <= 1 && progress.left >= panel.left,
    'Progress is a thin line on the inside of the bottom edge: ' + JSON.stringify(progress),
  );
  // 点击工具栏不穿透到阅读区（点击正文会翻屏）。
  const scrolled = await js('reader.scrollTop'),
    sep = await box('#bar .sep');
  for (const type of ['mousePressed', 'mouseReleased'])
    await cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x: sep.x, y: sep.y });
  await delay(150);
  assert.equal(await js('reader.scrollTop'), scrolled, 'Click on the panel does not reach the reader');
  // 离开约 450ms 后淡出收起。
  const left = Date.now();
  await move(600, 600);
  await delay(200);
  assert.equal(await js('bar.hidden'), false, 'Stays open briefly after leaving');
  await wait(() => js('bar.classList.contains("leaving")'));
  await wait(() => js('bar.hidden'));
  assert.ok(Date.now() - left >= 400);
  assert.equal(await js('barTitle.offsetParent'), null, 'The name area leaves with the panel');
  // 弹出后指针不经过面板直接移走也会收起。
  await move(5, 2);
  await wait(() => js('!bar.hidden'));
  await move(5, 500);
  await wait(() => js('bar.hidden'));
  // 拖动中不触发；有对话框时不触发。
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 2, buttons: 1, button: 'left' });
  await delay(300);
  assert.equal(await js('bar.hidden'), true, 'No popup while dragging');
  await move(400, 500);
  await js('help.showModal()');
  await move(400, 2);
  await delay(300);
  assert.equal(await js('bar.hidden'), true, 'No popup over a dialog');
  await js('help.close()');
  await move(400, 500);
  // Esc 收起，T 切换。
  const vk = { Escape: 27, Enter: 13, t: 84 };
  const key = async (k, code) => {
    for (const type of ['keyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', {
        type,
        key: k,
        code,
        windowsVirtualKeyCode: vk[k],
        text: type === 'keyDown' ? (k.length === 1 ? k : k === 'Enter' ? '\r' : undefined) : undefined,
      });
  };
  // T 同时开关顶部工具栏和底部总控栏：任一个没显示时两者都显示，否则都收起；按 T 打开的不随指针移动收起。
  const both = () =>
    js(
      '[!bar.hidden&&!bar.classList.contains("leaving"),!controlbar.hidden&&!controlbar.classList.contains("leaving")]',
    );
  await js('reader.focus()');
  await key('t', 'KeyT');
  await wait(async () => (await both()).join() === 'true,true', 'T shows both');
  await move(400, 300);
  await move(420, 500);
  await delay(700);
  assert.deepEqual(await both(), [true, true], 'Opened with T: they stay while the mouse moves');
  // 名称区：工具栏下方一行「书名 · 当前页 / 总页数 · 进度」，最小约 320px 宽。
  await settle('#barTitle');
  const named = await js(
    `(()=>{const r=barTitle.getBoundingClientRect(),a=bookTitle.getBoundingClientRect(),m=bookMeta.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height),row:Math.abs(a.bottom-m.bottom)<3&&a.right<=m.left,meta:bookMeta.textContent,dot:getComputedStyle(bookMeta,'::before').content,role:barTitle.getAttribute('role'),tab:barTitle.tabIndex};})()`,
  );
  assert.ok(named.w >= 319 && named.h === 44 && named.row, 'One line, full panel width: ' + JSON.stringify(named));
  assert.match(named.meta, /^\d+ \/ 12 · \d+%$/, 'Current page / total · progress');
  assert.deepEqual([named.role, named.tab], ['button', 0]);
  await shot('toolbar-name');
  // 页码与进度在右端、书名在左：滚动时数字变化不推动书名（书名的左缘与宽度、进度的右缘都不变）。
  {
    const at = () =>
      js(
        `(()=>{const r=e=>{const b=e.getBoundingClientRect();return [b.left,b.right,b.width].join();};return {title:r(bookTitle),meta:r(bookMeta),text:bookMeta.textContent,end:bookMeta.getBoundingClientRect().right<=barTitle.getBoundingClientRect().right-15};})()`,
      );
    await js('reader.scrollTop=0');
    await wait(() => js(`/^1 \\//.test(bookMeta.textContent)`));
    const first = await at();
    await js('reader.scrollTop=reader.scrollHeight');
    await wait(() => js(`/^12 \\//.test(bookMeta.textContent)`));
    const last = await at();
    assert.notEqual(first.text, last.text);
    assert.equal(last.title, first.title, 'Title does not move when the numbers change');
    assert.equal(last.meta.split(',')[1], first.meta.split(',')[1], 'Meta keeps its right edge');
    assert.ok(first.end, 'Meta at the right end');
    await js('reader.scrollTop=400');
  }
  // 名称区悬停或键盘聚焦：左侧书架图标变色并填满底色（提示可以点击），名称区、图标、书名的尺寸与位置都不变。
  {
    const look = () =>
      js(
        `(()=>{const i=barTitle.querySelector(':scope>.i'),s=getComputedStyle(i),r=e=>{const b=e.getBoundingClientRect();return [b.left,b.top,b.width,b.height].map(v=>Math.round(v*10)/10).join();};return {color:s.color,bg:s.backgroundColor,shadow:s.boxShadow,boxes:[r(barTitle),r(i),r(bookTitle),r(bookMeta)].join('|')};})()`,
      );
    const still = () =>
      js('Promise.all(barTitle.querySelector(":scope>.i").getAnimations().map(a=>a.finished)).then(()=>true)');
    const rest = await look(),
      n = await box('#barTitle');
    assert.equal(rest.bg, 'rgba(0, 0, 0, 0)', 'No icon background at rest');
    await move(n.x, n.y);
    await delay(250);
    await still();
    const hot = await look();
    assert.notEqual(hot.color, rest.color, 'Hover: the icon changes colour');
    assert.notEqual(hot.bg, 'rgba(0, 0, 0, 0)', 'Hover: the icon background is filled');
    assert.equal(
      hot.bg,
      await js('getComputedStyle(barTitle.querySelector(":scope>.i")).boxShadow.match(/rgb[^)]*\\)/)[0]'),
    );
    assert.equal(hot.boxes, rest.boxes, 'Hover changes no size or position');
    await shot('toolbar-name-hover');
    await move(400, 300);
    await delay(250);
    await still();
    assert.deepEqual(await look(), rest, 'Back to normal after leaving');
    // 键盘聚焦（Tab 键交互之后）同样高亮。
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Shift',
      code: 'ShiftLeft',
      windowsVirtualKeyCode: 16,
    });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
    await js('barTitle.focus()');
    assert.equal(await js('barTitle.matches(":focus-visible")'), true);
    await delay(250);
    await still();
    const focused = await look();
    assert.deepEqual(
      [focused.color, focused.bg, focused.boxes],
      [hot.color, hot.bg, rest.boxes],
      'Keyboard focus looks like hover',
    );
    await js('reader.focus()');
  }
  await key('t', 'KeyT');
  await wait(async () => (await both()).join() === 'false,false', 'T hides both');
  // 只显示了其中一个（底缘弹出的总控栏）：T 把两者都显示。
  await move(400, height - 3);
  await wait(() => js('!controlbar.hidden'), 'control bar from the edge');
  await js('reader.focus()');
  await key('t', 'KeyT');
  await wait(async () => (await both()).join() === 'true,true', 'T with one of them showing shows both');
  await key('Escape', 'Escape');
  await wait(async () => (await both()).join() === 'false,false', 'Esc hides both');
  await move(400, 500);
  // 点击名称区 = 「书架」按钮；键盘聚焦后 Enter 同样打开。
  await key('t', 'KeyT');
  await wait(async () => (await both()).join() === 'true,true');
  await settle('#barTitle');
  {
    const n = await box('#barTitle');
    await move(n.x, n.y);
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x: n.right - 20, y: n.y });
  }
  await wait(() => js('shelf.open'), 'clicking the name area opens the shelf');
  await js('shelf.close()');
  await key('Escape', 'Escape');
  await key('t', 'KeyT');
  await wait(async () => (await both()).join() === 'true,true');
  await js('notice.textContent="";barTitle.focus()');
  await key('Enter', 'Enter');
  await wait(() => js('shelf.open'), 'Enter on the name area opens the shelf');
  assert.equal(await js('notice.textContent.includes("ookmark")'), false, 'Enter there is not the bookmark key');
  await js('shelf.close()');
  await js('reader.focus()');
  await key('Escape', 'Escape');
  await wait(async () => (await both()).join() === 'false,false');
  // 左上角不再有常驻的菜单按钮：平时透明且不接收鼠标，悬停该处不弹出。
  assert.deepEqual(await js(`[getComputedStyle(tab).opacity,getComputedStyle(tab).pointerEvents]`), ['0', 'none']);
  const tabBox = await box('#tab');
  await move(tabBox.x, tabBox.y + 46); // 顶缘触发区（48px）以下
  await move(tabBox.x, tabBox.y + 36);
  await delay(300);
  assert.equal(await js('bar.hidden'), true, 'No hover target in the top-left corner');
  // 关闭 edgeTop 后顶缘不再弹出；键盘仍可用：Tab 聚焦到菜单按钮时显示，回车打开工具栏并把焦点移到第一个按钮。
  await js(`localStorage.setItem('mv2:edgeTop','false')`);
  await move(400, 2);
  await delay(400);
  assert.equal(await js('bar.hidden'), true, 'edgeTop off disables the edge popup');
  await move(400, 500);
  await js('reader.focus()');
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await wait(() => js('document.activeElement===tab&&getComputedStyle(tab).opacity==="1"'));
  await key('Enter', 'Enter');
  await wait(() => js('!bar.hidden&&document.activeElement===bar.querySelector(".tb")'));
  await key('Escape', 'Escape');
  await wait(() => js('bar.hidden'));
  await js(`localStorage.removeItem('mv2:edgeTop')`);

  // 底缘总控栏：贴近底缘稍停弹出；左区为 上一本 / 到顶部 / 到底部 / 下一本（图标按钮，名称在 aria-label 与悬停提示；上一本 / 下一本不设 title，悬停弹出书详情框），到首尾时不变成切书按钮；离开后收起。
  const [prev, toTop, toEnd, next, barName] = await js(
    `import('./src/core/lang.mjs').then(m=>['prev','toTop','toEnd','next','controlBar'].map(k=>m.translate(k,document.documentElement.lang)))`,
  );
  const labels = () =>
    js(
      `[...controlbar.querySelectorAll('[data-act]')].map(b=>[b.dataset.act,b.getAttribute('aria-label'),b.title,b.disabled])`,
    );
  const press = async (act) => {
    const b = await box(`#controlbar [data-act="${act}"]`);
    await move(b.x, b.y);
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x: b.x, y: b.y });
  };
  assert.equal(await js('controlbar.getAttribute("aria-label")'), barName);
  await js('reader.scrollTop=1500');
  const waited2 = await dwell(t, '!controlbar.hidden', () => move(400, height - 3));
  assert.ok(waited2 >= 40, 'Bottom edge needs a short dwell: ' + waited2);
  await settle('#controlbar');
  // 只有一本书：上一本 / 下一本变灰（窄时书首 / 书尾在「⋯」里，按名称比）。
  assert.deepEqual(
    (await labels()).sort((a, b) => a[0].localeCompare(b[0])),
    [
      ['next', next, '', true],
      ['prev', prev, '', true],
      ['toEnd', toEnd, toEnd, false],
      ['toStart', toTop, toTop, false],
    ],
  );
  // 位置（当前页 / 总页数 · 进度）在顶部名称区。
  const posText = () => js('bookMeta.textContent');
  assert.match(await posText(), /^\d+ \/ 12 · \d+%$/, 'Position: read / total · progress');
  const lefts = () => js(`[...controlbar.querySelectorAll('.cb-btn,.cb-sep')].map(e=>e.getBoundingClientRect().left)`),
    mid = await lefts();
  assert.equal(await js('controlbar.classList.contains("compact")'), false, 'Everything fits at 800px');
  await shot('controlbar-800');
  const end = await box('#controlbar');
  assert.ok(Math.abs(end.x - view.x) <= 1 && end.bottom <= height - 10, 'Centred at the bottom');
  await press('toEnd');
  await wait(() => js('reader.scrollHeight-reader.scrollTop-reader.clientHeight<=1'));
  await wait(async () => (await labels())[2][3] === true);
  assert.equal((await labels())[2][1], toEnd, 'Still “jump to end” at the end');
  assert.equal(await posText(), '12 / 12 · 100%', 'At the end: n / n');
  await delay(250);
  const atEndLefts = await lefts(); // 等按下的缩放过渡结束
  assert.deepEqual(atEndLefts, mid, 'Buttons keep their place at the end');
  await press('toStart');
  await wait(() => js('reader.scrollTop===0'));
  await wait(async () => (await labels())[1][3] === true);
  assert.equal(await posText(), '1 / 12 · 0%');
  await delay(250);
  assert.deepEqual(await lefts(), atEndLefts, 'Start and end: every control keeps its left position');
  assert.equal(await js('document.activeElement===reader'), true, 'Buttons hand focus back to the reader');
  await move(400, 400);
  await wait(() => js('controlbar.hidden'));
  // 点击正文只翻屏：上 / 下 15% 不再跳首尾。
  for (const y of [20, height - 20]) {
    const top = await js('reader.scrollTop=600');
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x: 600, y });
    // 翻屏是滑过去的：等到位。
    await wait(
      () => js('reader.scrollTop===600+Math.max(1,reader.clientHeight-64)'),
      'Right half pages forward at y=' + y,
    );
    await move(400, 400);
    await wait(() => js('controlbar.hidden&&bar.hidden'));
  }
  await js(`localStorage.setItem('mv2:edgeBottom','false')`);
  await move(400, height - 3);
  await delay(400);
  assert.equal(await js('controlbar.hidden'), true, 'edgeBottom off disables the bottom bar');
  // 面板避开窗口控件覆盖区（--top），窄窗口时换行，内容不超出面板和窗口。
  await js(`localStorage.removeItem('mv2:edgeBottom')`);
  await cdp('Page.reload');
  await wait(() => js(`bookTitle.textContent==='Toolbar book'`));
  await js('tab.click()');
  await wait(() => js('!bar.hidden'));
  await js(`document.documentElement.style.setProperty('--top','40px')`);
  await settle('#bar');
  assert.equal((await box('#bar')).top, 52);
  assert.equal((await box('#tab')).top, 48);
  // 任何宽度下面板高度都是 BAR_H、一行不换行不溢出；放不下时按固定顺序把次要按钮收进「⋯」（弹层里按钮带文字、点击照常工作），一组全被收起时分隔线不显示。
  await js(`document.documentElement.style.removeProperty('--top')`);
  const order = [
    'github',
    'help',
    'clone',
    'files',
    'folder',
    'fit',
    'sort',
    'refresh',
    'shelfmarks',
    'preview',
    'full',
  ];
  const fits = (w) =>
    js(`(()=>{const b=bar.getBoundingClientRect(),t=barTitle.getBoundingClientRect(),row=bar.querySelector('.bar-tools'),more=row.querySelector('[data-id="more"]'),pop=bar.querySelector('.bar-more-pop');
    const key=e=>e.dataset.act??e.dataset.id,rowItems=[...row.children].filter(e=>!e.hidden);
    const inRow=rowItems.filter(e=>e.matches('.tb')&&e!==more),packed=[...pop.children].filter(e=>!e.hidden);
    const inside=rowItems.every(e=>{const r=e.getBoundingClientRect();return r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom;});
    const edge=rowItems[0].matches('.sep')||rowItems.at(-1).matches('.sep');
    const twice=rowItems.some((e,i)=>e.matches('.sep')&&rowItems[i+1]?.matches('.sep'));
    return {w:b.width,left:b.left,h:b.height,inside,edge,twice,rows:new Set(inRow.concat(more??[]).map(e=>e.offsetTop)).size,fit:b.left>=0&&b.right<=${w}&&t.left>=0&&t.right<=${w},
      overflow:row.scrollWidth<=row.clientWidth&&barTitle.scrollWidth<=barTitle.clientWidth+1,
      packed:packed.map(key).sort((a,b)=>${JSON.stringify(order)}.indexOf(a)-${JSON.stringify(order)}.indexOf(b)),stay:inRow.map(key),more:!!more,moreHidden:more?.hidden??null};})()`);
  let collapsed = -1;
  for (const w of [1400, 700, 500, 360]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 500, deviceScaleFactor: 1, mobile: false });
    await wait(() => js(`innerWidth===${w}`));
    await wait(async () => (await fits(w)).overflow);
    await delay(100);
    const f = await fits(w);
    await shot('toolbar-' + w);
    assert.equal(f.h, 108, 'Height is BAR_H at ' + w + 'px');
    assert.ok(
      f.inside && !f.edge && !f.twice && f.fit && f.overflow,
      'Toolbar fits at ' + w + 'px: ' + JSON.stringify(f),
    );
    assert.equal(f.rows, 1, 'One row at ' + w + 'px');
    // 收起的是 order 里排在前面的若干个（顺序固定），更窄时只会更多；书签、设置从不收起。
    assert.deepEqual(
      f.packed,
      order.slice(0, f.packed.length),
      'Collapse order at ' + w + 'px: ' + JSON.stringify(f.packed),
    );
    assert.ok(f.packed.length >= Math.max(collapsed, 0), 'Narrower collapses more');
    collapsed = f.packed.length;
    assert.ok(f.stay.includes('bookmarks') && f.stay.includes('settings'), 'Bookmarks and settings stay');
    assert.equal(f.more && !f.moreHidden, collapsed > 0, '⋯ appears only when something is collapsed');
    // 与总控栏同宽、同左缘（总控栏弹出后量）。
    if (w === 1400 || w === 360) {
      await move(w / 2, 497);
      await wait(() => js('!controlbar.hidden'));
      await settle('#controlbar');
      const c = await box('#controlbar');
      assert.ok(
        Math.abs(c.width - f.w) <= 1 && Math.abs(c.left - f.left) <= 1,
        'Same width and left edge as the control bar at ' + w + 'px: ' + JSON.stringify([c.width, c.left, f.w, f.left]),
      );
      await move(w / 2, 300);
      await wait(() => js('controlbar.hidden'));
      await move(w / 2, 5);
      await wait(() => js('!bar.hidden'));
    }
  }
  assert.ok(collapsed > 3, 'At 360px several buttons are collapsed: ' + collapsed);
  // 「⋯」悬停弹出（点按钮同样），点了里面的按钮照常执行并收起弹层。
  {
    const m = await box('#bar [data-id="more"]');
    await move(m.x, m.y);
    await wait(() => js('bar.querySelector(".bar-more-pop").matches(":popover-open")'));
    await shot('toolbar-more');
    assert.ok(
      await js(
        `[...bar.querySelectorAll('.bar-more-pop > .tb')].every(e=>{const s=e.querySelector('span');return getComputedStyle(s).clipPath==='none'&&s.getBoundingClientRect().width>8&&e.getBoundingClientRect().height===40;})`,
      ),
      'Collapsed buttons carry their text',
    );
    assert.ok(
      await js('bar.querySelector(".bar-more-pop").contains(bar.querySelector("[data-act=help]"))'),
      'Help is in the pop at 360px',
    );
    const hp = await box('#bar .bar-more-pop [data-act="help"]');
    await move(hp.x, hp.y);
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x: hp.x, y: hp.y });
    await wait(() => js('help.open'), 'A collapsed button works from the pop');
    await js('help.close()');
    await wait(() => js('!bar.querySelector(".bar-more-pop").matches(":popover-open")'));
  }
  // 面板收起时「⋯」弹层同时收起。
  {
    const m = await box('#bar [data-id="more"]');
    await move(m.x, m.y);
    await wait(() => js('bar.querySelector(".bar-more-pop").matches(":popover-open")'));
    await key('Escape', 'Escape');
    await wait(() => js('!bar.querySelector(".bar-more-pop").matches(":popover-open")'));
  }
  await move(180, 250);
  // 窄窗口下总控栏不超出窗口（布局细节见 controlbar.browser.mjs）。
  await js(`document.documentElement.style.removeProperty('--top')`);
  await move(180, 250);
  await move(180, 497);
  await wait(() => js('!controlbar.hidden'));
  await settle('#controlbar');
  await shot('controlbar-360');
  const narrow = await box('#controlbar');
  assert.ok(narrow.left >= 0 && narrow.right <= 360, 'Control bar fits at 360px: ' + JSON.stringify(narrow));
  assert.equal(await js('controlbar.scrollWidth<=controlbar.clientWidth'), true);
  await cdp('Emulation.clearDeviceMetricsOverride');
  await wait(async () => (await js('innerWidth')) === width);
  await move(400, 300);
  await wait(() => js('controlbar.hidden'));

  // 边缘触发区（reader/edge.mjs 的 atEdge）：顶、左、右三边 48px（距边缘 47px 内触发，48px 外不触发），底缘 72px。
  await key('Escape', 'Escape');
  await wait(() => js('bar.hidden&&controlbar.hidden'));
  const zone = async (x, y, shown, yes) => {
    await move(width / 2, height / 2);
    await delay(50);
    await move(x, y);
    await delay(500);
    assert.equal(await js(shown), yes, `Edge at (${x},${y}) → ${yes}`);
    if (yes) {
      await key('Escape', 'Escape');
      await move(width / 2, height / 2);
      await wait(() =>
        js(
          'bar.hidden&&controlbar.hidden&&document.getElementById("shelfmarks").hidden&&document.getElementById("panel").hidden',
        ),
      );
    }
  };
  for (const [x, y, shown, yes] of [
    [400, 48, '!bar.hidden', false],
    [400, 47, '!bar.hidden', true],
    [400, height - 73, '!controlbar.hidden', false],
    [400, height - 72, '!controlbar.hidden', true],
    [48, 400, '!document.getElementById("shelfmarks").hidden', false],
    [47, 400, '!document.getElementById("shelfmarks").hidden', true],
    [width - 49, 400, '!document.getElementById("panel").hidden', false],
    [width - 48, 400, '!document.getElementById("panel").hidden', true],
  ])
    await zone(x, y, shown, yes);
  // 浮出的侧栏底部在底缘触发区内：指针在侧栏上时不弹出总控栏（否则它盖住侧栏底部的格子）。
  for (const [side, x] of [
    ['panel', width - 60],
    ['shelfmarks', 60],
  ]) {
    await move(width / 2, height / 2);
    await move(side === 'panel' ? width - 10 : 10, height / 2);
    await wait(() => js(`!document.getElementById('${side}').hidden`), side + ' floats out');
    await move(x, height / 2);
    await move(x, height - 20);
    await delay(500);
    assert.deepEqual(
      await js(`[document.getElementById('${side}').hidden,controlbar.hidden]`),
      [false, true],
      'No control bar over the floating ' + side,
    );
    await move(width / 2, height / 2);
    await wait(() => js(`document.getElementById('${side}').hidden`));
  }
  // 键位：S / ↓ 向下、W / ↑ 向上按住滚动；D / → 后一屏、A / ← 前一屏；G 不再绑定；F 跳书签（没有书签时提示）。
  await key('Escape', 'Escape');
  await wait(() => js('bar.hidden'));
  await js('reader.focus()');
  const codes = {
    s: ['KeyS', 83],
    w: ['KeyW', 87],
    d: ['KeyD', 68],
    a: ['KeyA', 65],
    g: ['KeyG', 71],
    f: ['KeyF', 70],
    ArrowDown: ['ArrowDown', 40],
    ArrowUp: ['ArrowUp', 38],
    ArrowRight: ['ArrowRight', 39],
    ArrowLeft: ['ArrowLeft', 37],
  };
  const down = (k) =>
    cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: k,
      code: codes[k][0],
      windowsVirtualKeyCode: codes[k][1],
      ...(k.length === 1 ? { text: k } : {}),
    });
  const up = (k) =>
    cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: codes[k][0], windowsVirtualKeyCode: codes[k][1] });
  const step = await js('Math.max(1,reader.clientHeight-64)');
  for (const [k, d] of [
    ['s', 1],
    ['ArrowDown', 1],
    ['w', -1],
    ['ArrowUp', -1],
  ]) {
    const top = await js('reader.scrollTop=2000');
    await down(k);
    await delay(250);
    await up(k);
    await delay(50);
    const now = await js('reader.scrollTop');
    assert.ok(
      d > 0 ? now > top + 20 : now < top - 20,
      k + ' scrolls ' + (d > 0 ? 'down' : 'up') + ': ' + top + ' → ' + now,
    );
  }
  for (const [k, d] of [
    ['d', 1],
    ['ArrowRight', 1],
    ['a', -1],
    ['ArrowLeft', -1],
  ]) {
    await js('reader.scrollTop=2000');
    await down(k);
    await delay(60);
    await up(k);
    await wait(async () => (await js('reader.scrollTop')) === 2000 + d * step);
  }
  await js('notice.textContent=""');
  await js('reader.scrollTop=2000');
  await down('g');
  await delay(60);
  await up('g');
  await delay(150);
  assert.equal(await js('reader.scrollTop'), 2000, 'G does nothing');
  assert.equal(await js('notice.textContent'), '');
  await down('f');
  await delay(60);
  await up('f');
  await wait(() =>
    js(
      `import('./src/core/lang.mjs').then(m=>notice.textContent===m.translate('bmNone',document.documentElement.lang))`,
    ),
  );
  assert.equal(await js('reader.scrollTop'), 2000, 'F no longer turns the page');
  // 按钮等交互控件里的文字不可选中（避免快速点击时误选文字）；输入框照常可选。
  assert.deepEqual(
    await js(
      `['#controlbar .cb-btn','#bar .tb','#views [role=tab]','#empty button','.set-switch,#filterToggle'].map(s=>getComputedStyle(document.querySelector(s)).userSelect)`,
    ),
    ['none', 'none', 'none', 'none', 'none'],
  );
  assert.equal(await js(`getComputedStyle(query).userSelect`), 'text');
  // 系统右键菜单全局屏蔽（输入框、可编辑文本除外）：只 preventDefault、不阻止冒泡，阅读区右键照常打开书签面板。
  {
    await js(`(()=>{window.ctxLog=[];document.addEventListener('contextmenu',e=>ctxLog.push([e.target.id||e.target.localName,e.defaultPrevented]));
      const add=(html)=>{const t=document.createElement('template');t.innerHTML=html;const el=t.content.firstChild;el.style.cssText='position:fixed;left:200px;top:200px;width:160px;height:30px;z-index:99';document.body.append(el);return el;};
      window.ctxTry=(html)=>{const el=add(html);const r=el.getBoundingClientRect();return [el,r.left+r.width/2,r.top+r.height/2];};})()`);
    const right = async (x, y) => {
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      for (const type of ['mousePressed', 'mouseReleased'])
        await cdp('Input.dispatchMouseEvent', {
          type,
          button: 'right',
          buttons: type === 'mousePressed' ? 2 : 0,
          clickCount: 1,
          x,
          y,
        });
      await delay(80);
    };
    const tryOn = async (html) => {
      const [x, y] = await js(`(()=>{const [el,x,y]=ctxTry(${JSON.stringify(html)});window.ctxEl=el;return [x,y];})()`);
      await js('ctxLog.length=0');
      await right(x, y);
      const got = await js('ctxLog.slice()');
      await js('ctxEl.remove()');
      return got;
    };
    // 输入框、多行文本、可编辑文本：保留系统菜单；按钮、复选框、普通文字：屏蔽。
    assert.deepEqual(await tryOn('<input id="cmText" type="text">'), [['cmText', false]], 'Text input keeps the menu');
    assert.deepEqual(await tryOn('<input id="cmSearch" type="search">'), [['cmSearch', false]]);
    assert.deepEqual(await tryOn('<textarea id="cmArea"></textarea>'), [['cmArea', false]]);
    assert.deepEqual(await tryOn('<div id="cmEdit" contenteditable="true">x</div>'), [['cmEdit', false]]);
    assert.deepEqual(
      await tryOn('<input id="cmBox" type="checkbox">'),
      [['cmBox', true]],
      'A checkbox is not a text box',
    );
    assert.deepEqual(await tryOn('<button id="cmBtn">b</button>'), [['cmBtn', true]]);
    assert.deepEqual(await tryOn('<p id="cmP">plain text</p>'), [['cmP', true]], 'Plain text: blocked');
    // 工具栏上：屏蔽。
    await js('tab.click()');
    await wait(() => js('!bar.hidden'));
    await settle('#bar');
    {
      const b = await box('#bar');
      await js('ctxLog.length=0');
      await right(b.x, b.y);
      assert.deepEqual(
        (await js('ctxLog.slice()')).map((x) => x[1]),
        [true],
        'Blocked on the toolbar',
      );
    }
    await key('Escape', 'Escape');
    await wait(() => js('bar.hidden'));
    // 阅读区：屏蔽，事件照常冒泡到书签面板的处理（打开书签面板）。
    await js('ctxLog.length=0');
    await right(width / 2, height / 2);
    await wait(() => js('!document.querySelector(".bm-panel").hidden'), 'right click still opens the bookmark panel');
    assert.deepEqual(await js('ctxLog.map(x=>x[1])'), [true], 'Blocked and still bubbling');
    await key('Escape', 'Escape');
    await wait(() => js('document.querySelector(".bm-panel").hidden'));
  }
  // ---- 窗口副本：点击后先把整套播放设置写入存档、再 window.open（替身）；浏览器标签页里不带窗口特性，应用窗口里是同样大小的 popup。
  {
    await js(
      `window.opened=[];window.open=(...a)=>{opened.push(a);return null;};mvCtx.transport.setScrollRate(2.5);localStorage.removeItem('mv2:play')`,
    );
    await js(`document.querySelector('#bar [data-act="clone"]').click()`);
    assert.deepEqual(
      await js(
        `[opened.length,opened[0][0]===location.href,opened[0][1],opened[0][2]??null,JSON.parse(localStorage.getItem('mv2:play')).scrollRate]`,
      ),
      [1, true, '_blank', 'noopener', 2.5],
      'A new tab after writing the whole set',
    );
    await js(
      `window.mm=matchMedia;matchMedia=()=>({matches:false});document.querySelector('#bar [data-act="clone"]').click()`,
    );
    await wait(() => js('opened.length===2'));
    await js('matchMedia=mm');
    const features = await js('opened[1]?.[2]');
    assert.match(
      String(features),
      /^noopener,popup,width=\d+,height=\d+,left=-?\d+,top=-?\d+$/,
      'An app window opens a popup: ' + JSON.stringify(await js('opened')),
    );
  }
  t.pass(
    'a window copy opens after the playback settings are written, system context menu blocked except in text boxes (bubbling kept, bookmark panel still opens), name area icon highlighted on hover / keyboard focus without moving, 48px edge zone on the top, left and right, 72px at the bottom, T shows / hides the toolbar and the control bar together, name area (one line, 320px, opens the shelf by click or Enter), position shows read / total with stable button positions, no text selection in buttons, top edge popup, centred icon row with tooltips, title row, leave to fade out, no corner menu button, keyboard access, edgeTop off, bottom control bar, click pages only, WCO-safe top, wrapping in narrow windows, Esc / T, WASD / arrow keys',
  );
} finally {
  await t.close();
}
