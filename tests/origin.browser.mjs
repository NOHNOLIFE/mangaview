// 「在原书中显示」端到端测试：虚拟书的页上出现按钮（文件行图片、媒体功能面板、播放器功能栏），原书里的书签不出现；点击切到原书并定位到原页
// （图片落在页中央，媒体定位到当前时间且不改播放状态）；原书不可用时 aria-disabled 并说明原因、点击只提示；提示里带原书的书名。
// 独立临时配置 + OPFS 里生成的测试图与音频，不读取用户的任何数据。
import assert from 'node:assert/strict';
import { openBrowser, answerConfirm } from './harness.mjs';

const t = await openBrowser({
  name: 'origin',
  lang: 'en-US',
  media: true,
  autoplay: true,
  open: false,
  size: '1280,900',
});
const { cdp, js, wait, delay, shot } = t;
try {
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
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
    js(`(async()=>{const {books}=await import('./src/core/books.ts');const {select}=await import('./src/reader/session.ts');const ctx=window.mvCtx;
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
      reader.scrollTop=want;await frame();}return false;};
    window.inView=name=>{const n=node(name);if(!n)return false;const r=n.getBoundingClientRect(),h=reader.getBoundingClientRect();return r.bottom>h.top&&r.top<h.bottom;};
    window.centred=name=>{const n=node(name);if(!n)return false;const r=n.getBoundingClientRect(),h=reader.getBoundingClientRect(),c=h.top+h.height/2;return r.top<c&&r.bottom>c;};`);
  const toPage = (n, f = 0.5) => js(`toPage(${JSON.stringify(n)},${f})`);
  kcodes.t = ['KeyT', 84, 't'];
  const showBar = async () => {
    if (await js('controlbar.hidden')) await tap('t');
    await wait(
      () => js('!controlbar.hidden&&!controlbar.classList.contains("leaving")&&!controlbar.getAnimations().length'),
      'control bar',
    );
    await js('frame()');
  };
  const originBtn = () =>
    js(
      `(()=>{const b=document.querySelector('#filebar [data-slot=origin]');return !b?{hidden:true}:{hidden:b.hidden||!b.offsetParent,label:b.getAttribute('aria-label'),disabled:b.getAttribute('aria-disabled'),title:b.dataset.tip??b.title??''};})()`,
    );
  const goBook = async (title) => {
    await vm(`select(byTitle(${JSON.stringify(title)}));return 1`);
    await wait(() => js(`bookTitle.textContent===${JSON.stringify(title)}`));
  };
  // 虚拟书 Mix：A 的 p2、A 的音频中的 4–12 秒、B 的 p1。
  await vm(`const A=byTitle('Src A'),B=byTitle('Src B');
    const v=ctx.virtual.create({title:'Mix',items:[{book:A,page:A.pages.find(p=>p.name==='p2.svg')},{book:A,page:A.pages.find(p=>p.name==='p9.wav'),a:4,b:12},{book:B,page:B.pages.find(p=>p.name==='p1.svg')}]});
    return 1`);
  const names = await vm(`return ctx.virtual.list()[0].pages.map(p=>p.name)`);
  assert.equal(names.length, 3);

  // ---- 普通的书里没有这个按钮；虚拟书的图片页上出现在按钮区末尾，提示带原书的书名。
  await goBook('Src A');
  await js('reader.focus()');
  await toPage('p3.svg');
  await showBar();
  assert.equal((await originBtn())?.hidden, true, 'Hidden in a normal book');
  await goBook('Mix');
  await js('reader.focus()');
  await toPage(names[0]);
  await showBar();
  await wait(async () => (await originBtn())?.hidden === false, 'the button shows on a virtual page');
  const ob = await originBtn();
  assert.equal(ob.label, 'Show in the original book: Src A');
  assert.equal(ob.disabled, null);
  assert.deepEqual(
    await js('[...document.querySelector("#filebar .fb-head-tools").children].map(c=>c.dataset.slot)'),
    ['bookmark', 'section', 'cover', 'origin'],
    'At the end of the group',
  );
  await shot('origin-image');
  // 点击：切到原书，原页居中；不再是虚拟书时按钮消失。
  await js('document.querySelector("#filebar [data-slot=origin]").click()');
  await wait(() => js('bookTitle.textContent==="Src A"'), 'switched to the original book');
  await wait(() => js('centred("p2.svg")'), 'the original page is centred');
  await showBar();
  assert.equal((await originBtn())?.hidden, true, 'Gone again in the original book');
  // 另一本原书的页。
  await goBook('Mix');
  await js('reader.focus()');
  await toPage(names[2]);
  await showBar();
  assert.equal((await originBtn()).label, 'Show in the original book: Src B');
  await js('document.querySelector("#filebar [data-slot=origin]").click()');
  await wait(() => js('bookTitle.textContent==="Src B"'));
  await wait(() => js('centred("p1.svg")'));

  // ---- 媒体功能面板：标记组末尾；点击后定位到原文件的当前时间，播放状态不变（暂停的仍暂停）。
  await goBook('Mix');
  await js('reader.focus()');
  await toPage(names[1]);
  await wait(() => js(`el(${JSON.stringify(names[1])})?.readyState>=1`), 'the clip loads');
  await js(
    `(async()=>{const e=el(${JSON.stringify(names[1])});e.currentTime=8;await new Promise(r=>e.addEventListener('seeked',r,{once:true}));})()`,
  ).catch(() => {});
  await showBar();
  await mouse('mouseMoved', ...Object.values(await rect('#filebar .fb-play')));
  await wait(() => js('!!document.querySelector(".mp:popover-open")'), 'the media panel opens');
  assert.deepEqual(
    await js('[...document.querySelectorAll(".mp:popover-open .mp-marks > *")].map(b=>b.dataset.id)'),
    ['mp-bookmark', 'mp-section', 'mp-cover', 'mp-vart', 'mp-origin'],
    'The origin button ends the mark group',
  );
  assert.ok(
    await js(
      `(()=>{const p=document.querySelector('.mp').getBoundingClientRect(),bs=[...document.querySelectorAll('.mp:popover-open .mp-marks > *')].map(b=>b.getBoundingClientRect());
      return bs.every((b,i)=>b.left>=p.left&&b.right<=p.right&&Math.abs(b.top-bs[0].top)<1&&(!i||b.left>=bs[i-1].right));})()`,
    ),
    'Five buttons share the four cells in one row',
  );
  assert.equal(
    await js('document.querySelector(".mp [data-id=mp-origin]").getAttribute("aria-label")'),
    'Show in the original book: Src A',
  );
  const pausedBefore = await js(`el(${JSON.stringify(names[1])}).paused`);
  await js('document.querySelector(".mp [data-id=mp-origin]").click()');
  await wait(() => js('bookTitle.textContent==="Src A"'), 'switched to the original book');
  await wait(() => js('inView("p9.wav")'), 'the original media page is in view');
  const at = await wait(() => js('el("p9.wav")?.readyState>=1&&el("p9.wav").currentTime'), 'the time is placed');
  assert.ok(Math.abs(at - 8) < 1, 'Located at the current time of the clip: ' + at);
  assert.equal(await js('el("p9.wav").paused'), pausedBefore, 'The play state is unchanged');

  // ---- 原书不可用：按钮 aria-disabled 并说明原因，点击只提示、不切书。
  await goBook('Mix');
  await js('reader.focus()');
  await toPage(names[0]);
  await js(`window.__orig=mvCtx.virtual.originOf;mvCtx.virtual.originOf=()=>null`);
  await goBook('Src B');
  await goBook('Mix');
  await js('reader.focus()');
  await toPage(names[0]);
  await showBar();
  await wait(async () => (await originBtn())?.disabled === 'true', 'the button is disabled with a reason');
  assert.match((await originBtn()).label, /not available/);
  await js('notice.textContent=""');
  await js('document.querySelector("#filebar [data-slot=origin]").click()');
  await wait(async () => /not available/.test(await text()), 'the reason is said');
  assert.equal(await js('bookTitle.textContent'), 'Mix', 'No book switch');
  await js('mvCtx.virtual.originOf=window.__orig');

  // ---- 播放器功能栏（装进主文档里的容器）：「标记范围」之后、「固定」之前。
  await js(`localStorage.setItem('mv2:deckPin',JSON.stringify('all'));
    window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:520px;height:480px;z-index:50';document.body.append(box);
    window.view=mvCtx.deck.mount(box);window.Q=()=>mvCtx.media.queue;`);
  await js('view.ready.then(frame)');
  await vm(`const v=ctx.virtual.list()[0];await Q().play({book:v,page:v.pages[1]});return 1`).catch(() => {});
  await wait(
    () =>
      js(
        '!!box.querySelector(".deck-tools [data-id=origin]")&&!box.querySelector(".deck-tools [data-id=origin]").hidden',
      ),
    'the player bar shows the button for a virtual page',
  );
  assert.deepEqual(
    await js(
      '[...box.querySelectorAll(".deck-tools .deck-marks [data-id]")].filter(b=>!b.hidden).map(b=>b.dataset.id)',
    ),
    ['bookmark', 'section', 'origin', 'pin', 'exit'],
  );
  assert.equal(
    await js('box.querySelector(".deck-tools [data-id=origin]").getAttribute("aria-label")'),
    'Show in the original book: Src A',
  );
  await goBook('Mix');
  await js('box.querySelector(".deck-tools [data-id=origin]").click()');
  await wait(() => js('bookTitle.textContent==="Src A"'), 'the player button switches to the original book');

  assert.deepEqual(t.errors, [], 'No page errors');
  console.log('ok origin');
} finally {
  await t.close();
}
