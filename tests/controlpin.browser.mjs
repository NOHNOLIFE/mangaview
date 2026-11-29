// 总控栏的「固定」与「退出折叠」、音频卡片的版式（2.2.13）：
// - 固定（文件栏标题行最右端的开关）：总控栏连同文件栏停靠在阅读区底部常显、阅读区让出高度且视窗中心的内容不动；移开指针、Esc 不收起，
//   T 只开关顶部工具栏；切换文件类型高度不变；布局类偏好、重新载入后仍固定；视频全屏时不停靠，退出后恢复。
// - 退出折叠：混合且不只播区段时变灰；漫画 / 影音模式或开着只播区段时可用，点击停止自动滚动、切回混合、关闭只播区段（ctx.fold 不存在时的退路）；
//   有 ctx.fold 时按它的 on 判断、点击调用它的 exit()。
// - 音频卡片：上下各 24px 的空白（点空白不播放）、4 行字幕区，卡片窄时字幕字号与小图随之缩小。
// 独立临时配置 + OPFS 测试数据，视频、音频由 tests/media-fixtures.mjs 现场生成。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'controlpin', media: true, autoplay: true, lang: 'en-US' },
  async ({ js, wait, delay, tap, move, key, cdp, shot }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
    await js(`localStorage.setItem('mv2:autoplay','false')`);
    await js(`(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('Deck',{create:true});
      const svg=(c)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="100%" height="100%" fill="'+c+'"/></svg>'],{type:'image/svg+xml'});
      await mvMedia.write(dir,'01.svg',svg('teal'));await mvMedia.write(dir,'02.svg',svg('#345'));
      for(const n of ['03 a.wav','04 b.wav'])await mvMedia.write(dir,n,mvMedia.wav({seconds:4}));
      await mvMedia.write(dir,'05 clip.webm',await mvMedia.webm({seconds:1,width:320,height:180}));
      await mvMedia.write(dir,'06.svg',svg('purple'));await mvMedia.write(dir,'07.svg',svg('#543'));
      window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`bookTitle.textContent==='Deck'`), 'book');
    const helpers = `window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
      window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
      window.toPage=async name=>{const i=mvCtx.current.pages.findIndex(p=>p.name===name);if(i<0)return false;mvCtx.view.jump({i,f:0.5});
        for(let k=0;k<200;k++){await frame();const n=node(name);if(!n)continue;const want=Math.max(0,Math.min(n.offsetTop+n.offsetHeight/2-reader.clientHeight/2,reader.scrollHeight-reader.clientHeight));
          if(Math.abs(reader.scrollTop-want)<1&&k>2)return true;if(k%20===19)mvCtx.view.jump({i,f:0.5});}return false;};`;
    await js(helpers);
    await js('reader.focus()');
    const B = (id) => `document.querySelector('#controlbar [data-id="${id}"]')`;
    const pinBtn = `document.querySelector('#filebar [data-head="pin"]')`;
    const geo = () =>
      js(`(()=>{const b=controlbar.getBoundingClientRect(),r=reader.getBoundingClientRect();return {shown:!controlbar.hidden&&!controlbar.classList.contains('leaving'),docked:controlbar.classList.contains('docked'),
        bottom:Math.round(innerHeight-b.bottom),left:Math.round(b.left-r.left),width:Math.round(b.width-r.width),gap:Math.round(b.top-r.bottom),h:Math.round(b.height),readerBottom:Math.round(innerHeight-r.bottom)};})()`);
    const anchor = () => js('JSON.stringify(mvCtx.view.anchor())');
    const openBar = async () => {
      const [w, h] = await js('[innerWidth,innerHeight]');
      await move(w / 2, h / 2);
      await move(w / 2, h - 3);
      await wait(() => js('!controlbar.hidden&&!controlbar.classList.contains("leaving")'), 'control bar');
      await delay(250);
    };

    // ---- 固定：开关在文件栏标题行的最右端（画中画之后），按下 = 固定中。
    assert.ok(await js(`toPage('02.svg')`));
    await openBar();
    assert.deepEqual(
      await js(
        `(()=>{const p=${pinBtn},tools=p.parentElement;return [tools.lastElementChild===p,p.getAttribute('aria-pressed'),p.title,p.querySelector('use').getAttribute('href')];})()`,
      ),
      [true, 'false', 'Pin the control bar', '#i-pin-bar'],
      'Pin toggle at the far right of the file bar title row',
    );
    const before = await anchor();
    await js(`${pinBtn}.click()`);
    await wait(async () => {
      const g = await geo();
      return g.docked && g.readerBottom === g.h;
    }, 'docked, the reading area above it');
    const g1 = await geo();
    assert.ok(
      g1.shown &&
        g1.bottom === 0 &&
        g1.left === 0 &&
        g1.width === 0 &&
        Math.abs(g1.gap) <= 1 &&
        g1.readerBottom === g1.h,
      'Docked at the bottom across the reading area, which gives up its height: ' + JSON.stringify(g1),
    );
    const after = JSON.parse(await anchor()),
      was = JSON.parse(before);
    assert.equal(after.name, was.name, 'The page in the middle stays');
    assert.equal(
      await js(
        `(()=>{const n=node(${JSON.stringify(was.name)}),r=reader.getBoundingClientRect();return Math.round(n.getBoundingClientRect().top-r.top+n.offsetHeight*${was.f}-r.height/2);})()`,
      ),
      0,
      'The content at the centre of the view does not move',
    );
    assert.equal(await js(`${pinBtn}.getAttribute('aria-pressed')`), 'true');
    assert.equal(await js(`localStorage.getItem('mv2:cbPin')`), 'true');
    assert.equal(
      await js(`import('./src/core/prefs.mjs').then(m=>m.prefs.has('cbPin'))`),
      true,
      'A layout preference (reset with the defaults)',
    );
    await shot('controlpin-docked');
    // 移开指针、Esc 不收起；T 只开关顶部工具栏。
    await move(400, 200);
    await delay(900);
    assert.equal((await geo()).shown, true, 'Leaving does not hide it');
    await key('Escape');
    await delay(300);
    assert.equal((await geo()).shown, true, 'Esc does not hide it');
    const toolbar = () =>
      js(`!document.getElementById('bar').hidden&&!document.getElementById('bar').classList.contains('leaving')`);
    const tb0 = await toolbar();
    await key('t');
    await wait(async () => (await toolbar()) !== tb0, 'T toggles the toolbar');
    assert.equal((await geo()).shown, true, 'T leaves the pinned bar alone');
    await key('t');
    await wait(async () => (await toolbar()) === tb0, 'T again');
    assert.equal((await geo()).shown, true);
    await js('reader.focus()');
    // 文件类型变了（图片 → 音频 → 视频）高度不变：播放行在图片时也占位。
    const h0 = (await geo()).h;
    for (const name of ['03 a.wav', '05 clip.webm', '06.svg']) {
      assert.ok(await js(`toPage('${name}')`));
      await wait(
        () => js(`document.querySelector('#filebar .fb-name').textContent.startsWith('${name.replace(/\.\w+$/, '')}')`),
        name + ' in the file bar',
      );
      await delay(50);
      const g = await geo();
      assert.ok(g.h === h0 && g.readerBottom === h0, name + ': same height ' + JSON.stringify(g));
    }
    assert.equal(
      await js(
        `(()=>{const l=document.querySelector('#filebar .fb-line');return !l.hidden&&getComputedStyle(l.querySelector('.fb-play')).visibility;})()`,
      ),
      'hidden',
      'On an image the play row keeps its place, with nothing shown',
    );
    // 视频全屏时不停靠（照常由底缘弹出），退出后恢复。按 media/shell.mjs 的做法标记全屏（body 的 .mv-fullvideo 与 'media' 'full' 事件），
    // 不依赖生成的视频在负载下能否播放。
    await js(`document.body.classList.add('mv-fullvideo');mvCtx.emit('media','full')`);
    await wait(async () => !(await geo()).docked && !(await geo()).shown, 'not docked in full screen');
    assert.equal(
      await js(`document.documentElement.style.getPropertyValue('--cbpin')`),
      '',
      'The reading area gets its height back',
    );
    await js(`document.body.classList.remove('mv-fullvideo');mvCtx.emit('media','full')`);
    await wait(async () => (await geo()).docked && (await geo()).shown, 'docked again');
    // 重新载入后仍固定。
    await cdp('Page.reload');
    await wait(() => js(`bookTitle.textContent==='Deck'`), 'reloaded');
    await js(helpers);
    await wait(async () => (await geo()).docked && (await geo()).shown, 'still pinned after reloading');
    // 取消固定：阅读区恢复全高，总控栏照常在指针移开后收起。
    await js(`${pinBtn}.click()`);
    await wait(async () => !(await geo()).docked, 'unpinned');
    await wait(async () => (await geo()).readerBottom === 0, 'full height again');
    await move(400, 300);
    await wait(async () => !(await geo()).shown, 'hides again once unpinned');
    assert.equal(await js(`localStorage.getItem('mv2:cbPin')`), 'false');

    // ---- 退出折叠（ctx.fold 不存在时的退路）。
    await openBar();
    const foldOff = () => js(`${B('foldExit')}.disabled`);
    const T = (k) => js(`mvCtx.transport.${k}`);
    assert.equal(await js('!!mvCtx.fold'), false, 'No ctx.fold on this branch');
    assert.equal(await foldOff(), true, 'Mixed: nothing folded');
    assert.equal(await js(`${B('foldExit')}.title`), 'Exit folding');
    await js(`${B('sections')}.click()`);
    assert.equal(await foldOff(), false, 'Sections only: folded');
    await js(`${B('foldExit')}.click()`);
    assert.deepEqual([await T('mode'), await T('sectionsOnly'), await foldOff()], ['mixed', false, true]);
    await js(`${B('mode-comic')}.click()`);
    assert.equal(await foldOff(), false, 'Comic: folded');
    await js(`mvCtx.transport.start()`);
    await wait(() => T('running'), 'auto-scroll runs in comic mode');
    await js(`${B('foldExit')}.click()`);
    assert.deepEqual(
      [await T('running'), await T('mode'), await T('sectionsOnly')],
      [false, 'mixed', false],
      'Exit folding: stops auto-scroll, back to mixed, sections only off',
    );
    await js(`${B('mode-media')}.click()`);
    assert.equal(await foldOff(), false, 'Media: folded');
    // 有 ctx.fold 时按它判断（'fold' 事件时更新）、点击调用 exit()。
    await js(`window.exits=0;mvCtx.fold={on:false,exit(){exits++;}};mvCtx.emit('fold')`);
    assert.equal(await foldOff(), true, 'ctx.fold.on decides');
    await js(`mvCtx.fold.on=true;mvCtx.emit('fold')`);
    assert.equal(await foldOff(), false);
    await js(`${B('foldExit')}.click()`);
    assert.deepEqual([await js('exits'), await T('mode')], [1, 'media'], 'Clicking calls ctx.fold.exit()');
    await js(`delete mvCtx.fold;mvCtx.transport.setMode('mixed')`);
    await shot('controlpin-foldexit');
    await move(400, 300);
    await wait(async () => !(await geo()).shown, 'bar hidden');

    // ---- 音频卡片：上下 24px 空白（AUDIO_H 246）、4 行字幕区；点空白不播放；窄时字幕字号与小图缩小。
    assert.ok(await js(`toPage('04 b.wav')`));
    const card = () =>
      js(`(()=>{const n=node('04 b.wav'),c=n.querySelector('.mv-card'),p=n.getBoundingClientRect(),r=c.getBoundingClientRect(),s=n.querySelector('.mv-card>.mv-subs'),a=n.querySelector('.mv-art').getBoundingClientRect(),cue=n.querySelector('.mv-cue');
        cue.textContent='one\\ntwo\\nthree\\nfour';cue.hidden=false;const q=cue.getBoundingClientRect(),S=s.getBoundingClientRect();
        return {page:Math.round(p.height),top:Math.round(r.top-p.top),bottom:Math.round(p.bottom-r.bottom),subs:Math.round(S.height),lines:Math.round(q.height/26),inside:q.top>=S.top-.5&&q.bottom<=S.bottom+.5,font:parseFloat(getComputedStyle(s).fontSize),art:[Math.round(a.width),Math.round(a.height)]};})()`);
    const c1 = await card();
    assert.deepEqual(
      [c1.page, c1.top, c1.bottom, c1.subs, c1.lines, c1.inside, c1.font, c1.art],
      [246, 24, 24, 104, 4, true, 20, [132, 132]],
      'Wide: 24px above and below, four subtitle lines, 20px text, 132px picture: ' + JSON.stringify(c1),
    );
    await shot('controlpin-audio-wide');
    // 点卡片上方的空白：不播放（点击落到正文，照常翻屏）。
    const [bx, by] = await js(
      `(()=>{const r=node('04 b.wav').getBoundingClientRect();return [r.left+r.width/2,r.top+10];})()`,
    );
    assert.equal(
      await js(`document.elementFromPoint(${bx},${by}).closest('.page.media')`),
      null,
      'The blank is not part of the media',
    );
    await move(bx, by);
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x: bx, y: by });
    await delay(400);
    assert.deepEqual(
      await js(`[...reader.querySelectorAll('video,audio')].filter(m=>!m.paused).length`),
      0,
      'Clicking the blank does not play',
    );
    await cdp('Emulation.setDeviceMetricsOverride', { width: 380, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(() => js('innerWidth===380'));
    assert.ok(await js(`toPage('04 b.wav')`));
    await delay(300);
    const c2 = await card();
    assert.ok(
      c2.page === 246 &&
        c2.subs === 104 &&
        c2.inside &&
        c2.font < 20 &&
        c2.font >= 13 &&
        c2.art[0] < 132 &&
        c2.art[0] === c2.art[1],
      'Narrow: smaller subtitle text and picture, same height: ' + JSON.stringify(c2),
    );
    await shot('controlpin-audio-narrow');
    return 'pin (far right of the file bar, docked across the reading area which gives up its height with the centre kept, not hidden by leaving / Esc / T, constant height across file types, layout preference kept after reload, not docked in video full screen), exit folding (greyed out in mixed mode, available in comic / media / sections only, stops auto-scroll and goes back to mixed without sections only, follows ctx.fold when present), audio card (24px blank above and below that does not play, four subtitle lines, smaller text and picture when narrow)';
  },
);
