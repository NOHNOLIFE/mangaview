// 字幕上的操作与音频卡片的音柱：字幕样式（无底色、白字黑描边）、单击字幕打开字幕列表（高亮、搜索、键盘与点击跳转、随播放更新、Esc / 点外面关闭、
// 上千条的虚拟列表、画中画窗口里在它自己的文档中打开）、右键横向拖动跳到上一条 / 下一条（没有字幕时提示缺少字幕）、左键在字幕上横向拖动快进 / 快退、不是当前曲目时照旧；音频卡片的字幕纵向居中；
// 没有字幕的音频的音柱（铺满字幕区、播放中跳动、暂停与减少动态效果时静止、不可见或在画中画里时停止、取不到真实音频时退回随机波形且照常播放）。
// 独立临时配置 + OPFS 测试数据；视频、音频由 tests/media-fixtures.mjs 现场生成，字幕在测试页里现场构造，不使用任何真实文件。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'sublist', media: true, autoplay: true, size: '1000,900', lang: 'en-US' },
  async ({ js, wait, delay, cdp, click, move, tap, key, shot }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
    await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
      window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
      window.el=name=>node(name)?.querySelector('video,audio')??(mvCtx.media.track()?.page.name===name?mvCtx.media.track().el:null);
      window.cueEl=name=>{const c=node(name)?.querySelector('.mv-cue');return c&&!c.hidden?c:null;};
      window.toPage=async name=>{let from=0;for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=from;from+=300;await frame();continue;}
        const want=n.offsetTop+n.offsetHeight/2-reader.clientHeight/2;if(Math.abs(reader.scrollTop-Math.max(0,Math.min(want,reader.scrollHeight-reader.clientHeight)))<1&&i>2){await frame();if(Math.abs(n.offsetTop+n.offsetHeight/2-reader.clientHeight/2-want)<1)return true;}
        reader.scrollTop=want;await frame();}return false;};
      window.dlg=(doc=document)=>doc.querySelector('dialog.sub-list');
      window.rows=(doc=document)=>[...(dlg(doc)?.querySelectorAll('.sl-row')??[])].sort((a,b)=>a.dataset.k-b.dataset.k);
      window.state=(doc=document)=>{const d=dlg(doc);return d?.open?{rows:rows(doc).length,on:rows(doc).find(r=>r.classList.contains('on'))?.lastChild.textContent??null,
        sel:rows(doc).find(r=>r.classList.contains('sel'))?.lastChild.textContent??null,focus:doc.activeElement===d.querySelector('input')}:null;};
      window.hudText=()=>{const h=document.querySelector('.mv-hud');return h&&!h.hidden?h.querySelector('.mv-hud-text').textContent:null;};
      window.barsOf=name=>mvCtx.player.list().find(p=>p.page.name===name)?.subs.querySelector('.mv-bars');
      window.hs=name=>[...barsOf(name).children].map(i=>i.style.getPropertyValue('--h')).join();
      window.srt=list=>new Blob([list.map((c,i)=>(i+1)+'\\n'+c[0]+' --> '+c[1]+'\\n'+c[2]+'\\n').join('\\n')]);`);
    const CLIP = '01 clip.webm',
      LONG = '02 long.webm',
      SONG = '03 song.wav',
      BARE = '04 bare.wav';
    const N = (s) => JSON.stringify(s);
    // Esc 要带键码，浏览器才把它当作关闭请求（对话框的 cancel）。
    const esc = async () => {
      for (const type of ['keyDown', 'keyUp'])
        await cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    };
    await js(`(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('Cues',{create:true});
      const ts=s=>{const h=Math.floor(s/3600),m=Math.floor(s/60)%60,x=s%60;return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+x.toFixed(3).padStart(6,'0').replace('.',',');};
      await mvMedia.write(dir,'01 clip.webm',await mvMedia.webm({seconds:6,width:320,height:180}));
      await mvMedia.write(dir,'01 clip.srt',srt([[ts(0),ts(1),'Alpha one'],[ts(1.5),ts(2.5),'Bravo two'],[ts(3),ts(4),'Charlie three'],[ts(4.5),ts(5.5),'Delta four']]));
      await mvMedia.write(dir,'02 long.webm',await mvMedia.webm({seconds:2,width:320,height:180}));
      await mvMedia.write(dir,'02 long.srt',srt(Array.from({length:1500},(_,i)=>[ts(i*2),ts(i*2+1),'Line '+i])));
      await mvMedia.write(dir,'03 song.wav',mvMedia.wav({seconds:8}));
      await mvMedia.write(dir,'03 song.lrc',new Blob(['[00:00.00]Lyric one\\n[00:03.00]Lyric two\\n']));
      await mvMedia.write(dir,'04 bare.wav',mvMedia.wav({seconds:30,freq:330}));
      await mvMedia.write(dir,'05 end.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="1800"><rect width="100%" height="100%" fill="teal"/></svg>'],{type:'image/svg+xml'}));
      localStorage.setItem('mv2:autoplay','false');
      window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`bookTitle.textContent==='Cues'`), 'book opened');
    const center = (expr) =>
      js(`(()=>{const r=(${expr}).getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`);
    const at = (name, t) => wait(() => js(`Math.abs(el(${N(name)}).currentTime-${t})<0.06`), name + ' at ' + t);
    const paused = (name) => js(`el(${N(name)}).paused`);

    // ---- 样式：没有底色，白色实心字加黑色描边（画在字形下面）与阴影；只有字幕文字接收指针，容器不接收。
    assert.ok(await js(`toPage(${N(CLIP)})`));
    await wait(() => js(`el(${N(CLIP)})?.readyState>=1&&el(${N(CLIP)}).duration>0`), 'clip metadata');
    await wait(() => js(`cueEl(${N(CLIP)})?.textContent==='Alpha one'`), 'first cue');
    assert.deepEqual(
      await js(`(()=>{const c=cueEl(${N(CLIP)}),s=getComputedStyle(c);return {bg:s.backgroundColor,color:s.color,stroke:parseFloat(s.webkitTextStrokeWidth)>1,strokeColor:s.webkitTextStrokeColor,
        order:s.paintOrder,shadow:s.textShadow!=='none',cue:s.pointerEvents,box:getComputedStyle(c.parentNode).pointerEvents};})()`),
      {
        bg: 'rgba(0, 0, 0, 0)',
        color: 'rgb(255, 255, 255)',
        stroke: true,
        strokeColor: 'rgb(0, 0, 0)',
        order: 'stroke', // 即 stroke fill markers：描边在下、填充在上
        shadow: true,
        cue: 'auto',
        box: 'none',
      },
      'White text with a black outline, no background',
    );
    await shot('sublist-style');

    // ---- 不是当前曲目：单击字幕照旧（等同点画面：播放它），不打开列表。
    const top = await js('reader.scrollTop');
    await click(...(await center(`cueEl(${N(CLIP)})`)));
    await wait(async () => !(await paused(CLIP)), 'a click on the cue of another media plays it');
    assert.equal(await js('state()'), null, 'No list for media other than the current track');
    await js(`el(${N(CLIP)}).pause();el(${N(CLIP)}).currentTime=0.2`);
    await at(CLIP, 0.2);
    await wait(() => js(`cueEl(${N(CLIP)})?.textContent==='Alpha one'`), 'first cue again');

    // ---- 当前曲目：单击字幕打开字幕列表（在主窗口，top layer），高亮并选中当前一条，焦点在搜索框；不改变播放 / 暂停、不翻屏。
    await click(...(await center(`cueEl(${N(CLIP)})`)));
    await wait(() => js('!!state()'), 'the list opens');
    assert.deepEqual(await js('state()'), { rows: 4, on: 'Alpha one', sel: 'Alpha one', focus: true });
    assert.deepEqual(await js(`rows().map(r=>[r.firstChild.textContent,r.lastChild.textContent])`), [
      ['0:00', 'Alpha one'],
      ['0:01', 'Bravo two'],
      ['0:03', 'Charlie three'],
      ['0:04', 'Delta four'],
    ]);
    assert.deepEqual(
      await js(
        `(()=>{const r=dlg().getBoundingClientRect();return [dlg().matches(':modal'),r.left>=0,r.top>=0,r.right<=innerWidth,r.bottom<=innerHeight];})()`,
      ),
      [true, true, true, true, true],
      'A modal dialog inside the window',
    );
    assert.deepEqual([await paused(CLIP), await js('reader.scrollTop')], [true, top], 'Nothing else happens');
    await shot('sublist-open');
    // 搜索：输入即过滤；Enter 跳到选中的一条（不播放）。
    await cdp('Input.insertText', { text: 'THREE' });
    await wait(() => js(`state()?.rows===1`), 'filtered');
    assert.deepEqual(await js('state()'), { rows: 1, on: null, sel: 'Charlie three', focus: true });
    await key('Enter', { code: 'Enter' });
    await at(CLIP, 3);
    assert.equal(await paused(CLIP), true, 'Jumping keeps it paused');
    await wait(() => js(`state()?.on==='Charlie three'`), 'highlight follows the jump');
    assert.ok(await js('dlg().open'), 'The list stays open');
    // 清空搜索：全部条目；↑ ↓ 移动选中项（不冒泡到窗口的快捷键），Enter 跳转。
    await js(`(()=>{const q=dlg().querySelector('input');q.value='';q.dispatchEvent(new Event('input'));})()`);
    await wait(() => js(`state()?.rows===4`), 'all again');
    assert.equal(await js(`state().sel`), 'Charlie three');
    const scroll0 = await js('reader.scrollTop');
    await key('ArrowDown', { code: 'ArrowDown' });
    assert.equal(await js(`state().sel`), 'Delta four');
    await key('ArrowUp', { code: 'ArrowUp' });
    await key('ArrowUp', { code: 'ArrowUp' });
    assert.equal(await js(`state().sel`), 'Bravo two');
    assert.equal(await js('reader.scrollTop'), scroll0, 'Arrow keys stay in the list');
    await key('Enter', { code: 'Enter' });
    await at(CLIP, 1.5);
    // 点一条跳转。
    await click(...(await center(`rows()[3]`)));
    await at(CLIP, 4.5);
    assert.deepEqual(await js('state()'), { rows: 4, on: 'Delta four', sel: 'Delta four', focus: true });
    // 随播放更新：高亮跟着时间；指针在列表上、刚操作过时选中项不跟，移开并过一会儿后跟过去。
    await js(`el(${N(CLIP)}).currentTime=3.2`);
    await wait(() => js(`state()?.on==='Charlie three'`), 'highlight follows playback');
    assert.equal(await js(`state().sel`), 'Delta four', 'The selection stays while the pointer is on the list');
    await move(...(await center(`dlg().querySelector('input')`)));
    await delay(2700);
    await js(`el(${N(CLIP)}).currentTime=1.6`);
    await wait(() => js(`state()?.sel==='Bravo two'&&state().on==='Bravo two'`), 'the selection follows when calm');
    // Esc 关闭。
    await esc();
    await wait(() => js('!dlg().open'), 'Esc closes');
    assert.equal(await paused(CLIP), true);
    // 点弹窗外关闭，不触发底下的点击（不播放、不翻屏）。
    await click(...(await center(`cueEl(${N(CLIP)})`)));
    await wait(() => js('!!state()'), 'opens again');
    const top2 = await js('reader.scrollTop');
    await click(6, 450);
    await wait(() => js('!dlg().open'), 'a click outside closes');
    await delay(200);
    assert.deepEqual(
      [await paused(CLIP), await js('reader.scrollTop')],
      [true, top2],
      'Nothing under the backdrop reacts',
    );

    // ---- 右键横向拖动（像滑动屏幕）：命中范围与左键的快进 / 快退相同（画面上任何地方，字幕文字上也一样）；
    // 向左拖松手时跳到下一条、向右拖跳到上一条的开始时间（一次一条），提示在主窗口的浮层里；不算单击（不打开列表、不播放），
    // 不弹书签面板；Esc 取消。左键在字幕文字上横向拖动是快进 / 快退。
    const mouse = (type, x, y, button = 'left') =>
      cdp('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button,
        buttons: type === 'mouseReleased' ? 0 : button === 'right' ? 2 : 1,
        clickCount: 1,
      });
    const panelOpen = () => js(`!!document.querySelector('.bm-panel:not([hidden])')`);
    // where：'cue' 按在字幕文字上，'picture' 按在画面上半部（离字幕远）。
    const drag = async (
      dx,
      { release = true, cancel = false, button = 'right', where = 'cue', name = CLIP, dy = 1, snap = null } = {},
    ) => {
      await wait(
        () => js((where === 'cue' ? `!!cueEl(${N(name)})&&` : '') + 'hudText()===null'),
        'a place to drag, no hint left',
      );
      const [x, y] =
        where === 'cue'
          ? await center(`cueEl(${N(name)})`)
          : where === 'card'
            ? await center(`node(${N(name)}).querySelector('.mv-card>.mv-subs')`)
            : await js(
                `(()=>{const r=node(${N(name)}).querySelector('video').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/4];})()`,
              );
      await mouse('mousePressed', x, y, button);
      const texts = [];
      for (let i = 1; i <= 8; i++) {
        await mouse('mouseMoved', x + (dx * i) / 8, y + (dy * i) / 8, button);
        await js('frame()');
        texts.push(await js('hudText()'));
      }
      if (snap) await shot(snap); // 拖动中的提示浮层（亮色）
      if (cancel) await esc();
      if (release) await mouse('mouseReleased', x + dx, y + dy, button);
      await js('frame()');
      return texts.filter(Boolean);
    };
    await at(CLIP, 1.6);
    let texts = await drag(-60, { snap: 'sublist-cue-hint' });
    assert.deepEqual(
      [...new Set(texts)],
      ['Next subtitle → 0:03'],
      'Right-dragged left: one step forward: ' + JSON.stringify(texts),
    );
    await at(CLIP, 3);
    await delay(250);
    assert.deepEqual(
      [await paused(CLIP), await js('state()'), await panelOpen()],
      [true, null, false],
      'A drag is not a click, no bookmark panel',
    );
    texts = await drag(60, { where: 'picture' });
    assert.deepEqual(
      [...new Set(texts)],
      ['Previous subtitle → 0:01'],
      'Right-dragged right on the picture: one step back',
    );
    await at(CLIP, 1.5);
    await delay(250);
    assert.equal(await panelOpen(), false, 'No bookmark panel after a right drag on the picture');
    await drag(200); // 拖得再远也只跳一条
    await at(CLIP, 0);
    texts = await drag(60);
    assert.deepEqual([...new Set(texts)], ['No previous subtitle']);
    await delay(250);
    assert.equal(await js(`el(${N(CLIP)}).currentTime`), 0, 'Nothing before the first');
    await wait(() => js(`document.querySelector('.mv-hud').hidden`), 'hint hides');
    await drag(-60, { cancel: true });
    await delay(250);
    assert.deepEqual(
      [await js(`el(${N(CLIP)}).currentTime`), await js('hudText()'), await panelOpen()],
      [0, null, false],
      'Esc cancels',
    );
    // 左键在字幕文字上横向拖动：快进 / 快退（不跳字幕、不打开列表）。
    texts = await drag(40, { button: 'left' });
    assert.deepEqual([...new Set(texts)], ['+0:02 → 0:02'], 'Left drag on the cue seeks: ' + JSON.stringify(texts));
    await at(CLIP, 2);
    await delay(250);
    assert.deepEqual([await paused(CLIP), await js('state()')], [true, null], 'Seeking is not a click');
    // 右键竖向拖动：不滚动正文；没有横向拖动，松手照常是右键（打开书签面板）。
    const top0 = await js('reader.scrollTop');
    texts = await drag(0, { dy: 80 });
    assert.deepEqual(texts, [], 'No hint for an upright drag');
    assert.equal(await js('reader.scrollTop'), top0, 'A right drag never scrolls');
    await wait(panelOpen, 'the right click still opens the bookmark panel');
    await esc();
    await wait(async () => !(await panelOpen()), 'panel closed');
    // 按下时就触发右键菜单事件的系统（macOS、Linux）：手势中的 contextmenu 先扣下，横向拖动过的不再打开面板，竖向的松手时补发、打开面板。
    const early = async (dx, dy) => {
      const [x, y] = await center(`cueEl(${N(CLIP)})`);
      await mouse('mousePressed', x, y, 'right');
      await js(
        `cueEl(${N(CLIP)}).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:${x},clientY:${y}}))`,
      );
      const held = await panelOpen();
      for (let i = 1; i <= 8; i++) {
        await mouse('mouseMoved', x + (dx * i) / 8, y + (dy * i) / 8, 'right');
        await js('frame()');
      }
      await mouse('mouseReleased', x + dx, y + dy, 'right');
      await delay(250);
      return [held, await panelOpen()];
    };
    assert.deepEqual(
      await early(-60, 1),
      [false, false],
      'Early context menu event: held, dropped after a sideways drag',
    );
    await at(CLIP, 3);
    await wait(() => js('hudText()===null'), 'hint hides');
    assert.deepEqual(await early(0, 80), [false, true], 'Early context menu event: replayed after an upright drag');
    await esc();
    await wait(async () => !(await panelOpen()), 'panel closed');
    // 右键没有拖动：照常打开书签面板。
    const [cx, cy] = await center(`cueEl(${N(CLIP)})`);
    await mouse('mousePressed', cx, cy, 'right');
    await mouse('mouseReleased', cx, cy, 'right');
    await wait(panelOpen, 'a plain right click opens the bookmark panel');
    await esc();
    await wait(async () => !(await panelOpen()), 'panel closed');
    await js(`el(${N(CLIP)}).currentTime=0`);
    await at(CLIP, 0);
    await shot('sublist-drag');

    // ---- 上千条：虚拟列表只画看得到的行，滚到底看得到最后一条；搜索也照常。
    assert.ok(await js(`toPage(${N(LONG)})`));
    await wait(() => js(`el(${N(LONG)})?.readyState>=1`), 'long metadata');
    await tap(`#reader .page[data-name="${LONG}"]`);
    await wait(async () => !(await paused(LONG)), 'long plays');
    await js(`el(${N(LONG)}).pause();el(${N(LONG)}).currentTime=0.3`);
    await wait(() => js(`cueEl(${N(LONG)})?.textContent==='Line 0'`), 'long cue');
    await click(...(await center(`cueEl(${N(LONG)})`)));
    await wait(() => js('!!state()'), 'long list');
    assert.deepEqual(
      await js(`[state().rows<60,parseFloat(dlg().querySelector('.sl-space').style.height),state().on]`),
      [true, 1500 * 44, 'Line 0'],
    );
    await js(`(()=>{const l=dlg().querySelector('.sl-list');l.scrollTop=l.scrollHeight;})()`);
    await wait(() => js(`rows().some(r=>r.lastChild.textContent==='Line 1499')`), 'the last row');
    assert.ok((await js('state().rows')) < 60, 'Still only the visible rows');
    await cdp('Input.insertText', { text: 'line 1499' });
    await wait(() => js(`state()?.rows===1&&state().sel==='Line 1499'`), 'search in a long list');
    await esc();
    await wait(() => js('!dlg().open'), 'closed');

    // ---- 音频卡片：字幕在字幕区里纵向居中；单击字幕同样打开列表。
    assert.ok(await js(`toPage(${N(SONG)})`));
    await wait(() => js(`el(${N(SONG)})?.readyState>=1`), 'song metadata');
    await tap(`#reader .page[data-name="${SONG}"] .mv-card .mv-play`);
    await wait(async () => !(await paused(SONG)), 'song plays');
    await tap(`#reader .page[data-name="${SONG}"] .mv-card .mv-play`);
    await wait(() => paused(SONG), 'song paused');
    await js(`el(${N(SONG)}).currentTime=0.5`);
    await wait(() => js(`cueEl(${N(SONG)})?.textContent==='Lyric one'`), 'lyric');
    const mid =
      await js(`(()=>{const s=node(${N(SONG)}).querySelector('.mv-card>.mv-subs').getBoundingClientRect(),c=cueEl(${N(SONG)}).getBoundingClientRect();
      return [Math.round(Math.abs((c.top+c.bottom)/2-(s.top+s.bottom)/2)),Math.round(s.height)];})()`);
    assert.ok(mid[0] <= 1 && mid[1] === 104, 'Centred in the 4-line area: ' + mid);
    await click(...(await center(`cueEl(${N(SONG)})`)));
    await wait(() => js(`state()?.on==='Lyric one'`), 'the list for the audio');
    await esc();
    await wait(() => js('!dlg().open'), 'closed');

    // ---- 音柱：没有字幕的音频选中并播放时铺满字幕区、跳动；暂停、减少动态效果时静止；滚出视窗、搬进画中画时停止。
    assert.ok(await js(`toPage(${N(BARE)})`));
    await wait(() => js(`el(${N(BARE)})?.readyState>=1`), 'bare metadata');
    await tap(`#reader .page[data-name="${BARE}"] .mv-card .mv-play`);
    await wait(async () => !(await paused(BARE)), 'bare plays');
    const wave = () => js(`barsOf(${N(BARE)}).dataset.wave`);
    await wait(async () => /^(live|random)$/.test(await wave()), 'the bars move');
    // Chrome 里能取到真实音频：很快从随机波形切到真实音频。
    await wait(async () => (await wave()) === 'live', 'real audio');
    const mode = await wave();
    const wide =
      await js(`(()=>{const b=node(${N(BARE)}).querySelector('.mv-bars'),s=b.parentNode.getBoundingClientRect(),r=b.getBoundingClientRect(),i=[...b.children].map(x=>x.getBoundingClientRect());
      return {n:i.length,fits:i.length===Math.floor((r.width+3)/9),full:Math.abs(r.width-(s.width-parseFloat(getComputedStyle(b.parentNode).paddingLeft)-parseFloat(getComputedStyle(b.parentNode).paddingRight)))<1,first:i[0].left-r.left<9,last:r.right-i.at(-1).right<9};})()`);
    assert.ok(
      wide.n > 40 && wide.fits && wide.full && wide.first && wide.last,
      'Across the subtitle area: ' + JSON.stringify(wide),
    );
    const a1 = await js(`hs(${N(BARE)})`);
    await wait(async () => (await js(`hs(${N(BARE)})`)) !== a1, 'heights change while playing');
    await shot('sublist-bars');
    await tap(`#reader .page[data-name="${BARE}"] .mv-card .mv-play`);
    await wait(() => paused(BARE), 'bare paused');
    await wait(async () => (await wave()) === 'still', 'still when paused');
    const p1 = await js(`hs(${N(BARE)})`);
    await delay(300);
    assert.equal(await js(`hs(${N(BARE)})`), p1, 'Paused: frozen');
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await tap(`#reader .page[data-name="${BARE}"] .mv-card .mv-play`);
    await wait(async () => !(await paused(BARE)), 'plays again');
    await delay(300);
    assert.equal(await wave(), 'still', 'Reduced motion: still while playing');
    const r1 = await js(`hs(${N(BARE)})`);
    await delay(300);
    assert.equal(await js(`hs(${N(BARE)})`), r1);
    await cdp('Emulation.setEmulatedMedia', { features: [] });
    await wait(async () => /^(live|random)$/.test(await wave()), 'moving again');
    // 滚出视窗：停止（后台照常播放）。
    await js(`reader.scrollTop=0`);
    await wait(async () => (await wave()) === 'still', 'stops when out of view');
    assert.equal(await paused(BARE), false, 'Still playing in the background');
    assert.ok(await js(`toPage(${N(BARE)})`));
    await wait(async () => /^(live|random)$/.test(await wave()), 'moves again in view');
    // 搬进外部容器（画中画）：停止。
    await js(
      `window.box=document.createElement('div');box.style.cssText='position:fixed;left:8px;top:8px;width:300px;height:200px';document.body.append(box);mvCtx.media.stage.take(box)`,
    );
    await wait(async () => (await wave()) === 'still', 'stops while in picture-in-picture');
    await js(`mvCtx.media.stage.drop();box.remove()`);
    await wait(async () => /^(live|random)$/.test(await wave()), 'moves again back in the page');
    // 取不到真实音频（captureStream 抛错）：退回随机波形，照常出声播放。
    await js(`HTMLMediaElement.prototype.captureStream=function(){throw Error('no capture');}`);
    await tap(`#reader .page[data-name="${BARE}"] .mv-card .mv-play`);
    await wait(() => paused(BARE), 'paused');
    await tap(`#reader .page[data-name="${BARE}"] .mv-card .mv-play`);
    const t0 = await js(`el(${N(BARE)}).currentTime`);
    await wait(async () => (await wave()) === 'random', 'random wave without capture');
    const b1 = await js(`hs(${N(BARE)})`);
    await wait(async () => (await js(`hs(${N(BARE)})`)) !== b1, 'the random wave moves');
    await wait(() => js(`el(${N(BARE)}).currentTime>${t0}+0.3&&!el(${N(BARE)}).paused`), 'playback unaffected');
    await js(`el(${N(BARE)}).pause()`);

    // ---- 当前曲目没有字幕：右键横向拖动只提示缺少字幕（按方向），不定位、不弹书签面板。
    const bareAt = await js(`el(${N(BARE)}).currentTime`);
    assert.deepEqual(
      [...new Set(await drag(-60, { where: 'card', name: BARE }))],
      ["No subtitles: can't go to the next subtitle"],
      'No subtitles, dragged left',
    );
    await wait(() => js('hudText()===null'), 'hint hides');
    assert.deepEqual(
      [...new Set(await drag(60, { where: 'card', name: BARE }))],
      ["No subtitles: can't go to the previous subtitle"],
      'No subtitles, dragged right',
    );
    await delay(250);
    assert.deepEqual(
      [await js(`el(${N(BARE)}).currentTime`), await panelOpen()],
      [bareAt, false],
      'Nothing jumps, no bookmark panel',
    );

    // ---- 画中画窗口：字幕在那个窗口里，列表也在那个窗口里打开（不在主窗口），大小随窗口。
    await tap(`#reader .page[data-name="${SONG}"] .mv-card [data-control="deck"]`);
    await wait(
      () => js(`!!mvCtx.deck.window()?.document.querySelector('.deck-screen .mv-cue:not([hidden])')`),
      'the song in the window',
    );
    const deckOpen =
      await js(`(async()=>{const w=mvCtx.deck.window(),d=w.document,c=d.querySelector('.deck-screen .mv-cue');
      c.dispatchEvent(new w.PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}));c.dispatchEvent(new w.MouseEvent('click',{bubbles:true,button:0}));
      await new Promise(r=>setTimeout(r,50));const g=dlg(d),r=g?.getBoundingClientRect();
      return {deck:!!g?.open,main:!!dlg()?.open,on:state(d)?.on,inside:!!r&&r.left>=0&&r.top>=0&&r.right<=w.innerWidth&&r.bottom<=w.innerHeight};})()`);
    assert.deepEqual(
      deckOpen,
      { deck: true, main: false, on: 'Lyric one', inside: true },
      'The list opens in the window of the subtitle',
    );
    await js(
      `(()=>{const d=mvCtx.deck.window().document,q=dlg(d).querySelector('input');q.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));})()`,
    );
    assert.equal(await js(`state(mvCtx.deck.window().document).sel`), 'Lyric two', 'Keys work in the window');
    await js(`mvCtx.deck.window().close()`);
    await wait(() => js('!mvCtx.deck.window()'), 'the window closes');
    assert.equal(await js('!!dlg()?.open'), false);

    return (
      'subtitle style (no background, outlined white text); a click on the cue of the current track opens the subtitle list ' +
      '(modal, highlight and selection on the current cue, search, arrows / Enter / click jump without playing, follows playback, Esc / outside click close, ' +
      '1500 cues virtualised, opens in the picture-in-picture window of the subtitle); other media: a click on the cue plays as before; ' +
      'right-button sideways drag anywhere on the picture jumps one cue like swiping a screen (left: next, right: previous) with the hint (none before the first, a missing-subtitles hint without subtitles, Esc cancels, not a click, no bookmark panel; an upright right drag does not scroll, a plain right click still opens the panel); a left drag on the cue seeks; audio card cue centred; ' +
      'bars across the subtitle area moving while playing (' +
      mode +
      ' in this browser), still when paused / reduced motion, stopped out of view and in picture-in-picture, random without capture and playback unaffected'
    );
  },
);
