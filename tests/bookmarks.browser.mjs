// 书签端到端测试：独立临时配置 + OPFS 测试图，不读取用户的书库或浏览器配置。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
import { BAR_H, BAR_GAP } from '../src/reader/limits.mjs';
const t = await openBrowser({ name: 'bookmarks', lang: 'en-US', open: false });
const { cdp, js, wait, delay, shot } = t;
try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `try{localStorage.setItem('mv2:shelfmarks','false');}catch{}`,
  });
  await cdp('Page.navigate', { url: t.origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  // 与默认尺寸 800×1120 相同的图：未加载的页也不会因测量而移位，便于按像素换算位置。
  await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Marked',{create:true});
    for(let i=0;i<30;i++){const out=await (await dir.getFileHandle(i+'.svg',{create:true})).createWritable();
      await out.write('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="hsl('+i*47+',55%,38%)"/><text x="400" y="600" font-size="260" text-anchor="middle" fill="white" font-family="sans-serif">'+i+'</text></svg>');await out.close();}
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js(`document.querySelector('#reader [data-name="0.svg"] img')?.naturalHeight===1120`));
  await js('reader.focus()');
  const H = await js('reader.clientHeight'),
    ph = await js('reader.clientWidth*1.4');
  const Z = BAR_H + 2 * BAR_GAP; // 首页之前的保险区（reader/view.mjs 的 ZONE_H）：页的位置都从它之后算
  const goto = (n, f) => js(`reader.scrollTop=${Z + n * ph + f * ph - H / 2}`);
  const center = async () => {
    await js(
      'new Promise(r=>{let last=-1,n=0,k=0;const f=()=>{const t=reader.scrollTop;if(t===last){if(++n>=3)return r();}else n=0;last=t;if(++k>90)return r();requestAnimationFrame(f);};f();})',
    ); // 跳转是滑过去的（ctx.motion）：等停稳
    return js(
      `(()=>{const c=(reader.scrollTop-${Z}+reader.clientHeight/2)/${ph};return [Math.floor(c),+(c-Math.floor(c)).toFixed(3)];})()`,
    );
  };
  const record = () =>
    js(
      `import('./src/core/store.mjs').then(async({library})=>(await library('getAll')).find(b=>b.id===JSON.parse(localStorage.getItem('mv2:last'))))`,
    );
  const marks = async () => (await record()).bookmarks.map((b) => [b.page, +b.f.toFixed(3)]);
  const text = () => js(`document.getElementById('notice').textContent`);
  const codes = {
    f: ['KeyF', 70, 'f'],
    F: ['KeyF', 70, 'F'],
    g: ['KeyG', 71, 'g'],
    Enter: ['Enter', 13, '\r'],
    Escape: ['Escape', 27, ''],
  };
  // shift：按住 Shift（反向跳转）。
  async function key(name, type, shift = false) {
    const [code, vk, t] = codes[name];
    await cdp('Input.dispatchKeyEvent', {
      type,
      key: name,
      code,
      windowsVirtualKeyCode: vk,
      ...(shift ? { modifiers: 8 } : {}),
      ...(type === 'keyDown' && t ? { text: t } : {}),
    });
  }
  const tap = async (name = 'f', shift = false) => {
    await key(name, 'keyDown', shift);
    await delay(40);
    await key(name, 'keyUp', shift);
  };
  async function hold(name = 'f') {
    await key(name, 'keyDown');
    await delay(320);
    assert.equal(await js('!document.querySelector(".hold").hidden'), true, 'Ring appears while holding');
    assert.equal(await js('document.querySelector(".hold .hold-text").textContent'), 'Keep holding to add a bookmark');
    await delay(380);
    await key(name, 'keyUp');
  }

  // 没有书签时短按给出提示。
  await goto(3, 0.5);
  await tap();
  await wait(async () => (await text()) === 'No bookmarks yet — hold F or Enter to add one');
  // G 不再绑定：长按不添加书签。
  await key('g', 'keyDown');
  await delay(700);
  await key('g', 'keyUp');
  await delay(100);
  assert.equal((await marks()).length, 0, 'G is no longer bound');
  // 长按 G 添加书签，缩略图存进 thumbs store。
  await hold();
  await wait(async () => (await marks()).length === 1);
  assert.deepEqual(await marks(), [['3.svg', 0.5]]);
  assert.equal(await text(), 'Bookmark added');
  assert.ok(await js('document.querySelector(".hold").classList.contains("done")'), 'Completion state is shown');
  await shot('hold-done');
  const book = await record(),
    thumbKey = book.id + ':bm:' + book.bookmarks[0].id;
  const thumb = await wait(() =>
    js(
      `import('./src/core/store.mjs').then(async({thumbs})=>{const t=await thumbs('get','${thumbKey}');return t&&[t.blob.type,t.w,t.h];})`,
    ),
  );
  const W = await js('reader.clientWidth');
  assert.deepEqual(
    thumb,
    ['image/webp', 240, Math.round((240 * H) / W)],
    'Thumbnail crops the viewport-shaped area around the centre',
  );
  // 同一张图内、距离小于半屏：拒绝重复添加。中途松开：取消并按短按处理。
  await goto(3, 0.6);
  await hold();
  await wait(async () => (await text()) === 'There is already a bookmark here');
  assert.equal((await marks()).length, 1);
  await goto(10, 0.25);
  await key('Enter', 'keyDown');
  await delay(250);
  await key('Enter', 'keyUp');
  await wait(async () => (await text()) === 'Back to the first bookmark');
  assert.deepEqual(await center(), [3, 0.5]);
  assert.equal((await marks()).length, 1);
  await goto(10, 0.25);
  await hold('Enter');
  await goto(20, 0.75);
  await hold();
  await wait(async () => (await marks()).length === 3);
  await wait(
    async () =>
      (await js(`import('./src/core/store.mjs').then(({thumbs})=>thumbs('getAllKeys'))`)).filter((k) =>
        k.includes(':bm:'),
      ).length === 3,
  );
  // 短按依次跳到下一个书签，末尾后回到第一个。
  await js('reader.scrollTop=0');
  await tap();
  await wait(async () => (await center())[0] === 3);
  assert.equal(await text(), 'Bookmark 1 / 3');
  await tap();
  await wait(async () => (await center())[0] === 10);
  assert.deepEqual(await center(), [10, 0.25]);
  assert.equal(await text(), 'Bookmark 2 / 3');
  await tap();
  await wait(async () => (await center())[0] === 20);
  assert.equal(await text(), 'Bookmark 3 / 3');
  await tap();
  await wait(async () => (await center())[0] === 3);
  assert.equal(await text(), 'Back to the first bookmark');
  // Shift+F / Shift+Enter：反向跳到上一个书签，开头之前回到最后一个。
  await tap('F', true);
  await wait(async () => (await center())[0] === 20);
  assert.equal(await text(), 'Back to the last bookmark');
  await tap('F', true);
  await wait(async () => (await center())[0] === 10);
  assert.equal(await text(), 'Bookmark 2 / 3');
  await tap('Enter', true);
  await wait(async () => (await center())[0] === 3);
  assert.equal(await text(), 'Bookmark 1 / 3');
  // 不是刚跳过来的位置：从屏幕中心往前找。
  await goto(15, 0.5);
  await tap('F', true);
  await wait(async () => (await center())[0] === 10);
  assert.deepEqual(await center(), [10, 0.25]);
  // 长按 Shift+F 是「标记范围」：只转给 ctx.range.mark（第二批提供），没有它时什么都不做；不添加书签、不弹对话框。
  await js('notice.textContent=""');
  await key('F', 'keyDown', true);
  await delay(700);
  await key('F', 'keyUp', true);
  await delay(200);
  assert.equal(await text(), '');
  assert.equal((await marks()).length, 3);
  await js('mvCtx.range={mark:()=>{window.__ranged=(window.__ranged??0)+1;}}');
  await key('F', 'keyDown', true);
  await delay(700);
  await key('F', 'keyUp', true);
  await wait(() => js('window.__ranged===1'));
  assert.equal((await marks()).length, 3, 'Marking a range adds no bookmark');

  // 右键在鼠标处打开面板，“添加书签”按钮正好在鼠标下。
  const mouse = (type, x, y, button = 'none') =>
    cdp('Input.dispatchMouseEvent', { type, x, y, button, clickCount: button === 'none' ? 0 : 1 });
  async function menu(x, y) {
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, 'right');
    await mouse('mouseReleased', x, y, 'right');
    await wait(() => js('!document.querySelector(".bm-panel").hidden'));
    await delay(200);
  }
  const rect = (sel) =>
    js(
      `(()=>{const r=document.querySelector('${sel}').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,left:r.left,top:r.top,right:r.right,bottom:r.bottom};})()`,
    );
  await goto(5, 0.5);
  const start = await center();
  await menu(300, 400);
  const add = await rect('.bm-add');
  assert.ok(Math.abs(add.x - 300) < 1 && Math.abs(add.y - 400) < 1, 'Add button sits under the cursor');
  assert.deepEqual(await js(`[...document.querySelectorAll('.bm-item')].map(e=>e.getAttribute('aria-label'))`), [
    'Page 4',
    'Page 11',
    'Page 21',
  ]);
  // 顶部按钮只有图标：名称在读屏名称里，长按的快捷键在悬停提示里。
  assert.deepEqual(
    await js(`(b=>[b.textContent,b.getAttribute('aria-label'),b.title])(document.querySelector('.bm-add'))`),
    ['', 'Add bookmark', 'Add bookmark (Hold F / Enter)'],
  );
  await wait(() => js(`[...document.querySelectorAll('.bm-item img')].every(i=>i.complete&&i.naturalWidth===240)`));
  // 紧凑显示：没有文字；缩略图比例跟随视口但限制在 3:4 ~ 4:3，不显示成长条。
  assert.equal(await js(`document.querySelector('.bm-grid').innerText.trim()`), '');
  const want = await js('Math.min(4/3,Math.max(3/4,reader.clientWidth/reader.clientHeight))');
  assert.ok(
    Math.abs(
      (await js(`(()=>{const r=document.querySelector('.bm-thumb');return r.offsetWidth/r.offsetHeight;})()`)) - want,
    ) < 0.02,
    'Thumbnail ratio follows the viewport within 3:4 ~ 4:3',
  );
  // 悬停不跳转（只高亮）；Esc 关闭，位置不变。
  const item = (n) => rect(`.bm-item:nth-child(${n}) .bm-thumb`);
  let p = await item(3);
  await mouse('mouseMoved', p.x, p.y);
  await delay(300);
  assert.deepEqual(await center(), start, 'Hover does not jump');
  // 离阅读视窗最近的书签（当前标记，书架书签列表共用 .bm-item.active 样式）与悬停的高亮区分开。
  assert.equal(
    await js(`[...document.querySelectorAll('.bm-panel .bm-item.active')].map(e=>e.getAttribute('aria-label')).join()`),
    'Page 4',
    'Nearest bookmark is marked',
  );
  assert.notEqual(
    await js("getComputedStyle(document.querySelector('.bm-item:nth-child(1) .bm-thumb')).boxShadow"),
    await js("getComputedStyle(document.querySelector('.bm-item:nth-child(3) .bm-thumb')).boxShadow"),
    'The nearest bookmark looks unlike the hovered one',
  );
  await shot('panel');
  await key('Escape', 'keyDown');
  await key('Escape', 'keyUp');
  await wait(() => js('document.querySelector(".bm-panel").hidden'));
  assert.deepEqual(await center(), start, 'Esc keeps the position');
  // 鼠标移出面板不关闭；点面板外关闭，位置不变。
  await menu(300, 400);
  p = await item(2);
  await mouse('mouseMoved', p.x, p.y);
  const box = await rect('.bm-panel');
  await mouse('mouseMoved', box.left - 30, box.top + 20);
  await delay(300);
  assert.equal(await js('document.querySelector(".bm-panel").hidden'), false, 'Leaving the panel keeps it open');
  await mouse('mousePressed', box.left - 30, box.top + 20, 'left');
  await mouse('mouseReleased', box.left - 30, box.top + 20, 'left');
  await wait(() => js('document.querySelector(".bm-panel").hidden'));
  assert.deepEqual(await center(), start, 'Clicking outside keeps the position');
  // 点击第二个书签：跳转并关闭。
  await menu(300, 400);
  p = await item(2);
  await mouse('mouseMoved', p.x, p.y);
  await mouse('mousePressed', p.x, p.y, 'left');
  await mouse('mouseReleased', p.x, p.y, 'left');
  await wait(() => js('document.querySelector(".bm-panel").hidden'));
  assert.deepEqual(await center(), [10, 0.25]);
  // 点击缩略图：跳转并关闭。
  await menu(300, 400);
  p = await item(1);
  await mouse('mouseMoved', p.x, p.y);
  await mouse('mousePressed', p.x, p.y, 'left');
  await mouse('mouseReleased', p.x, p.y, 'left');
  await wait(() => js('document.querySelector(".bm-panel").hidden'));
  assert.deepEqual(await center(), [3, 0.5]);
  // 悬停显示删除按钮，删除后同时清掉缩略图。
  await menu(300, 400);
  p = await item(1);
  await mouse('mouseMoved', p.x, p.y);
  await wait(() => js(`getComputedStyle(document.querySelector('.bm-item:nth-child(1) .bm-del')).opacity==='1'`));
  const del = await rect('.bm-item:nth-child(1) .bm-del');
  await mouse('mouseMoved', del.x, del.y);
  await mouse('mousePressed', del.x, del.y, 'left');
  await mouse('mouseReleased', del.x, del.y, 'left');
  await wait(async () => (await marks()).length === 2);
  assert.deepEqual(await marks(), [
    ['10.svg', 0.25],
    ['20.svg', 0.75],
  ]);
  assert.equal(await js(`import('./src/core/store.mjs').then(({thumbs})=>thumbs('get','${thumbKey}'))`), undefined);
  assert.equal(await js('document.querySelectorAll(".bm-item").length'), 2);
  assert.equal(await js('document.querySelector(".bm-panel").hidden'), false);
  await key('Escape', 'keyDown');
  await key('Escape', 'keyUp');
  await wait(() => js('document.querySelector(".bm-panel").hidden'));

  // 书签按文件名定位：倒序排列后仍指向原图，面板按新页序显示。
  await js(`document.querySelector('#bar [data-act="sort"]').click()`);
  await wait(() => js('sortOptions.open'));
  await js(
    `sortOptions.querySelector('[data-scope="folder"]').click();sortOptions.querySelector('[data-mode="nameDesc"]').click()`,
  );
  await wait(async () => (await record()).ordered === 'nameDesc');
  await js('reader.focus()');
  await js('reader.scrollTop=0');
  await tap();
  await wait(async () => (await center())[0] === 9);
  assert.equal(await text(), 'Bookmark 1 / 2');
  await wait(() => js(`document.querySelector('#reader [data-name="20.svg"]')?.style.top===${Z + 9 * ph}+'px'`));
  await menu(300, 400);
  assert.deepEqual(await js(`[...document.querySelectorAll('.bm-item')].map(e=>e.getAttribute('aria-label'))`), [
    'Page 10',
    'Page 20',
  ]);
  await key('Escape', 'keyDown');
  await key('Escape', 'keyUp');
  // 图片已不存在的书签显示为不可用，仍可删除。
  await js(`navigator.storage.getDirectory().then(r=>r.getDirectoryHandle('Marked')).then(d=>d.removeEntry('20.svg'))`);
  await js(`document.querySelector('#bar [data-act="refresh"]').click()`);
  await wait(async () => (await record()).pages.length === 29);
  await js('reader.focus()');
  await menu(300, 400);
  assert.deepEqual(
    await js(
      `[...document.querySelectorAll('.bm-item')].map(e=>[e.classList.contains('gone'),e.getAttribute('aria-label')])`,
    ),
    [
      [false, 'Page 19'],
      [true, 'File missing'],
    ],
  );
  await shot('panel-gone');
  const before = await center();
  p = await item(2);
  await mouse('mouseMoved', p.x, p.y);
  await mouse('mousePressed', p.x, p.y, 'left');
  await mouse('mouseReleased', p.x, p.y, 'left');
  await delay(200);
  assert.deepEqual(await center(), before, 'Missing bookmark does not jump');
  assert.equal(await js('document.querySelector(".bm-panel").hidden'), false);
  const del2 = await rect('.bm-item:nth-child(2) .bm-del');
  await mouse('mouseMoved', del2.x, del2.y);
  await mouse('mousePressed', del2.x, del2.y, 'left');
  await mouse('mouseReleased', del2.x, del2.y, 'left');
  await wait(async () => (await marks()).length === 1);
  // 工具栏按钮（data-act="bookmarks"）：在阅读区中央打开，再按一次关闭。
  const act = `(()=>{const b=document.createElement('button');b.dataset.act='bookmarks';document.body.append(b);b.click();b.remove();})()`;
  await key('Escape', 'keyDown');
  await key('Escape', 'keyUp');
  await wait(() => js('document.querySelector(".bm-panel").hidden'));
  await js(act);
  await wait(() => js('!document.querySelector(".bm-panel").hidden'));
  await delay(200);
  const mid = await rect('.bm-panel');
  assert.ok(Math.abs(mid.x - (await js('reader.clientWidth/2'))) < 2, 'Toolbar action opens the panel centred');
  await js(act);
  await wait(() => js('document.querySelector(".bm-panel").hidden'));
  t.pass(
    'toolbar action, hold F to add with thumbnail, hold Shift+F forwards to ctx.range.mark, G unbound, duplicate guard, tap to cycle, Shift reverse, context panel, click to jump (no hover jump), leave / outside click / Esc, delete, reorder, missing images',
  );
} finally {
  await t.close();
}
