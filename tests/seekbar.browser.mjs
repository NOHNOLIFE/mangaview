// 进度条组件（media/trackbar.mjs）与悬停预览（media/peek.mjs）：文件栏与播放器的标题行 + 播放行是同一个组件（两个书签按钮开头），
// 悬停预览（视频的画面 + 时间，指向书签标记时让位给标记的提示，离开即释放隐藏的 <video>；音频的图 + 字幕 + 时间），
// 合并进度条的时间轴（用一个替身 ctx.media.merge：时间为轴上的位置 / 轴总长，不同文件之间的分隔，标记按轴上的位置，
// 点到别的文件交给 merge.seek，同一文件里照常定位，播放器同样）。
// 独立临时配置 + OPFS 测试数据；视频、音频由 tests/media-fixtures.mjs 现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'seekbar', media: true, autoplay: true, size: '1280,900', lang: 'en-US' },
  async ({ js, wait, delay, move, click, key, shot }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
    await js(`(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('Seek',{create:true});
      await mvMedia.write(dir,'01 one.webm',await mvMedia.webm({seconds:4,width:320,height:180}));
      await mvMedia.write(dir,'02 two.webm',await mvMedia.webm({seconds:3,width:320,height:180}));
      await mvMedia.write(dir,'03 song.wav',mvMedia.wav({seconds:6}));
      await mvMedia.write(dir,'03 song.srt',new Blob(['1\\n00:00:00,000 --> 00:00:06,000\\nLa la\\n']));
      window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
      await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`!!document.querySelector('#reader .page[data-name="01 one.webm"]')`), 'book opened');
    await js(`window.P=n=>mvCtx.player.list().find(p=>p.page.name===n);
      window.node=n=>reader.querySelector('.page[data-name="'+CSS.escape(n)+'"]');
      window.peek=()=>import('./src/media/peek.mjs').then(m=>m.peekState());
      window.pop=()=>{const e=document.querySelector('.mv-peek');return e&&e.matches(':popover-open')?{time:e.querySelector('.mv-peek-time').textContent,pic:!e.querySelector('.mv-peek-pic').hidden,art:!e.querySelector('.mv-peek-art').hidden&&!!e.querySelector('.mv-peek-art .mv-art'),sub:e.querySelector('.mv-peek-sub').hidden?null:e.querySelector('.mv-peek-sub').textContent,kind:e.dataset.kind}:null;};
      window.at=(sel,f)=>{const r=document.querySelector(sel).getBoundingClientRect();return [r.left+r.width*f,r.top+r.height/2];};`);
    // 当前曲目：01 one（暂停），总控栏用 T 打开（不随指针收起）。
    await wait(() => js(`!!P('01 one.webm')&&mvCtx.player.api.duration(P('01 one.webm'))>3`), 'video metadata');
    await js(
      `(async()=>{const p=P('01 one.webm');mvCtx.media.press(p,'bar');for(let i=0;i<100&&p.el.paused;i++)await new Promise(r=>setTimeout(r,30));mvCtx.player.api.pause(p);mvCtx.player.api.seek(p,2);})()`,
    );
    await wait(
      () => js(`mvCtx.media.track()===P('01 one.webm')&&Math.abs(P('01 one.webm').el.currentTime-2)<0.05`),
      'track at 2 s',
    );
    await key('t');
    await wait(() => js('!controlbar.hidden&&!controlbar.getAnimations().length'), 'control bar');

    // ---- 同一个组件：文件栏的标题行 / 播放行带组件的类，按钮区以「添加书签」「标记范围」开头。
    assert.deepEqual(
      await js(`[!!filebar.querySelector('.fb-head.tb-head > .fb-name.tb-name + .fb-head-tools.tb-tools'),
        !!filebar.querySelector('.fb-line.tb-line > .fb-play.tb-play + .mv-bar + .fb-time.tb-time'),
        [...filebar.querySelector('.fb-head-tools').children].slice(0,2).map(b=>b.dataset.slot)]`),
      [true, true, ['bookmark', 'section']],
      'File bar: the shared title and playback rows, starting with the two bookmark buttons',
    );
    // 添加书签（作用于显示的文件：当前曲目的 2 秒处），标记画在进度条中间。
    await js(`filebar.querySelector('[data-slot="bookmark"]').click()`);
    await wait(() => js(`filebar.querySelectorAll('.fb-line .mv-mk.mark').length===1`), 'the bookmark mark');
    const markLeft = await js(`parseFloat(filebar.querySelector('.fb-line .mv-mk.mark').style.left)`);
    assert.ok(Math.abs(markLeft - 50) < 2, 'Mark at 2 s of 4 s: ' + markLeft);

    // ---- 指针划过进度条（没有停下）：浮层一次也不出现。
    const [x75, yBar] = await js(`at('#filebar .fb-line .mv-bar',0.75)`);
    // 划过用页内事件模拟（经 CDP 逐个发鼠标事件时，机器忙起来相邻两个的间隔会超过停稳时间）。
    const swept =
      await js(`(async()=>{const b=document.querySelector('#filebar .fb-line .mv-bar'),r=b.getBoundingClientRect();
      for(let i=0;i<=8;i++)b.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse',clientX:r.left+r.width*(0.05+0.7*i/8),clientY:r.top+r.height/2}));
      await new Promise(q=>requestAnimationFrame(()=>requestAnimationFrame(q)));const during=!!pop();
      b.dispatchEvent(new PointerEvent('pointerleave'));await new Promise(q=>setTimeout(q,500));return [during,!!pop()];})()`);
    assert.deepEqual(
      swept,
      [false, false],
      'A sweep across the bar does not pop the preview, neither during nor after',
    );

    // ---- 悬停预览：视频是画面 + 时间；先只有时间，停留后取到画面（缓存一张）。
    await move(x75 - 3, yBar);
    await move(x75, yBar);
    await wait(async () => (await js('pop()'))?.time === '0:03', 'preview with the time');
    await wait(async () => (await js('pop()'))?.pic && (await js('peek()')).cached >= 1, 'the frame arrives');
    assert.deepEqual(
      await js(`(()=>{const e=document.querySelector('.mv-peek').getBoundingClientRect(),b=document.querySelector('#filebar .mv-bar').getBoundingClientRect();
        return [e.bottom<=b.top,Math.abs((e.left+e.right)/2-${x75})<2,getComputedStyle(document.querySelector('.mv-peek')).pointerEvents,pop().kind];})()`),
      [true, true, 'none', 'video'],
      'Above the pointer, not taking the pointer',
    );
    await shot('seekbar-peek-video');
    // 画面按比例缩进 200 × 132 之内：横屏受宽度限制，竖屏受高度限制、浮层随之变窄。
    const fitted = () =>
      js(
        `(()=>{const c=document.querySelector('.mv-peek-pic'),r=c.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height),Math.round(document.querySelector('.mv-peek').getBoundingClientRect().width)];})()`,
      );
    const wide = await fitted();
    assert.ok(wide[0] === 200 && Math.abs(wide[1] - 112.5) <= 1, 'A wide frame: ' + wide);
    const tall = await (async () => {
      await js(
        `(()=>{const c=document.querySelector('.mv-peek-pic');window.was=[c.width,c.height];c.width=240;c.height=426;})()`,
      );
      const r = await fitted();
      await js(`(()=>{const c=document.querySelector('.mv-peek-pic');c.width=was[0];c.height=was[1];})()`);
      return r;
    })();
    assert.ok(tall[1] === 132 && tall[0] < 80 && tall[2] < wide[2], 'A tall frame is limited by height: ' + tall);
    // 指向书签标记：标记的提示优先，预览收起。
    const [x50] = await js(`at('#filebar .fb-line .mv-bar',0.5)`);
    await move(x50, yBar);
    await wait(
      async () => !(await js('pop()')) && (await js(`!!document.querySelector('.mv-tip:popover-open')`)),
      'the mark tip wins',
    );
    // 离开进度条：预览收起、隐藏的 <video> 不再持有文件。
    await move(640, 120);
    await wait(
      async () => !(await js('pop()')) && !(await js('peek()')).open && !(await js('peek()')).busy,
      'released',
    );

    // ---- 合并进度条（替身 ctx.media.merge）：01 one（0–4）+ 02 two（0–3），轴长 7 秒。
    await js(`(()=>{const b=mvCtx.current,p1=b.pages.find(p=>p.name==='01 one.webm'),p2=b.pages.find(p=>p.name==='02 two.webm');window.seeks=[];window.realMerge=mvCtx.media.merge;
      mvCtx.media.merge={on:true,minutes:30,force:false,pending:null,watch:()=>()=>{},join:()=>null,set(){},timelineOf:(p)=>p.page===p1||p.page===p2?{spans:[{book:b,page:p1,a:0,b:4},{book:b,page:p2,a:0,b:3}]}:null,seek:(s,t)=>seeks.push([s.page.name,+t.toFixed(1)])};
      mvCtx.emit('media','merge');})()`);
    await wait(
      () => js(`filebar.querySelector('.fb-time .mv-clock').textContent.endsWith('/ 0:07')`),
      'time on the merged axis',
    );
    assert.deepEqual(
      await js(
        `[+(filebar.querySelector('.fb-line .mv-track')?.dataset.gaps||0),Math.round(parseFloat(filebar.querySelector('.fb-line .mv-mk.mark').style.left)*10)/10,filebar.querySelector('.fb-time .mv-clock').textContent]`,
      ),
      [1, 28.6, '0:02 / 0:07'],
      'One file separator; the mark at 2 s of 7 s; position / axis length',
    );
    // 点到 02 two 上：交给 merge.seek（那个文件的 2.3 秒）；点在 01 one 上：照常定位。
    await click(...(await js(`at('#filebar .fb-line .mv-bar',0.9)`)));
    await wait(() => js('seeks.length===1'), 'merge.seek');
    const [file2, t2] = await js('seeks[0]');
    assert.equal(file2, '02 two.webm');
    assert.ok(Math.abs(t2 - 2.3) < 0.15, 'Time in the other file: ' + t2);
    await click(...(await js(`at('#filebar .fb-line .mv-bar',0.2)`)));
    await wait(() => js(`Math.abs(P('01 one.webm').el.currentTime-1.4)<0.15`), 'seek within the shown file');
    assert.equal(await js('seeks.length'), 1);
    // 预览按指针所在的 span 取文件与时间：85% 处是 02 two。
    const [x85] = await js(`at('#filebar .fb-line .mv-bar',0.85)`);
    await move(x85 - 2, yBar);
    await move(x85, yBar);
    await wait(async () => (await js('pop()'))?.time === '0:05', 'preview on the merged axis');
    await wait(async () => (await js('pop()'))?.pic && (await js('peek()')).cached >= 2, 'a frame of the other file');
    await move(640, 120);
    await wait(async () => !(await js('pop()')) && !(await js('peek()')).open, 'released again');

    // ---- 播放器面板（装进普通容器）：同一个组件，标题行右端是两个书签按钮 + 「固定」，进度条同样是合并的。
    await js(
      `window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:480px;height:420px;z-index:50';document.body.append(box);window.view=mvCtx.deck.mount(box);`,
    );
    await wait(
      () => js(`box.querySelector('.deck-line .mv-clock')?.textContent.endsWith('/ 0:07')`),
      'deck: merged axis',
    );
    assert.deepEqual(
      await js(
        `[[...box.querySelectorAll('.deck-tools .deck-marks.tb-tools > [data-id]')].map(b=>b.dataset.id),+(box.querySelector('.deck-line.tb-line .mv-track')?.dataset.gaps||0),box.querySelectorAll('.deck-line .mv-mk.mark').length]`,
      ),
      [['bookmark', 'section', 'pin', 'exit'], 1, 1],
      'Player: the same rows; the merged axis with the mark',
    );
    await shot('seekbar-deck');
    // 合并关闭（timelineOf 不再给出）：回到这个文件自己的轴。
    await js(`mvCtx.media.merge=realMerge;mvCtx.emit('media','merge');`);
    await wait(
      () =>
        js(
          `box.querySelector('.deck-line .mv-clock').textContent.endsWith('/ 0:04')&&filebar.querySelector('.fb-time .mv-clock').textContent.endsWith('/ 0:04')`,
        ),
      'own axis again',
    );
    assert.equal(
      await js(`box.querySelectorAll('.deck-line .mv-sep').length+filebar.querySelectorAll('.fb-line .mv-sep').length`),
      0,
    );
    await js('view.destroy();box.remove()');

    // ---- 音频卡片的进度条：预览是它的图 + 该时间点的字幕 + 时间，不读画面。（先收起总控栏，免得盖住卡片。）
    await key('t');
    await wait(() => js('controlbar.hidden'), 'control bar hidden');
    // 页节点只为视窗附近建：先按书坐标滚到它，再居中。
    await js(`mvCtx.view.top=mvCtx.view.panes[0].starts[mvCtx.current.pages.findIndex(p=>p.name==='03 song.wav')]`);
    await wait(() => js(`!!node('03 song.wav')`), 'the audio page is built');
    await js(`node('03 song.wav').scrollIntoView({block:'center'})`);
    await wait(
      () =>
        js(
          `!!P('03 song.wav')&&mvCtx.player.api.duration(P('03 song.wav'))>5&&!!mvCtx.media.subs.cues(P('03 song.wav'))`,
        ),
      'audio with subtitles',
    );
    const [xa, ya] = await js(`at('.page[data-name="03 song.wav"] .mv-shell .mv-bar',0.5)`);
    await move(xa - 2, ya);
    await move(xa, ya);
    await wait(async () => (await js('pop()'))?.kind === 'audio', 'audio preview');
    assert.deepEqual(
      await js('pop()'),
      { time: '0:03', pic: false, art: true, sub: 'La la', kind: 'audio' },
      'Audio: its picture, the subtitle at that time, the time',
    );
    await shot('seekbar-peek-audio');
    await move(640, 880);
    await wait(async () => !(await js('pop()')), 'gone');
    return 'file bar and player share the title / playback rows (two bookmark buttons first), hover preview (video frame fetched after a dwell and cached, above the pointer, yields to the mark tip, released on leaving; audio picture + subtitle + time), merged time line (axis length, file separator, marks on the axis, other files through merge.seek, own file seeks normally, back to the own axis)';
  },
);
