// 顶部工具栏面板（#bar）与底部总控栏（#controlbar）的几何（2.2.17 合并后成立的约束，样式分别在 reader/toolbar.css、reader/controlbar.css）：
// - 当前文件是图片、视频、音频时总控栏高度恒为 BAR_H，固定与否都一样，窗口 360 / 700 / 1400 宽下都不换行、不溢出；
// - 工具栏面板与总控栏同高、同宽、同左缘；
// - 滚到书尾时（未固定的）总控栏与底部保险区上下对齐：上沿 = 保险区上沿 + BAR_GAP、下沿 = 保险区下沿 − BAR_GAP；滚到书首时工具栏与顶部保险区同理；
// - 授权提示条（#access）在工具栏显示时排到工具栏面板下方，收起时回到原位。
// 独立临时配置 + OPFS 测试数据；视频、音频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { openBrowser } from './harness.mjs';
import { BAR_H, BAR_GAP } from '../src/reader/limits.mjs';

const t = await openBrowser({
  name: 'bars',
  size: '1400,900',
  autoplay: true,
  media: true,
  lang: 'en-US',
  open: false,
});
const { cdp, js, wait, shot } = t;
try {
  const key = async (key, code, vk) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, text: key });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  };
  const size = async (width, height = 900) => {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await wait(() => js('innerWidth===' + width), 'window ' + width);
  };
  await size(1400);
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('mv2:autoplay','false');" });
  await cdp('Page.navigate', { url: t.origin });
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
  await js(`window.frame=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    window.node=name=>reader.querySelector('.page[data-name="'+CSS.escape(name)+'"]');
    window.toPage=async(name,f=0.5)=>{let from=0;for(let i=0;i<300;i++){const n=node(name);if(!n){reader.scrollTop=from;from+=300;await frame();continue;}
      const want=n.offsetTop+n.offsetHeight*f-reader.clientHeight/2;if(Math.abs(reader.scrollTop-Math.max(0,Math.min(want,reader.scrollHeight-reader.clientHeight)))<1&&i>2){await frame();if(Math.abs(n.offsetTop+n.offsetHeight*f-reader.clientHeight/2-want)<1)return true;}
      reader.scrollTop=want;await frame();}return false;};
    window.box=el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
    window.vis=e=>!!e&&e.isConnected&&getComputedStyle(e).visibility!=='hidden'&&!!e.offsetParent;`);
  // 一本混排的书：图片、视频、音频，各有几页，长到可以滚动。
  await js(`(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('Bars',{create:true});
    const svg=(w,h,c)=>new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+c+'"/></svg>'],{type:'image/svg+xml'});
    await mvMedia.write(dir,'01 first.svg',svg(600,900,'teal'));
    await mvMedia.write(dir,'02 clip.webm',await mvMedia.webm({seconds:4,width:320,height:180}));
    await mvMedia.write(dir,'03 song.wav',mvMedia.wav({seconds:9}));
    await mvMedia.write(dir,'04 second.svg',svg(600,900,'purple'));
    await mvMedia.write(dir,'05 third.svg',svg(600,900,'#345'));
    window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
  await wait(() => js("bookTitle.textContent==='Bars'&&mvCtx.current?.pages.length===5"), 'the book opened');
  await js('reader.focus()');

  // 栏显示、动画结束（工具栏与总控栏用 T 一起开关）。固定时总控栏常显，T 只开关工具栏。
  const shown = (on) =>
    wait(
      () =>
        js(`(()=>{const ok=(e)=>!e.hidden&&!e.classList.contains('leaving')&&!e.getAnimations().length;
          return ${on}?ok(bar)&&ok(controlbar):bar.hidden&&(controlbar.hidden||controlbar.classList.contains('docked'));})()`),
      'bars ' + (on ? 'shown' : 'hidden'),
    ).catch(async (e) => {
      throw Error(
        e.message +
          ' ' +
          (await js(
            'JSON.stringify([bar.hidden,bar.className,bar.getAnimations().length,controlbar.hidden,controlbar.className,controlbar.getAnimations().length])',
          )),
      );
    });
  // T：任一个没显示时两者都显示，否则都收起（固定的总控栏不收）；等淡出结束再判断，免得连按两次。
  const settled = () =>
    wait(() => js("!bar.classList.contains('leaving')&&!controlbar.classList.contains('leaving')"), 'fade finished');
  const up = (e) => '(!' + e + '.hidden&&!' + e + ".classList.contains('leaving'))";
  const showBars = async () => {
    await settled();
    if (!(await js(up('bar') + '&&' + up('controlbar')))) await key('t', 'KeyT', 84);
    await shown(true);
    await js('frame()');
  };
  const hideBars = async () => {
    for (let i = 0; i < 3; i++) {
      await settled();
      if (!(await js(up('bar') + '||(' + up('controlbar') + "&&!controlbar.classList.contains('docked'))"))) break;
      await key('t', 'KeyT', 84); // 只有一个显示着时 T 先把两者都显示，再按一次才收起
    }
    await shown(false);
  };

  // ---- 总控栏：当前文件是图片 / 视频 / 音频，固定与否，三种窗口宽度：高度恒为 BAR_H，一行，不溢出。
  const PAGES = [
    ['image', '01 first.svg', '01 first'],
    ['video', '02 clip.webm', '02 clip'],
    ['audio', '03 song.wav', '03 song'],
  ];
  const cbGeo = () =>
    js(`(()=>{const b=controlbar.getBoundingClientRect(),row=controlbar.querySelector('.cb-row'),fr=filebar.getBoundingClientRect(),
      items=[...controlbar.querySelectorAll('.cb-row .cb-btn,.cb-row .cb-sep')].filter(e=>!e.closest('.cb-pop')&&!e.hidden),
      fileItems=[...filebar.querySelectorAll('.fb-name,.fb-play,.mv-bar,.fb-time,.fb-head-tools>*')].filter(e=>vis(e)),
      inBar=e=>{const r=e.getBoundingClientRect();return r.left>=b.left-.5&&r.right<=b.right+.5&&r.top>=b.top-.5&&r.bottom<=b.bottom+.5;};
      return {h:b.height,fileH:Math.round(fr.height),rowH:Math.round(row.getBoundingClientRect().height),
        fits:controlbar.scrollWidth<=controlbar.clientWidth&&controlbar.scrollHeight<=controlbar.clientHeight+.5&&row.scrollWidth<=row.clientWidth&&filebar.scrollWidth<=filebar.clientWidth,
        inside:items.every(inBar)&&fileItems.every(inBar),
        oneLine:new Set(items.filter(e=>e.matches('.cb-btn')).map(e=>Math.round(e.getBoundingClientRect().top+e.getBoundingClientRect().height/2))).size===1,
        fileOneLine:new Set(fileItems.map(e=>Math.round(e.getBoundingClientRect().top+e.getBoundingClientRect().height/2))).size<=2,
        inWindow:b.left>=0&&b.right<=innerWidth&&b.top>=0&&b.bottom<=innerHeight,
        head:vis(filebar.querySelector('.fb-head')),line:vis(filebar.querySelector('.fb-line')),name:filebar.querySelector('.fb-name').textContent,
        pin:controlbar.querySelector('[data-id="pin"]').getAttribute('aria-pressed'),docked:controlbar.classList.contains('docked')};})()`);
  for (const w of [1400, 700, 360]) {
    await size(w);
    for (const pinned of [false, true]) {
      await js('mvCtx.controlBar.pin(' + pinned + ')');
      await wait(() => js('mvCtx.controlBar.pinned()===' + pinned), 'pin ' + pinned);
      for (const [kind, page, name] of PAGES) {
        await js('toPage(' + JSON.stringify(page) + ')');
        await showBars(); // 文件行只在总控栏显示时更新
        await wait(
          () => js('filebar.querySelector(".fb-name").textContent===' + JSON.stringify(name)),
          'file row of ' + page,
        );
        await js('frame().then(frame)');
        const g = await cbGeo();
        const tag = kind + ', ' + (pinned ? 'pinned' : 'floating') + ', ' + w + 'px: ';
        assert.equal(g.h, BAR_H, tag + 'the control bar is BAR_H high: ' + JSON.stringify(g));
        assert.deepEqual([g.fileH, g.rowH], [44, 44], tag + 'two rows of 44px');
        assert.ok(
          g.fits && g.inside && g.oneLine && g.inWindow,
          tag + 'no wrapping, nothing overflows: ' + JSON.stringify(g),
        );
        assert.equal(g.docked, pinned, tag + 'docked state');
        assert.equal(g.pin, String(pinned), tag + 'the pin button');
        assert.equal(
          kind === 'image' ? g.head : g.line,
          true,
          tag + 'the file row shows the ' + kind + ' controls: ' + JSON.stringify(g),
        );
        if (kind !== 'image') assert.equal(g.fileOneLine, true, tag + 'file row on one line');
        if (w === 360 || (w === 700 && pinned))
          await shot('bars-' + kind + '-' + (pinned ? 'pinned' : 'floating') + '-' + w);
      }
    }
    await js('mvCtx.controlBar.pin(false)');
    await wait(() => js('controlbar.hidden||!controlbar.classList.contains("docked")'), 'unpinned');
  }

  // ---- 工具栏面板与总控栏同高、同宽、同左缘（各宽度，面板与栏都显示着）。
  for (const w of [1400, 700, 360]) {
    await size(w);
    await js('mvCtx.controlBar.pin(false)');
    await hideBars();
    await showBars();
    await js('frame().then(frame)');
    const g = await js('({bar:box(bar),cb:box(controlbar)})');
    const tag = w + 'px: ';
    assert.equal(g.bar.height, BAR_H, tag + 'the toolbar panel is BAR_H high: ' + JSON.stringify(g));
    assert.ok(
      Math.abs(g.bar.height - g.cb.height) <= 0.5 &&
        Math.abs(g.bar.width - g.cb.width) <= 0.5 &&
        Math.abs(g.bar.left - g.cb.left) <= 0.5,
      tag + 'the toolbar panel and the control bar have the same height, width and left edge: ' + JSON.stringify(g),
    );
  }

  // ---- 书尾：总控栏与底部保险区上下对齐；书首：工具栏面板与顶部保险区上下对齐（没有标题栏覆盖区时）。
  await size(1400);
  const nav = (to) => js("import('./src/reader/nav.mjs').then((m) => m." + to + '())');
  const settle = (cond) => wait(() => js('!mvCtx.motion.sliding&&' + cond), 'scrolled');
  await hideBars();
  await nav('toEnd');
  await settle('Math.abs(mvCtx.view.top-mvCtx.view.max)<1');
  await showBars();
  await js('frame().then(frame)');
  let a = await js(
    `(()=>{const z=reader.querySelector('.edge-zone.end');return {zone:z.hidden?null:box(z),cb:box(controlbar)};})()`,
  );
  assert.ok(a.zone, 'The bottom zone shows at the end of the book');
  assert.ok(
    Math.abs(a.cb.top - (a.zone.top + BAR_GAP)) <= 1 && Math.abs(a.cb.bottom - (a.zone.bottom - BAR_GAP)) <= 1,
    'At the end the floating control bar is vertically centred in the bottom zone, BAR_GAP from both edges: ' +
      JSON.stringify(a),
  );
  await shot('bars-end');
  await hideBars();
  await nav('toStart');
  await settle('mvCtx.view.top===0');
  await showBars();
  await js('frame().then(frame)');
  a = await js(
    `(()=>{const z=reader.querySelector('.edge-zone.top');return {zone:z.hidden?null:box(z),bar:box(bar),overlay:!!navigator.windowControlsOverlay?.visible};})()`,
  );
  assert.ok(
    a.zone && !a.overlay,
    'The top zone shows at the start of the book, no title bar overlay in the test window',
  );
  assert.ok(
    Math.abs(a.bar.top - (a.zone.top + BAR_GAP)) <= 1 && Math.abs(a.bar.bottom - (a.zone.bottom - BAR_GAP)) <= 1,
    'At the start the toolbar panel is vertically centred in the top zone, BAR_GAP from both edges: ' +
      JSON.stringify(a),
  );
  await shot('bars-start');

  // ---- 授权提示条：工具栏显示时在工具栏面板下方，收起时回到原位（离顶 72px）。
  await js('access.hidden=false');
  await wait(() => js('access.getAnimations().length===0'), 'the access bar has dropped in');
  const acc = () => js('({access:box(access),bar:box(bar),open:!bar.hidden})');
  let c = await acc();
  assert.ok(
    c.open && c.access.top >= c.bar.bottom - 0.5,
    'With the toolbar open the access bar sits below the panel: ' + JSON.stringify(c),
  );
  await shot('bars-access-open');
  await hideBars();
  await wait(async () => Math.round((await acc()).access.top) === 72, 'the access bar goes back to its place');
  c = await acc();
  assert.equal(Math.round(c.access.top), 72, 'With the toolbar closed it is back at its usual place');
  await js('access.hidden=true');

  t.pass(
    'the control bar is BAR_H high on image / video / audio files, floating or pinned, at 360 / 700 / 1400 (two rows, no wrapping, nothing overflows), the toolbar panel has the same height, width and left edge, at the end of the book the control bar and at the start the toolbar are centred in the zone with BAR_GAP on both sides, the access bar moves below the open toolbar and back',
  );
} finally {
  await t.close();
}
