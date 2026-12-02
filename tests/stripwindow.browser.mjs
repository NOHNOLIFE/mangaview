// 超长的书：正文窗口化（reader/limits.ts 的 limits.strip，DOM 坐标 = 书坐标 − base）。服务器把上限改写成 20000 px，用几十页的书覆盖：
// End / Home、连续滚过多个窗口（每页依次出现、换窗时画面不跳）、书签与缩略图跳转、缩略图栏跟随、按住 S 与自动滚动越过窗口边界、拖动惯性、
// 缩放窗口、单文件模式翻页与吸附、重新载入后回到原位。独立临时配置 + OPFS 里现场生成的测试图，不碰任何真实数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

const LIMIT = 20000,
  N = 80;
const serve = (path, data) =>
  path === 'src/reader/limits.ts' ? String(data).replace(/strip: (?:6e6|6000000)/, 'strip: ' + LIMIT) : null;

await browserTest(
  { name: 'stripwindow', media: true, lang: 'en-US', serve },
  async ({ js, wait, delay, cdp, key, shot }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false&&!!window.mvCtx'), 'the empty state');
    assert.equal(
      await js(`import('./src/reader/limits.ts').then(m=>m.limits.strip)`),
      LIMIT,
      'The served limit is the small one',
    );
    // 一本 N 页、高度各不相同的书（宽 600，高 600–1999）。
    await js(`(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Long',{create:true});
    for(let i=0;i<${N};i++){const h=600+(i*373)%1400;
      await mvMedia.write(dir,String(i).padStart(3,'0')+'.svg',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="600" height="'+h+'"><rect width="100%" height="100%" fill="hsl('+i*37+',50%,40%)"/><text x="20" y="80" font-size="60" fill="white">'+(i+1)+'</text></svg>'],{type:'image/svg+xml'}));}
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();
    await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`bookTitle.textContent==='Long'&&mvCtx.current?.pages.length===${N}`), 'the book');
    // 页的尺寸事先写进记录（与图片解码出的一致），之后读到图片不再重排，位置只由滚动决定。
    await js(
      `(async()=>{const b=mvCtx.current;b.pages.forEach((p,i)=>{p.w=600;p.h=600+(i*373)%1400;});await mvCtx.persist(b);mvCtx.view.layout();})()`,
    );
    await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    // 每个槽位在视窗里的位置与书坐标一致：上沿 = starts[i] − top（±1 px）。
    window.coherent=()=>{const v=mvCtx.view,s=v.panes[0].starts,r=reader.getBoundingClientRect(),top=v.top;
      for(const [i,n] of v.panes[0].slots){const d=n.getBoundingClientRect().top-r.top-(s[i]-top);if(Math.abs(d)>1)return 'page '+(i+1)+' off by '+d;}return true;};
    window.probe=()=>{const v=mvCtx.view,r=reader.getBoundingClientRect(),cy=r.top+reader.clientHeight/2;
      for(const n of reader.querySelectorAll('.strip>.page')){const b=n.getBoundingClientRect();
        if(b.top<=cy&&b.bottom>cy)return {n:+n.dataset.n,f:(cy-b.top)/b.height,h:b.height,y:b.top-r.top,top:v.top,base:v.base,span:v.span,max:v.max};}return null;};
    window.shown=()=>{const r=reader.getBoundingClientRect();return [...reader.querySelectorAll('.strip>.page')].filter(n=>{const b=n.getBoundingClientRect();return b.bottom>r.top&&b.top<r.top+reader.clientHeight;}).map(n=>+n.dataset.n);};
    // 记录之后每一帧的 {top, base, n（视窗中心的页）, ok（coherent）}，stop() 结束并返回。
    window.rec=()=>{const out=[];let on=true;const tick=()=>{if(!on)return;out.push({top:mvCtx.view.top,base:mvCtx.view.base,n:probe()?.n,ok:coherent()});requestAnimationFrame(tick);};
      requestAnimationFrame(tick);return {stop(){on=false;return out;}};};`);
    await js('reader.focus()');
    const geo = await js(
      `({T:mvCtx.view.total(),strip:parseFloat(reader.firstElementChild.style.height),height:mvCtx.view.height,real:reader.scrollHeight})`,
    );
    assert.ok(geo.T > 4 * LIMIT, 'The book is several windows long: ' + JSON.stringify(geo));
    assert.ok(
      geo.strip <= LIMIT && geo.real <= LIMIT + 4000,
      'The strip in the DOM stays under the limit: ' + JSON.stringify(geo),
    );
    assert.ok(
      Math.abs(geo.height - geo.T) <= 1,
      'view.height is the whole book (with the zones before and after): ' + JSON.stringify(geo),
    );

    // 一组帧记录：位置单调、相邻帧的位移不超过 step、每帧槽位与书坐标一致；返回换窗次数。
    const smooth = (frames, step, what) => {
      let shifts = 0;
      for (let k = 1; k < frames.length; k++) {
        const a = frames[k - 1],
          b = frames[k];
        assert.equal(b.ok, true, what + ': slots match book coordinates at frame ' + k + ' (' + b.ok + ')');
        assert.ok(
          b.top >= a.top - 0.5 && b.top - a.top <= step,
          what + ': no jump at frame ' + k + ' ' + JSON.stringify([a, b]),
        );
        if (b.base !== a.base) shifts++;
      }
      return shifts;
    };

    // ---- 连续滚过整本：每帧 DOM 上滚 300px（与用户滚动一样直接写 scrollTop），书坐标每帧前进 300，每页依次出现，换窗时画面不跳，到达书尾。
    const run = await js(`(async()=>{const out=[],seen=new Set();
    for(let k=0;k<2000;k++){const v=mvCtx.view;out.push({top:v.top,base:v.base,ok:coherent()});for(const n of shown())seen.add(n);
      if(v.top>=v.max-0.5)break;reader.scrollTop+=300;await new Promise(r=>requestAnimationFrame(r));}
    return {out,seen:[...seen].sort((a,b)=>a-b),last:probe(),shown:shown()};})()`);
    let shifts = 0;
    for (let k = 1; k < run.out.length; k++) {
      const a = run.out[k - 1],
        b = run.out[k];
      assert.equal(b.ok, true, 'Scrolling: slots match book coordinates at frame ' + k + ' (' + b.ok + ')');
      const d = b.top - a.top;
      assert.ok(
        Math.abs(d - 300) <= 1 || (d >= 0 && d < 300 && Math.abs(b.top - run.last.max) <= 1),
        'Scrolling moves 300px per frame: ' + JSON.stringify([a, b]),
      );
      if (b.base !== a.base) shifts++;
    }
    assert.ok(shifts >= 3, 'Scrolling through the book crosses several windows: ' + shifts);
    assert.deepEqual(
      run.seen,
      Array.from({ length: N }, (_, i) => i + 1),
      'Every page shows in turn',
    );
    assert.ok(run.shown.includes(N), 'The last page is reached: ' + JSON.stringify(run.last));

    // ---- Home / End：直接落到包含目标的窗口。
    // 书首 / 书尾是滑过去的（远处先定位到目标前半屏再滑入，ctx.motion）：等到位
    await key('Home', { code: 'Home' });
    await wait(async () => (await js('frame().then(probe)')).top === 0, 'Home arrives');
    let p = await js('frame().then(probe)');
    assert.deepEqual([p.n, p.top, p.base], [1, 0, 0], 'Home: the first page at the top');
    await key('End', { code: 'End' });
    await wait(async () => {
      const q = await js('frame().then(probe)');
      return Math.abs(q.top - q.max) <= 1;
    }, 'End arrives');
    p = await js('frame().then(probe)');
    assert.ok(Math.abs(p.top - p.max) <= 1 && p.base > 0, 'End: at the end of the book ' + JSON.stringify(p));
    assert.ok((await js('shown()')).includes(N), 'End shows the last page');
    assert.equal(await js('coherent()'), true);
    await shot('stripwindow-end');
    await key('Home', { code: 'Home' });
    await wait(async () => (await js('frame().then(probe)')).top === 0, 'Home arrives');

    // ---- 书签跳转（F）：跳到书中、书尾附近的书签，落在书签处（视窗中心 = 书签的页与页内位置）。
    await js(
      `(async()=>{const b=mvCtx.current;b.bookmarks=[{id:'m1',page:b.pages[20].name,f:0.6,created:1},{id:'m2',page:b.pages[70].name,f:0.3,created:2}];await mvCtx.persist(b);mvCtx.emit('marks',b);})()`,
    );
    for (const [n, f] of [
      [21, 0.6],
      [71, 0.3],
    ]) {
      await key('f');
      await wait(async () => {
        const q = await js('frame().then(probe)');
        return q?.n === n && Math.abs(q.f - f) * q.h <= 1;
      }, 'bookmark on page ' + n);
      p = await js('probe()');
      assert.ok(Math.abs(p.f - f) * p.h <= 1, 'F lands on the bookmark ' + JSON.stringify([n, f, p]));
      assert.equal(await js('coherent()'), true);
    }
    assert.ok(p.base > 0, 'The second bookmark is in a later window');

    // ---- 缩略图栏：固定打开，跟随阅读位置（中央是视窗中心所在的页）；点击远处的缩略图跳过去。
    await js('mvCtx.actions.preview()');
    await wait(() => js('preview.clientWidth>0&&mvCtx.view.panes[1].slots.size>0'), 'the thumbnail bar');
    await js('mvCtx.view.jump({i:65,f:0.5});mvCtx.view.follow()');
    await js('frame()');
    const navAt = () =>
      js(
        `import('./src/core/model.ts').then(m=>m.at(mvCtx.view.panes[1].starts,preview.scrollTop+preview.clientHeight/2).i+1)`,
      );
    assert.equal(await navAt(), 66, 'The thumbnail bar follows the reading position');
    // 把第 10 页的缩略图滚到缩略图栏中央，点它。
    await js(
      `(()=>{const s=mvCtx.view.panes[1].starts;mvCtx.view.browsing=true;preview.scrollTop=(s[9]+s[10])/2-preview.clientHeight/2;})()`,
    );
    await js('frame()');
    const [cx, cy] = await js(
      '(()=>{const r=preview.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()',
    );
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy });
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', {
        type,
        x: cx,
        y: cy,
        button: 'left',
        buttons: type === 'mousePressed' ? 1 : 0,
        clickCount: 1,
      });
    await wait(async () => (await js('frame().then(probe)'))?.n === 10, 'the clicked thumbnail');
    assert.equal(await js('coherent()'), true);
    await js('mvCtx.actions.preview()');
    await wait(() => js('preview.clientWidth===0||panel.hidden'), 'the thumbnail bar closes');
    await js('frame()');

    // 把视窗放到某个中间窗口的下缘附近：离换窗的边缘带（窗口的 1/8）还有 room px。
    const nearEdge = (room) =>
      js(
        `(async()=>{const v=mvCtx.view;v.top=v.height*0.45;await frame();v.top=v.base+v.span-reader.clientHeight-${LIMIT / 8 + room};await frame();return {base:v.base,top:v.top};})()`,
      );

    // ---- 按住 S：匀速滚动越过窗口边界，位置连续。
    let at0 = await nearEdge(300);
    await js('window.R=rec()');
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 's',
      code: 'KeyS',
      windowsVirtualKeyCode: 83,
      text: 's',
    });
    await delay(1600);
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 's', code: 'KeyS', windowsVirtualKeyCode: 83 });
    let frames = await js('R.stop()');
    assert.ok(smooth(frames, 120, 'Hold S') >= 1, 'Holding S crosses a window edge');
    assert.ok(
      frames.at(-1).top - at0.top > 500,
      'Holding S keeps scrolling past the edge ' + JSON.stringify([at0, frames.at(-1)]),
    );

    // ---- 自动滚动（图片模式，最快速率）越过窗口边界。
    at0 = await nearEdge(200);
    await js(
      `mvCtx.transport.setMode('comic');mvCtx.transport.setScrollRate(4);window.R=rec();mvCtx.transport.start()`,
    );
    await delay(2200);
    frames = await js('mvCtx.transport.stop();R.stop()');
    assert.ok(smooth(frames, 80, 'Auto scroll') >= 1, 'Auto scroll crosses a window edge');
    assert.ok(
      frames.at(-1).top - at0.top > 400,
      'Auto scroll keeps going past the edge ' + JSON.stringify([at0, frames.at(-1)]),
    );
    await js('mvCtx.transport.setScrollRate(1)');

    // ---- 拖动后的惯性越过窗口边界：位置连续，换窗后照常滑行（不当成到了边缘）。
    at0 = await nearEdge(150);
    await js('window.R=rec()');
    const [mx, my] = await js(
      '(()=>{const r=reader.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height*0.8];})()',
    );
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my });
    await cdp('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: mx,
      y: my,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    for (let i = 1; i <= 6; i++) {
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my - i * 60, button: 'left', buttons: 1 });
      await delay(16);
    }
    await cdp('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: mx,
      y: my - 360,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
    await delay(1500);
    frames = await js('R.stop()');
    const hops = frames.findIndex((f, k) => k && f.base !== frames[k - 1].base);
    assert.ok(smooth(frames, 400, 'Fling') >= 1 && hops > 0, 'The fling crosses a window edge');
    assert.ok(
      frames.at(-1).top - frames[hops].top > 50,
      'The fling goes on after the window shift ' + JSON.stringify([at0, frames[hops], frames.at(-1)]),
    );

    // ---- 缩放窗口：视窗中心处的内容不动（深处的窗口）。
    await js('mvCtx.view.jump({i:57,f:0.35})');
    await delay(300);
    const p0 = await js('frame().then(probe)');
    assert.ok(p0.base > 0);
    for (const [w, h] of [
      [560, 700],
      [800, 900],
    ]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await delay(700);
      const q = await js('frame().then(probe)');
      assert.equal(q.n, p0.n, 'Resizing keeps the page ' + JSON.stringify([w, h, p0, q]));
      assert.ok(Math.abs(q.f - p0.f) * q.h <= 1.5, 'Resizing keeps the spot ' + JSON.stringify([w, h, p0, q]));
      assert.equal(await js('coherent()'), true);
    }

    // ---- 单文件模式：每页一屏，总高同样超限；End / Home、逐页翻过全书（跨过多个窗口）、自由滚动后吸附到整页。
    await js(`mvCtx.transport.setSingle(true)`);
    await wait(() => js(`reader.classList.contains('single-file')`), 'single-file mode');
    const aligned = (n) =>
      js(`frame().then(()=>{const p=probe();return p&&p.n===${n}&&Math.abs(p.y)<1&&coherent()===true;})`);
    assert.ok((await js('mvCtx.view.panes[0].starts.at(-1)')) > 2 * LIMIT, 'The single-file strip is windowed too');
    await key('End', { code: 'End' });
    await wait(() => aligned(N), 'single-file End');
    await key('Home', { code: 'Home' });
    await wait(() => aligned(1), 'single-file Home');
    const flips =
      await js(`(async()=>{const bad=[],bases=new Set();for(let k=1;k<${N};k++){mvCtx.single.next();await frame();const p=probe();bases.add(mvCtx.view.base);
    if(!p||p.n!==k+1||Math.abs(p.y)>=1||mvCtx.single.index()!==k||coherent()!==true)bad.push([k,p]);}return {bad,bases:bases.size};})()`);
    assert.deepEqual(flips.bad, [], 'Single-file paging turns one page at a time through every window');
    assert.ok(flips.bases >= 3, 'Single-file paging crosses windows: ' + flips.bases);
    await js('mvCtx.single.go(50)');
    await wait(() => aligned(51), 'single-file page 51');
    await js('reader.scrollTop+=Math.round(reader.clientHeight*0.3)');
    await wait(() => aligned(51), 'snapping back to the page');
    await js(`mvCtx.transport.setSingle(false)`);
    await wait(() => js(`!reader.classList.contains('single-file')`), 'leaving single-file mode');

    // ---- 重新载入：回到原来的阅读位置（深处的窗口）。
    await js('mvCtx.view.jump({i:72,f:0.4})');
    await delay(800);
    const before = await js('frame().then(probe)');
    assert.ok(before.n === 73 && before.base > 0, JSON.stringify(before));
    await js('mvCtx.flush()');
    await delay(300);
    await cdp('Page.reload');
    await wait(
      () => js(`!!window.mvCtx&&bookTitle.textContent==='Long'&&mvCtx.view.panes[0].slots.size>0`),
      'the reload',
    );
    await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.probe=()=>{const v=mvCtx.view,r=reader.getBoundingClientRect(),cy=r.top+reader.clientHeight/2;
      for(const n of reader.querySelectorAll('.strip>.page')){const b=n.getBoundingClientRect();
        if(b.top<=cy&&b.bottom>cy)return {n:+n.dataset.n,f:(cy-b.top)/b.height,h:b.height,top:v.top,base:v.base};}return null;};`);
    await wait(async () => {
      const q = await js('frame().then(probe)');
      return q && q.n === before.n && Math.abs(q.f - before.f) * q.h <= 1.5;
    }, 'the same spot after reloading');
    assert.ok((await js('probe()')).base > 0, 'Reloading lands in the window with the saved position');
    return 'windowed strip: End/Home, scrolling through every window, bookmarks, thumbnails, hold S, auto scroll, fling, resize, single-file paging and reload all use book coordinates';
  },
);
