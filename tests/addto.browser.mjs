// 「添加到虚拟书」对话框端到端测试：摘要、新建 / 已有列表、默认选择与默认书名、位置、键盘与鼠标、取消、提示。
// 独立临时配置 + OPFS 里生成的测试图与音频，不读取用户的任何数据。
import assert from 'node:assert/strict';
import { openBrowser, answerConfirm } from './harness.mjs';

const t = await openBrowser({ name: 'addto', lang: 'en-US', media: true, autoplay: true });
const { cdp, js, wait, delay, shot } = t;
try {
  await wait(() => js('document.querySelector("#empty")?.hidden===false'));
  await js(answerConfirm(true));
  await js(`(async()=>{
    const root=await navigator.storage.getDirectory();
    const svg=(c)=>'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1120"><rect width="100%" height="100%" fill="'+c+'"/></svg>';
    for(const [name,n,wav] of [['Src A',6,true],['Src B',4,false]]){
      const dir=await root.getDirectoryHandle(name,{create:true});
      for(let i=0;i<n;i++) await mvMedia.write(dir,'p'+i+'.svg',new Blob([svg('hsl('+(i*53+(wav?0:120))+',55%,38%)')]));
      if(wav) await mvMedia.write(dir,'p9.wav',mvMedia.wav({seconds:20}));
    }
  })()`);
  const add = async (name) => {
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('${name}');window.showDirectoryPicker=async()=>dir;
      document.querySelector('${name === 'Src A' ? '#empty' : '#bar'} [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`bookTitle.textContent==='${name}'`));
  };
  await add('Src A');
  await add('Src B');
  // 在页面里执行 code（可用 books、select、ctx、byTitle）。
  const vm = (code) =>
    js(`(async()=>{const {books}=await import('./src/core/books.mjs');const {select}=await import('./src/reader/session.mjs');const ctx=window.mvCtx;
      const byTitle=(s)=>[...books.values()].find(b=>b.title===s&&!ctx.virtual.is(b));${code}})()`);
  const refs = (title) => vm(`return byTitle(${JSON.stringify(title)}).pages.map(p=>p.ref?.page??p.name)`);
  const kcodes = {
    Enter: ['Enter', 13, '\r'],
    Escape: ['Escape', 27, ''],
    ArrowDown: ['ArrowDown', 40, ''],
    ArrowUp: ['ArrowUp', 38, ''],
  };
  const tap = async (name, modifiers = 0) => {
    const [code, vk, text] = kcodes[name];
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: name,
      code,
      windowsVirtualKeyCode: vk,
      modifiers,
      ...(text ? { text } : {}),
    });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const mouse = (type, x, y, button = 'none', clickCount = 0) =>
    cdp('Input.dispatchMouseEvent', { type, x, y, button, clickCount });
  const rect = (sel) =>
    js(
      `(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`,
    );
  const text = () => js(`document.getElementById('notice').textContent`);

  // 打开对话框；items 取原书的页（按名字），返回的 Promise 的结果记在 window.__r（书名或 null）。
  const open = async (spec, title) => {
    await vm(`const A=byTitle('Src A'),B=byTitle('Src B'),bk={A,B};
      const items=${JSON.stringify(spec)}.map(([k,n,a,b])=>({book:bk[k],page:bk[k].pages.find(p=>p.name===n),...(a!=null?{a,b}:{})}));
      window.__r='pending';ctx.addTo.open(items,${title ? '{title:' + JSON.stringify(title) + '}' : ''}).then(v=>{window.__r=v?ctx.title(v):null;});return 1`);
    await wait(() => js('document.querySelector("#addTo")?.open'), 'the dialog opens');
  };
  const rows = () =>
    js(
      `[...document.querySelectorAll('#addToList .at-item')].map(r=>[r.dataset.id.length>8?'book':r.dataset.id,r.getAttribute('aria-selected'),r.querySelector('.at-name').textContent,r.querySelector('.at-count')?.textContent??null])`,
    );
  const sel = () =>
    js(
      `document.querySelector('#addToList [aria-selected=true]').dataset.id.length>8?'book':document.querySelector('#addToList [aria-selected=true]').dataset.id`,
    );
  const closed = () =>
    wait(() => js('window.__r!=="pending"&&!document.querySelector("#addTo").open'), 'the dialog closes');

  // ---- 第一次：没有虚拟书，只有「新建」，默认书名是当前书的书名；摘要是图片数 · 媒体数。
  await open([
    ['A', 'p0.svg'],
    ['A', 'p1.svg'],
    ['A', 'p9.wav'],
  ]);
  assert.match(await js('document.querySelector("#addToHead").textContent'), /Add to virtual book/);
  assert.match(await js('addToSum.textContent'), /^2 images · 1 media files/);
  const r0 = await rows();
  assert.deepEqual(
    r0.map((r) => [r[0], r[1]]),
    [['new', 'true']],
    'Only "new" without virtual books, and it is selected',
  );
  assert.equal(
    await js('document.querySelector("#addToList .at-input").value'),
    'Src B',
    'Default name is the current book title',
  );
  assert.equal(
    await js('document.querySelector("#addToList .at-input").hidden'),
    false,
    'The name input shows on "new"',
  );
  assert.deepEqual(
    await js(
      '[...document.querySelectorAll(".at-where [role=radio]")].map(b=>[b.dataset.where,b.getAttribute("aria-checked")])',
    ),
    [
      ['end', 'true'],
      ['start', 'false'],
    ],
    'The end is the default position',
  );
  await shot('addto-dialog');
  // 不切书、不滚动：确认前后当前书不变。
  await tap('Enter');
  await closed();
  assert.equal(await js('window.__r'), 'Src B');
  assert.equal(await text(), 'Added to “Src B”');
  assert.equal(await js('bookTitle.textContent'), 'Src B', 'No book switch');
  assert.deepEqual(await refs('Src B'), ['p0.svg', 'p1.svg', 'p2.svg', 'p3.svg'], 'The source book is untouched');
  const virt = await vm(`return ctx.virtual.list().map(v=>[v.title,v.pages.map(p=>p.ref?.page)])`);
  assert.deepEqual(virt, [['Src B', ['p0.svg', 'p1.svg', 'p9.wav']]], 'One virtual book with the three pages');

  // ---- 第二次：默认选中上次添加到的那本；悬停只高亮；方向键改选；新建的书名带序号；位置「开头」。
  await open([['B', 'p2.svg']], 'Src B');
  const r1 = await rows();
  assert.deepEqual(
    r1.map((r) => [r[0], r[1], r[3]]),
    [
      ['new', 'false', null],
      ['book', 'true', '3 pages'],
    ],
    'The last one added to is selected',
  );
  assert.equal(
    await js('document.querySelector("#addToList .at-input").hidden'),
    true,
    'No name input on an existing book',
  );
  assert.equal(await js('addToSum.textContent'), '1 images');
  const hov = await rect('#addToList .at-item[data-id="new"]');
  await mouse('mouseMoved', hov.x, hov.y);
  await delay(100);
  assert.equal(await sel(), 'book', 'Hover only highlights');
  await tap('ArrowUp');
  assert.equal(await sel(), 'new');
  assert.equal(
    await js('document.querySelector("#addToList .at-input").value'),
    'Src B 2',
    'The default name is numbered when taken',
  );
  await tap('ArrowUp');
  assert.equal(await sel(), 'new', 'Stops at the first item');
  await tap('ArrowDown');
  assert.equal(await sel(), 'book');
  await tap('ArrowDown');
  assert.equal(await sel(), 'book', 'Stops at the last item');
  await js('document.querySelector(\'.at-where [data-where="start"]\').click()');
  assert.equal(
    await js('document.querySelector(\'.at-where [data-where="start"]\').getAttribute("aria-checked")'),
    'true',
  );
  await js('addToOk.click()');
  await closed();
  assert.equal(await text(), 'Added to “Src B”');
  assert.deepEqual(
    await vm(`return ctx.virtual.list()[0].pages.map(p=>p.ref?.page)`),
    ['p2.svg', 'p0.svg', 'p1.svg', 'p9.wav'],
    'At the start',
  );
  assert.equal(await vm(`return ctx.virtual.list().length`), 1);

  // ---- 第三次：点一项改选，输入新书名，双击确认；一次添加是一个片段（页相邻，同一次）。
  await open(
    [
      ['A', 'p3.svg'],
      ['A', 'p4.svg'],
    ],
    'Mine',
  );
  const nw = await rect('#addToList .at-item[data-id="new"]');
  await mouse('mouseMoved', nw.x, nw.y);
  await mouse('mousePressed', nw.x, nw.y, 'left', 1);
  await mouse('mouseReleased', nw.x, nw.y, 'left', 1);
  assert.equal(await sel(), 'new', 'A click selects');
  await js('(()=>{const i=document.querySelector("#addToList .at-input");i.value="";i.focus();})()');
  await cdp('Input.insertText', { text: 'Fresh' });
  await tap('Enter');
  await closed();
  assert.equal(await js('window.__r'), 'Fresh');
  assert.deepEqual(await vm(`return ctx.virtual.list().map(v=>[v.title,v.pages.map(p=>p.ref?.page)]).sort()`), [
    ['Fresh', ['p3.svg', 'p4.svg']],
    ['Src B', ['p2.svg', 'p0.svg', 'p1.svg', 'p9.wav']],
  ]);

  // ---- 第四次：双击已有的一项直接确认；Esc、取消键、关闭键取消：不改任何书、不提示。
  await open([['A', 'p5.svg']]);
  assert.equal(await sel(), 'book', 'Default to the last one added to');
  assert.equal(await js('document.querySelector("#addToList [aria-selected=true] .at-name").textContent'), 'Fresh');
  const fr = await rect('#addToList [aria-selected=true]');
  await mouse('mousePressed', fr.x, fr.y, 'left', 2);
  await mouse('mouseReleased', fr.x, fr.y, 'left', 2);
  await js(
    'document.querySelector("#addToList [aria-selected=true]").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))',
  );
  await closed();
  assert.equal(await js('window.__r'), 'Fresh');
  assert.deepEqual(await vm(`return ctx.virtual.list().find(v=>v.title==='Fresh').pages.map(p=>p.ref?.page)`), [
    'p3.svg',
    'p4.svg',
    'p5.svg',
  ]);
  await js('notice.textContent=""');
  for (const how of ['Escape', 'cancel', 'close']) {
    await open([['A', 'p0.svg']]);
    if (how === 'Escape') await tap('Escape');
    else await js(how === 'cancel' ? 'addToCancel.click()' : 'document.querySelector("#addTo [data-close]").click()');
    await closed();
    assert.equal(await js('window.__r'), null, how + ' cancels');
  }
  assert.equal(await text(), '', 'Cancelling says nothing');
  assert.deepEqual(await vm(`return ctx.virtual.list().map(v=>v.pages.length).sort()`), [3, 4], 'Nothing changed');
  // 没有项时不打开。
  assert.equal(await js('mvCtx.addTo.open([]).then(v=>v)'), null);
  assert.equal(await js('document.querySelector("#addTo").open'), false);

  assert.deepEqual(t.errors, [], 'No page errors');
  console.log('ok addto');
} finally {
  await t.close();
}
