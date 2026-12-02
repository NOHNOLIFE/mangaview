// 虚拟书的全流程（端到端，不替换任何接口，只用真实入口）：在一本含图片与媒体的普通书里两次触发「标记范围」→ 真实的「添加到虚拟书」对话框新建虚拟书
// （核对页的引用、片段、媒体的 a / b）→ 在另一本书里长按 Shift+F 标记范围、加到已有的虚拟书；前置标记在全屏缩略图的格子上出现、取消后消失；全屏缩略图右键多选 →
//「批量操作」→「添加到虚拟书」选已有的、位置「开头」；打开虚拟书：顶部工具栏的虚拟书标识、页显示、图片页上点「在原书中显示」切到原书并定位到原页、
// 带范围的媒体起播在范围内、播到 b 算播完并接续；全屏缩略图的「在原书中显示」按钮、「移到末尾」与拖动排序后页序变了而阅读位置留在原页；
// 删除原书（确认框写明虚拟书受影响）后虚拟书里来自它的页被移除。
// 各组的测试里跨组的接口多是替换的桩，这里一个都不换（ctx.range.mark、ctx.addTo.open、ctx.virtual 都走真实的）。
// 独立临时配置 + OPFS 里生成的测试图与音频，不读取用户的任何数据。
import assert from 'node:assert/strict';
import { browserTest, answerConfirm } from './harness.mjs';

await browserTest(
  { name: 'virtualflow', media: true, autoplay: true, lang: 'en-US', size: '1280,900' },
  async ({ js, wait, cdp, key, tap, settled, shot }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    await js(answerConfirm(true));
    // 书：Src A（a0 a1 两张图、b.wav 8 秒、c0 c1 c2 三张图、d.wav 12 秒、e0 一张图；页序按文件名，媒体前后都有图才能把它滚到屏幕中央）、Src B（三张图）。
    await js(`window.addBook=async(name,imgs,wavs)=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle(name,{create:true});
      for(const [i,n] of imgs.entries())await mvMedia.write(dir,n,new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="hsl('+(i*37+name.length*50)+',55%,40%)"/></svg>'],{type:'image/svg+xml'}));
      for(const [n,s] of Object.entries(wavs))await mvMedia.write(dir,n,mvMedia.wav({seconds:s}));
      window.showDirectoryPicker=async()=>dir;const empty=document.querySelector('#empty');
      (empty.hidden?document.querySelectorAll('[data-act="folder"]')[1]:empty.querySelector('[data-act="folder"]')).click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();}`);
    for (const [name, imgs, wavs, count] of [
      ['Src A', ['a0.svg', 'a1.svg', 'c0.svg', 'c1.svg', 'c2.svg', 'e0.svg'], { 'b.wav': 8, 'd.wav': 12 }, 8],
      ['Src B', ['p0.svg', 'p1.svg', 'p2.svg'], {}, 3],
    ]) {
      await js(`addBook(${JSON.stringify(name)},${JSON.stringify(imgs)},${JSON.stringify(wavs)})`);
      await wait(
        () => js(`bookTitle.textContent===${JSON.stringify(name)}&&mvCtx.current.pages.length===${count}`),
        'the book ' + name,
      );
    }
    // 在页面里执行 code（可用 books、select、ctx、byTitle、byId）。
    const vm = (code) =>
      js(`(async()=>{const {books}=await import('./src/core/books.mjs');const {select}=await import('./src/reader/session.mjs');const ctx=window.mvCtx;
      const byTitle=(s)=>[...books.values()].find(b=>b.title===s),byId=(id)=>books.get(id);${code}})()`);
    const goBook = async (title) => {
      await vm(`select(byTitle(${JSON.stringify(title)}));return 1`);
      await wait(() => js(`bookTitle.textContent===${JSON.stringify(title)}`), 'the book ' + title);
      await js('reader.focus()');
    };
    // 虚拟书里的页（来源书名、原页名、a、b）。
    const mixPages = () =>
      vm(`return byTitle('Mix').pages.map(p=>[byId(p.ref.book)?.title,p.ref.page,p.a??null,p.b??null])`);
    const mixNames = () => vm(`return byTitle('Mix').pages.map(p=>p.name)`);
    const text = () => js(`document.getElementById('notice').textContent`);
    // 正文：滚到某页（页内位置 f）、页是否在视窗中线上。
    await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
      window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
      window.el=name=>node(name)?.querySelector('video,audio');
      window.toPage=async(name,f=0.5)=>{let from=0;for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=from;from+=300;await frame();continue;}
        const want=n.offsetTop+n.offsetHeight*f-reader.clientHeight/2;if(Math.abs(reader.scrollTop-Math.max(0,Math.min(want,reader.scrollHeight-reader.clientHeight)))<1&&i>2){await frame();if(Math.abs(n.offsetTop+n.offsetHeight*f-reader.clientHeight/2-want)<1)return true;}
        reader.scrollTop=want;await frame();}return false;};
      window.centred=name=>{const n=node(name);if(!n)return false;const r=n.getBoundingClientRect(),h=reader.getBoundingClientRect(),c=h.top+h.height/2;return r.top<c&&r.bottom>c;};
      window.P=n=>mvCtx.player.list().find(p=>p.page.name===n);`);
    const toPage = (n, f = 0.5) => wait(() => js(`toPage(${JSON.stringify(n)},${f})`), 'scrolled to ' + n);
    // 总控栏显示出来并稳定（正在收起的等它收完再按 T 呼出）。
    const showBar = () =>
      wait(async () => {
        const st = await js(
          'controlbar.hidden?"hidden":controlbar.classList.contains("leaving")?"leaving":controlbar.getAnimations().length?"moving":"shown"',
        );
        if (st === 'hidden') {
          await key('t');
          await wait(() => js('!controlbar.hidden'), 'T shows the control bar');
        }
        return st === 'shown';
      }, 'control bar');
    // 长按 Shift+F：标记范围的快捷键（长按才触发，与点按的 F 区分）。
    const holdShiftF = async () => {
      const p = { key: 'F', code: 'KeyF', windowsVirtualKeyCode: 70, modifiers: 8 };
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...p, text: 'F' });
      await js('new Promise(r=>setTimeout(r,700))');
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
    };
    const front = () => js(`(()=>{const f=mvCtx.range.front();return f&&[f.book.title,f.page.name,f.t??null];})()`);
    const dialogOpen = () => js('document.querySelector("#addTo")?.open===true');
    // 媒体的「标记范围」：文件行上悬停播放键弹出媒体功能面板，点它的「标记范围」。
    const markViaPanel = async () => {
      await showBar();
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 300 }); // 先移开，上一次的面板收起后再悬停
      await wait(() => js('!document.querySelector(".mp:popover-open")'), 'the media panel closes');
      const [x, y] = await js(
        `(()=>{const r=document.querySelector('#filebar .fb-play').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
      );
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await wait(
        () => js('!!document.querySelector(".mp:popover-open [data-id=mp-section]")'),
        'the media panel opens',
      );
      await settled();
      await tap('.mp:popover-open [data-id=mp-section]');
    };
    // 带虚拟键码的按键（对话框的 Esc 关闭是浏览器按虚拟键码触发的 cancel）。
    const press = async (k) => {
      const p = { key: k, code: k, windowsVirtualKeyCode: 27 };
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...p });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
    };
    // 真实的对话框：选行（'new' 或虚拟书的 id）、位置、确认，等它关闭。
    const addDialog = async ({ row, where, name } = {}) => {
      await wait(dialogOpen, 'the Add to virtual book dialog');
      if (name != null) {
        await js('document.querySelector("#addToList .at-input").select()');
        await cdp('Input.insertText', { text: name });
      }
      if (row) await tap(`#addToList .at-item[data-id="${row}"]`);
      if (where) await tap(`.at-where [data-where="${where}"]`);
      await tap('#addToOk');
      await wait(async () => !(await dialogOpen()), 'the dialog closes');
    };
    // 全屏缩略图：格子、右键点选、批量操作菜单。
    const cell = (i) => `.ov-item[data-i="${i}"]`;
    const openOverview = async () => {
      await js('reader.focus()');
      await key('v');
      await wait(() => js('overview.open&&document.querySelectorAll(".ov-item").length>0'), 'the overview opens');
      await settled();
    };
    const closeOverview = async () => {
      await js(
        "new Promise(r=>{overview.addEventListener('close',()=>setTimeout(r),{once:true});mvCtx.overview.thumbs.close(true)})",
      );
    };
    const center = (sel) =>
      js(
        `(()=>{const n=document.querySelector(${JSON.stringify(sel)});n.scrollIntoView({block:'nearest'});const r=n.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2,r.left,r.right,r.top,r.bottom];})()`,
      );
    const mouse = (type, x, y, extra = {}) =>
      cdp('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        clickCount: 1,
        ...extra,
      });
    const rclick = async (sel) => {
      const [x, y] = await center(sel);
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
    };
    const picked = () =>
      js('[...document.querySelectorAll(".ov-item.is-picked")].map(n=>+n.dataset.i).sort((a,b)=>a-b)');
    const bulk = async (label) => {
      await js('document.querySelector(".ov-bulk").click()');
      await wait(() => js('document.querySelector(".ov-bulk-pop").matches(":popover-open")'), 'the batch menu');
      await js(
        `[...document.querySelectorAll('.ov-bulk-pop .bulk-actions button')].find(b=>b.textContent.startsWith(${JSON.stringify(label)})).click()`,
      );
    };

    // ===== 1. 普通的书里两次触发「标记范围」→ 真实对话框 → 新建虚拟书 =====
    await goBook('Src A');
    // 第一次：b.wav 定位到 3.5 秒处，点媒体功能面板的「标记范围」按钮（媒体取它的当前时间）。
    await toPage('b.wav');
    await wait(() => js(`el('b.wav')?.readyState>=1`), 'b loads');
    await js(
      `new Promise(r=>{const e=el('b.wav');e.addEventListener('seeked',()=>r(true),{once:true});e.currentTime=3.5;})`,
    );
    await markViaPanel();
    await wait(async () => (await front())?.[1] === 'b.wav', 'the front mark is on b.wav');
    assert.ok(Math.abs((await front())[2] - 3.5) < 0.3, 'The front mark of a media file has its time');
    assert.equal(await dialogOpen(), false, 'One trigger only sets the front mark');
    // 第二次：d.wav 到 6 秒处，同一个按钮；范围是 b（从 3.5 秒起）、三张图、d（到 6 秒止），对话框的摘要如实。
    await toPage('d.wav');
    await wait(() => js(`el('d.wav')?.readyState>=1`), 'd loads');
    await js(
      `new Promise(r=>{const e=el('d.wav');e.addEventListener('seeked',()=>r(true),{once:true});e.currentTime=6;})`,
    );
    await markViaPanel();
    await wait(dialogOpen, 'the second trigger opens the dialog');
    assert.equal(await js('addToSum.textContent').then((s) => s.split(' · ')[0]), '3 images');
    assert.match(await js('addToSum.textContent'), /2 media files · 0:1[01] in total/);
    assert.equal(await js('document.querySelector("#addToList [aria-selected=true]").dataset.id'), 'new');
    await shot('flow-dialog');
    await addDialog({ name: 'Mix' });
    assert.equal(await text(), 'Added to “Mix”');
    assert.equal(await front(), null, 'Confirming clears the front mark');
    await goBook('Src A'); // 不切书：仍在原书里
    const mix1 = await mixPages();
    assert.equal(mix1.length, 5);
    assert.deepEqual(
      mix1.map((p) => [p[0], p[1]]),
      [
        ['Src A', 'b.wav'],
        ['Src A', 'c0.svg'],
        ['Src A', 'c1.svg'],
        ['Src A', 'c2.svg'],
        ['Src A', 'd.wav'],
      ],
      'Pages are references to the original pages, in order',
    );
    assert.ok(Math.abs(mix1[0][2] - 3.5) < 0.3 && mix1[0][3] === null, 'b: from 3.5 s, to the end: ' + mix1[0]);
    assert.ok(mix1[4][2] === null && Math.abs(mix1[4][3] - 6) < 0.3, 'd: from the start, to 6 s: ' + mix1[4]);
    assert.ok(
      mix1.slice(1, 4).every((p) => p[2] === null && p[3] === null),
      'Images carry no range',
    );
    assert.equal(
      await vm(`const v=byTitle('Mix');return [ctx.virtual.is(v),v.sources.length,v.ordered]`).then((x) => x.join()),
      'true,0,manual',
      'A virtual book: no sources, manual order',
    );

    // ===== 2. 另一本书里长按 Shift+F 两次 → 加到已有的虚拟书（末尾） =====
    await goBook('Src B');
    await toPage('p0.svg');
    await holdShiftF();
    await wait(async () => (await front())?.[1] === 'p0.svg', 'the front mark in Src B');
    await toPage('p1.svg');
    await holdShiftF();
    await wait(dialogOpen, 'the dialog opens on the second long press');
    assert.equal(await js('addToSum.textContent'), '2 images');
    const mixId = await vm(`return byTitle('Mix').id`);
    assert.equal(
      await js('document.querySelector("#addToList [aria-selected=true]").dataset.id'),
      mixId,
      'The virtual book added to last is preselected',
    );
    await addDialog({ row: mixId, where: 'end' });
    assert.deepEqual(
      (await mixPages()).slice(5),
      [
        ['Src B', 'p0.svg', null, null],
        ['Src B', 'p1.svg', null, null],
      ],
      'Appended at the end',
    );

    // ===== 3. 前置标记在全屏缩略图的格子上；取消后消失 =====
    await goBook('Src A');
    await toPage('c1.svg');
    await holdShiftF();
    await wait(async () => (await front())?.[1] === 'c1.svg', 'the front mark on c1');
    await openOverview();
    assert.deepEqual(
      await js('[...document.querySelectorAll(".ov-item:has(>.t-el)")].map(n=>n.dataset.name)'),
      ['c1.svg'],
      'The front mark is on the cell of its page',
    );
    assert.equal(await js(`document.querySelector('.ov-item:has(>.t-el)').dataset.i`), '4');
    // 取消标记：悬停入口的弹出里点「取消标记」（全屏缩略图盖着文件行，先关掉）。
    await closeOverview();
    await showBar();
    const sec = await js(
      `(()=>{const r=document.querySelector('#filebar [data-slot=section]').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
    );
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sec[0], y: sec[1] });
    await wait(() => js('!!document.querySelector(".range-pop:popover-open")'), 'the pop opens on hover');
    await tap('.range-pop:popover-open [data-id=range-cancel]');
    await wait(async () => (await front()) === null, 'the mark is cancelled');
    await openOverview();
    assert.equal(await js('document.querySelectorAll(".ov-item .t-el").length'), 0, 'No front mark after cancelling');

    // ===== 4. 同一个全屏缩略图：右键多选 →「批量操作」→「添加到虚拟书」→ 已有的、开头 =====
    await rclick(cell(3));
    await rclick(cell(4));
    assert.deepEqual(await picked(), [3, 4]);
    await bulk('Add to a virtual book');
    await wait(dialogOpen, 'the real dialog opens from the batch menu');
    assert.equal(await js('addToSum.textContent'), '2 images');
    await addDialog({ row: mixId, where: 'start' });
    const mix2 = await mixPages();
    assert.equal(mix2.length, 9);
    assert.deepEqual(
      mix2.slice(0, 3).map((p) => [p[0], p[1]]),
      [
        ['Src A', 'c0.svg'],
        ['Src A', 'c1.svg'],
        ['Src A', 'b.wav'],
      ],
      'The picked pages were added at the start',
    );
    assert.deepEqual(await picked(), [], 'Adding clears the picks');
    assert.equal(await js('document.querySelector(".ov-bulk .nbadge").textContent'), '');
    await closeOverview();

    // ===== 5. 打开这本虚拟书 =====
    await js('barTitle.click()');
    await wait(() => js('shelf.open&&document.querySelectorAll("#books .book").length>=3'), 'the shelf');
    await wait(
      () =>
        js(
          `[...document.querySelectorAll('#books .book')].some(b=>b.querySelector('.pick').getAttribute('aria-label')==='Mix')`,
        ),
      'the virtual book is on the shelf',
    );
    await tap('#books .book:has(.virt-mark) .cover, #books .book:has(.virt-corner) .cover');
    await wait(() => js('bookTitle.textContent==="Mix"&&!shelf.open'), 'the virtual book opens');
    await js('reader.focus()');
    const names = await mixNames();
    assert.equal(names.length, 9);
    // 顶部工具栏：书名前有虚拟书标识。
    assert.equal(
      await js(
        `(()=>{const m=document.querySelector('#bar .bar-virt'),t=bookTitle.getBoundingClientRect();return !!m&&!m.hidden&&m.getBoundingClientRect().right<=t.left+1&&m.getBoundingClientRect().width>0;})()`,
      ),
      true,
      'The virtual book mark sits before the title',
    );
    // 页能显示：图片读到了原图，音频挂上了原文件。
    await toPage(names[0]);
    await wait(
      () => js(`node(${JSON.stringify(names[0])})?.querySelector('img')?.naturalHeight>0`),
      'an image page shows',
    );
    // ===== 5b. 虚拟书的图片页上「在原书中显示」→ 切到原书并定位到原页（还没有当前曲目，文件行显示的是这一页） =====
    const [pageName, refName] = await vm(
      `const v=byTitle('Mix'),p=v.pages.find(p=>p.ref.page==='c1.svg');return [p.name,p.ref.page]`,
    );
    await goBook('Mix');
    await toPage(pageName);
    await showBar();
    await wait(
      () =>
        js(
          `(b=>!!b&&!b.hidden&&!b.getAttribute('aria-disabled'))(document.querySelector('#filebar [data-slot=origin]'))`,
        ),
      'the origin button shows',
    );
    assert.equal(
      await js('document.querySelector("#filebar [data-slot=origin]").getAttribute("aria-label")'),
      'Show in the original book: Src A',
    );
    await tap('#filebar [data-slot=origin]');
    await wait(() => js('bookTitle.textContent==="Src A"'), 'switched to the original book');
    await wait(() => js(`centred(${JSON.stringify(refName)})`), 'the original page is in the middle');
    assert.equal(await js('document.querySelector("#bar .bar-virt").hidden'), true, 'No virtual mark on a normal book');

    await goBook('Mix');
    const names2b = await mixNames();
    assert.deepEqual(names2b, names, 'Showing in the original book changes nothing in the virtual book');

    // 带范围的媒体：d.wav 的页（到 6 秒止），定位到 4.5 秒后点播放，播到 b 即播完、停在范围内。
    const z1 = names[6];
    await toPage(z1);
    await wait(
      () => js(`P(${JSON.stringify(z1)})?.state==='ready'&&mvCtx.player.api.duration(P(${JSON.stringify(z1)}))>10`),
      'd loads',
    );
    await js(
      `(()=>{const p=P(${JSON.stringify(z1)});window.dP=p;window.maxT=0;let on=false;p.el.addEventListener('play',()=>{on=true;});p.el.addEventListener('timeupdate',()=>{if(on)maxT=Math.max(maxT,p.el.currentTime);});
        return new Promise(r=>{p.el.addEventListener('seeked',()=>r(true),{once:true});mvCtx.player.api.seek(p,4.5);});})()`,
    );
    await showBar();
    await tap('#filebar .fb-play');
    // 播完后正文跟到下一项（原曲目在眼前，follow.mjs），这一页随即滚出视窗、「播完」标记被清掉：经记下的播放器 dP 看它停下、曲目换走。
    await wait(
      () => js(`dP.el.paused&&mvCtx.media.queue.track()?.page.name!==${JSON.stringify(z1)}`),
      'played to the end of the range and moved on',
    );
    assert.ok(
      (await js('maxT')) > 5.5 && (await js('maxT')) < 8,
      'Stops at b (6 s), not the end of the file (12 s): ' + (await js('maxT')),
    );
    assert.equal(await js('dP.el.paused'), true);
    // d 播完照常接续到播放列表的下一项（b.wav，从它的范围起点 3.5 秒起播，不从 0 起）。
    const a1 = names[2];
    await wait(() => js(`!!P(${JSON.stringify(a1)})&&!P(${JSON.stringify(a1)}).el.paused`), 'b goes on after d');
    const t0 = await js(`mvCtx.player.api.time(P(${JSON.stringify(a1)}))`);
    assert.ok(t0 >= 3.4 && t0 < 6, 'Starts inside the range, not at 0: ' + t0);
    await js(`mvCtx.player.api.pause(P(${JSON.stringify(a1)}))`);

    // ===== 6. 全屏缩略图里的「在原书中显示」按钮、「移到末尾」与拖动排序 =====
    // 阅读位置放在第 6 页，编辑后要仍在这一页上。
    const here = names[5];
    await toPage(here);
    await wait(() => js(`mvCtx.view.anchor()?.name===${JSON.stringify(here)}`), 'reading on the 6th page');
    await openOverview();
    assert.equal(await js('document.querySelectorAll(".ov-title .virt-mark").length'), 1, 'The title has the mark');
    assert.equal(
      await js('document.querySelectorAll(".ov-item:not(.fold) > .t-tr > .ov-origin").length'),
      1,
      'The selected cell has the show-in-original button (built on demand, top-right)',
    );
    await shot('flow-origin');
    // 虚拟书里音频的图取原书的封面，不是虚拟书自己的。
    const covers = await js('[...document.querySelectorAll(".ov-item .mv-tile.audio")].map(n=>n.dataset.coverBook)');
    assert.ok(covers.length > 0, 'There are audio tiles');
    const srcA = await vm(`return byTitle('Src A').id`);
    assert.deepEqual(new Set(covers), new Set([srcA]), 'Audio tiles use the original book cover');
    await rclick(cell(0));
    await rclick(cell(1));
    assert.deepEqual(await picked(), [0, 1]);
    await bulk('Move to end');
    await wait(async () => (await mixNames()).at(-1) === names[1], 'moved to the end');
    const names2 = await mixNames();
    assert.deepEqual(names2, [...names.slice(2), names[0], names[1]], 'The two pages moved to the end, in their order');
    assert.equal(
      await vm(`return ctx.view.anchor()?.name`),
      here,
      'The reading position stays on its page after moving',
    );
    assert.equal(await js('document.querySelector(".ov-item.is-cur").dataset.name'), here);
    // 拖动排序：点选第一格（b.wav），按住拖到第 4 格的右半边松手，插到它之后。
    await js('mvCtx.overview.thumbs.close(true)');
    await wait(() => js('!overview.open'));
    await openOverview();
    await rclick(cell(0));
    const [, , , tr] = await center(cell(3));
    const [, ty] = await center(cell(3));
    const [sx, sy] = await center(cell(0));
    await mouse('mousePressed', sx, sy);
    for (let k = 1; k <= 6; k++) await mouse('mouseMoved', sx + ((tr - 8 - sx) * k) / 6, sy + ((ty - sy) * k) / 6);
    await wait(() => js('!document.querySelector(".ov-drop").hidden'), 'the insertion bar shows');
    await mouse('mouseReleased', tr - 8, ty);
    const dragged = [...names2.slice(1, 4), names2[0], ...names2.slice(4)];
    await wait(async () => (await mixNames()).join() === dragged.join(), 'the dragged page lands after the 4th cell');
    assert.equal(
      await vm(`return ctx.view.anchor()?.name`),
      here,
      'The reading position stays on its page after dragging',
    );
    assert.equal(await js('overview.open'), true, 'A drag is not a click');
    await closeOverview();

    // ===== 8. 删除原书：确认框写明虚拟书受影响，确认后虚拟书里来自它的页被移除 =====
    await goBook('Src A');
    await key('Delete', { code: 'Delete' });
    await wait(() => js('window.asked?.length>0'), 'the delete confirm');
    const asked = await js('window.asked[0]');
    assert.match(asked, /1 virtual books?/i, 'The confirm box counts the affected virtual book: ' + asked);
    assert.match(asked, /removed/i);
    await wait(() => vm(`return !byTitle('Src A')`), 'Src A is deleted');
    assert.deepEqual(
      await mixPages(),
      [
        ['Src B', 'p0.svg', null, null],
        ['Src B', 'p1.svg', null, null],
      ],
      'Pages from the deleted book are removed from the virtual book, the others stay',
    );
    assert.equal(await vm(`return ctx.virtual.list().length`), 1);
    return 'virtual book end to end with no stubs: mark range twice (media panel, long Shift+F) into the real Add dialog (new / existing), front mark on the overview cell, batch add from the overview, open the virtual book (mark, playback inside the range, origin buttons, move to end, drag), show in the original book, delete the original';
  },
);
