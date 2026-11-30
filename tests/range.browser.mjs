// 标记范围端到端测试：前置标记（入口亮起、悬停弹出、缩略图栏与进度条上的标记）、后置标记取出范围并打开对话框、取消保留 / 确认清除、
// 反向与同位、换书移动、媒体按时间裁、虚拟书里的范围、长按 Shift+F、跳到前置标记与取消标记。
// 独立临时配置 + OPFS 里生成的测试图与音频，不读取用户的任何数据。
import assert from 'node:assert/strict';
import { openBrowser, answerConfirm } from './harness.mjs';

const t = await openBrowser({
  name: 'range',
  lang: 'en-US',
  media: true,
  autoplay: true,
  open: false,
  size: '1280,900',
});
const { cdp, js, wait, delay, shot } = t;
try {
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('mv2:autoplay','false');` });
  await cdp('Page.navigate', { url: t.origin });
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
      const byTitle=(s)=>[...books.values()].find(b=>b.title===s);${code}})()`);
  const refs = (title) => vm(`return byTitle(${JSON.stringify(title)}).pages.map(p=>p.ref?.page)`);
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

  await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
    window.el=name=>node(name)?.querySelector('video,audio');
    window.toPage=async(name,f=0.5)=>{let from=0;for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=from;from+=300;await frame();continue;}
      const want=n.offsetTop+n.offsetHeight*f-reader.clientHeight/2;if(Math.abs(reader.scrollTop-Math.max(0,Math.min(want,reader.scrollHeight-reader.clientHeight)))<1&&i>2){await frame();if(Math.abs(n.offsetTop+n.offsetHeight*f-reader.clientHeight/2-want)<1)return true;}
      reader.scrollTop=want;await frame();}return false;};`);
  const toPage = (n, f = 0.5) => js(`toPage(${JSON.stringify(n)},${f})`);
  const front = () => js(`(()=>{const f=mvCtx.range.front();return f&&[f.book.title,f.page.name,f.t??null];})()`);
  const lit = async () => {
    await showBar(); // 总控栏收起时不更新，显示时刷新
    return js(`document.querySelectorAll('.range-lit').length`);
  };
  const dialogOpen = () => js('document.querySelector("#addTo")?.open===true');
  const mark = async () => {
    await js('void mvCtx.range.mark()');
    await delay(150);
  };
  const picked = () =>
    vm(`return ctx.virtual.list().map(v=>[v.title,v.pages.map(p=>(p.ref?.page)+(p.a!=null?'['+p.a+'-'+p.b+']':''))])`);
  const showBar = async () => {
    if (await js('controlbar.hidden')) await tap('t');
    await wait(
      () => js('!controlbar.hidden&&!controlbar.classList.contains("leaving")&&!controlbar.getAnimations().length'),
      'control bar',
    );
  };
  kcodes.t = ['KeyT', 84, 't'];
  const holdShiftF = async () => {
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'F',
      code: 'KeyF',
      windowsVirtualKeyCode: 70,
      modifiers: 8,
      text: 'F',
    });
    await delay(700);
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'F',
      code: 'KeyF',
      windowsVirtualKeyCode: 70,
      modifiers: 8,
    });
  };
  await vm(`select(byTitle('Src A'));return 1`);
  await wait(() => js('bookTitle.textContent==="Src A"'));
  await js('reader.focus()');

  // ---- 第一次触发（长按 Shift+F）：在屏幕中心放下前置标记；入口亮起；提示；还没有对话框，也没有书签。
  assert.equal(await front(), null);
  assert.equal(await lit(), 0, 'Nothing lit without a front mark');
  await toPage('p1.svg');
  await holdShiftF();
  await wait(async () => (await front())?.[1] === 'p1.svg', 'the front mark is set at the centre page');
  assert.equal(await text(), 'Range start set. Mark the end to add the range to a virtual book');
  assert.equal(await dialogOpen(), false);
  assert.equal(await vm('return byTitle("Src A").bookmarks.length'), 0, 'No bookmark');
  assert.ok((await lit()) >= 1, 'The entry lights its left half');
  assert.equal(await js('document.querySelectorAll(".pv-front").length'), 1, 'A marker on the thumbnail strip');
  await showBar();
  assert.equal(
    await js(
      'getComputedStyle(document.querySelector("#filebar [data-slot=section]")).getPropertyValue("--range-lit").trim()',
    ),
    'var(--virt)'.replace(
      'var(--virt)',
      await js('getComputedStyle(document.documentElement).getPropertyValue("--virt").trim()'),
    ),
    'The lit half takes --virt',
  );
  assert.equal(
    await js('document.querySelector("#filebar [data-slot=section]").getAttribute("aria-label")'),
    'Mark range',
  );

  // ---- 悬停入口弹出「跳到前置标记」「取消标记」；跳转回到前置标记的页。
  const sec = () => rect('#filebar [data-slot=section]');
  const s0 = await sec();
  await mouse('mouseMoved', s0.x, s0.y);
  await wait(() => js('!!document.querySelector(".range-pop:popover-open")'), 'the pop opens on hover');
  assert.deepEqual(
    await js(
      '[...document.querySelectorAll(".range-pop:popover-open button")].map(b=>[b.dataset.id,b.getAttribute("aria-label")])',
    ),
    [
      ['range-jump', 'Jump to range start'],
      ['range-cancel', 'Cancel range marking'],
    ],
  );
  await shot('range-pop');
  await toPage('p4.svg');
  await wait(() => js('!!document.querySelector(".range-pop:popover-open")||true'));
  await mouse('mouseMoved', s0.x, s0.y);
  await wait(() => js('!!document.querySelector(".range-pop:popover-open")'), 'the pop opens again');
  const j = await rect('.range-pop:popover-open [data-id=range-jump]');
  await mouse('mouseMoved', j.x, j.y);
  await mouse('mousePressed', j.x, j.y, 'left', 1);
  await mouse('mouseReleased', j.x, j.y, 'left', 1);
  await wait(
    () =>
      js(
        `(()=>{const n=node('p1.svg').getBoundingClientRect(),h=reader.getBoundingClientRect();return n.top<h.top+h.height/2&&n.bottom>h.top+h.height/2;})()`,
      ),
    'jumped to the front mark',
  );
  assert.deepEqual((await front())?.slice(0, 2), ['Src A', 'p1.svg'], 'Jumping keeps the front mark');

  // ---- 第二次触发：p4 是后置标记，范围 p1..p4（4 页图片），打开对话框；Esc 取消保留前置标记。
  await toPage('p4.svg');
  await mark();
  await wait(dialogOpen, 'the dialog opens on the second trigger');
  assert.equal(await js('addToSum.textContent'), '4 images');
  assert.equal(await js('document.querySelector("#addToList .at-input").value'), 'Src A');
  await tap('Escape');
  await wait(async () => !(await dialogOpen()));
  assert.deepEqual((await front())?.slice(0, 2), ['Src A', 'p1.svg'], 'Cancelling keeps the front mark');
  assert.equal(await picked().then((x) => x.length), 0, 'Nothing was added');
  // 再触发一次，确认：新建虚拟书，前置标记清除，入口恢复。
  await mark();
  await wait(dialogOpen);
  await tap('Enter');
  await wait(async () => !(await dialogOpen()));
  assert.deepEqual(await picked(), [['Src A', ['p1.svg', 'p2.svg', 'p3.svg', 'p4.svg']]]);
  assert.equal(await front(), null, 'Confirming clears the front mark');
  assert.equal(await lit(), 0, 'Cleared: no entry stays lit');
  assert.equal(await text(), 'Added to “Src A”');
  assert.equal(await js('document.querySelectorAll(".pv-front").length'), 0, 'The thumbnail marker goes with it');
  assert.equal(await js('bookTitle.textContent'), 'Src A', 'No book switch');

  // ---- 反向（先后、后前）：同一范围；加到已有的虚拟书开头；取消标记（弹出里的按钮）。
  await toPage('p3.svg');
  await mark();
  await toPage('p1.svg');
  await mark();
  await wait(dialogOpen);
  assert.equal(await js('addToSum.textContent'), '3 images', 'The same pages in either direction');
  assert.equal(
    await js('document.querySelector("#addToList [aria-selected=true]").dataset.id.length>8'),
    true,
    'The last virtual book is selected',
  );
  await js('document.querySelector(\'.at-where [data-where="start"]\').click()');
  await tap('Enter');
  await wait(async () => !(await dialogOpen()));
  assert.deepEqual((await picked())[0][1], ['p1.svg', 'p2.svg', 'p3.svg', 'p1.svg', 'p2.svg', 'p3.svg', 'p4.svg']);
  // 同位：两次都在 p5 上取整页。
  await toPage('p5.svg');
  await mark();
  await mark();
  await wait(dialogOpen);
  assert.equal(await js('addToSum.textContent'), '1 images', 'The same place takes the whole page');
  await tap('Escape');
  await wait(async () => !(await dialogOpen()));
  assert.ok(await front(), 'The front mark stays after cancelling');
  // 取消标记。
  await showBar();
  const s1 = await sec();
  await mouse('mouseMoved', s1.x, s1.y);
  await wait(() => js('!!document.querySelector(".range-pop:popover-open")'));
  const c = await rect('.range-pop:popover-open [data-id=range-cancel]');
  await mouse('mouseMoved', c.x, c.y);
  await mouse('mousePressed', c.x, c.y, 'left', 1);
  await mouse('mouseReleased', c.x, c.y, 'left', 1);
  await wait(async () => (await front()) === null, 'Cancel clears the front mark');
  assert.equal(await lit(), 0);

  // ---- 在另一本书里触发：前置标记移过去，并提示。
  await toPage('p2.svg');
  await mark();
  assert.equal((await front())[0], 'Src A');
  await vm(`select(byTitle('Src B'));return 1`);
  await wait(() => js('bookTitle.textContent==="Src B"'));
  await toPage('p3.svg');
  await js('notice.textContent=""');
  await mark();
  assert.deepEqual((await front()).slice(0, 2), ['Src B', 'p3.svg'], 'The front mark moves to the other book');
  assert.equal(await dialogOpen(), false);
  assert.match(await text(), /^Range start moved to this book/);
  await js('mvCtx.range.clear()');
  assert.equal(await front(), null);

  // ---- 媒体：按时间裁（端点相差 3 秒内吸附到头 / 尾，不足 3 秒取整个）。
  await vm(`select(byTitle('Src A'));return 1`);
  await wait(() => js('bookTitle.textContent==="Src A"'));
  await toPage('p9.wav');
  await wait(() => js(`el('p9.wav')?.readyState>=1`), 'the audio loads');
  const seek = (s) =>
    js(
      `new Promise(r=>{const e=el('p9.wav');e.addEventListener('seeked',()=>r(true),{once:true});e.currentTime=${s};})`,
    );
  await js(`el('p9.wav').play().then(()=>el('p9.wav').pause())`).catch(() => {});
  await seek(6);
  await mark();
  assert.equal((await front())?.[1], 'p9.wav');
  assert.ok(Math.abs((await front())[2] - 6) < 0.3, 'The media front mark has its time');
  // 进度条上的标记。
  assert.equal(await js(`node('p9.wav').querySelectorAll('.mv-front').length`), 1, 'A marker on the progress bar');
  await seek(13);
  await mark();
  await wait(dialogOpen);
  assert.match(await js('addToSum.textContent'), /^1 media files · 0:0[67] in total$/);
  await tap('ArrowDown');
  await js('document.querySelector("#addToOk").click()');
  await wait(async () => !(await dialogOpen()));
  const clip = (await picked()).find((v) => v[1].some((p) => p.startsWith('p9.wav')));
  assert.ok(
    clip && /^p9\.wav\[(5\.\d+|6(\.\d+)?)-(1[23](\.\d+)?)\]$/.test(clip[1].at(-1)),
    'The clip carries its time range: ' + JSON.stringify(clip),
  );
  // 两端都在 3 秒内的头尾：取整个文件。
  await seek(1);
  await mark();
  await seek(19);
  await mark();
  await wait(dialogOpen);
  assert.match(
    await js('addToSum.textContent'),
    /^1 media files · 0:20 in total$/,
    'Ends snap to the start and the end',
  );
  await tap('Escape');
  await wait(async () => !(await dialogOpen()));
  await js('mvCtx.range.clear()');

  // ---- 虚拟书里的范围：只在这本书的页之间（页是原页的引用）。
  await vm(`select(ctx.virtual.list()[0]);return 1`);
  await wait(() => js('bookTitle.textContent==="Src A"'));
  const vname = await vm(`return ctx.virtual.list()[0].pages.map(p=>p.name)`);
  await toPage(vname[0]);
  await mark();
  await toPage(vname[2]);
  await mark();
  await wait(dialogOpen);
  assert.equal(await js('addToSum.textContent'), '3 images', 'A range inside a virtual book');
  await tap('Escape');
  await wait(async () => !(await dialogOpen()));
  await js('mvCtx.range.clear()');

  // ---- 被删掉的书带走前置标记。
  await vm(`select(byTitle('Src B'));return 1`);
  await wait(() => js('bookTitle.textContent==="Src B"'));
  await toPage('p0.svg');
  await mark();
  assert.ok(await front());
  await vm(`ctx.virtual.remove(ctx.virtual.list()[0]);return 1`);
  assert.ok(await front(), 'Removing another book keeps the mark');
  await js('mvCtx.range.clear()');

  assert.deepEqual(t.errors, [], 'No page errors');
  console.log('ok range');
} finally {
  await t.close();
}
