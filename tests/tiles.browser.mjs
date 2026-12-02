// 图片化列表共用件（core/tilespec.mjs、ui/tilekit.mjs、ui/tilekit.css）的测试：在应用页里合成一个带全部槽位 / 状态的临时页面（图片全部现场生成），
// 验证 token 与规格一致、槽位象限、状态样式与组合、几何不变、节点预算、三档、动画与减少动态效果、悬停委托与滚动抑制、性能红线。
// 各列表自己的一致性测试（tests/tiles.<列表>.browser.mjs）调 tests/tilecheck.mjs，不再在这里重复。
// 观感自查：MV_SHOTS=<目录> 时在高频条纹、白底、黑底、纯色等图上截各状态的图（tiles-*.png）。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { browserTest } from './harness.mjs';
import * as tc from './tilecheck.mjs';
import { GEOM, RING, COLORS, BUDGET, ACTIONS_MAX, parseColor } from '../src/core/tilespec.mjs';

// 页面里的夹具：几种「花哨」的图（高频条纹、白底、黑底、纯色、噪点、棋盘、渐变），三个档位的列表根，各种格子的构造。
const FIXTURE = String.raw`(async()=>{
const tk=await import('/src/ui/tilekit.mjs'),ts=await import('/src/core/tilespec.mjs');
window.tk=tk;window.ts=ts;
const draw=(w,h,f)=>{const c=document.createElement('canvas');c.width=w;c.height=h;f(c.getContext('2d'),w,h);return c.toDataURL()};
const PICS={
  stripes:draw(120,168,(g,w,h)=>{for(let x=0;x<w;x+=2){g.fillStyle=(x/2)%2?'#fff':'#000';g.fillRect(x,0,1+1,h)}}),
  hstripes:draw(120,168,(g,w,h)=>{for(let y=0;y<h;y+=3){g.fillStyle=(y/3)%2?'#fff':'#111';g.fillRect(0,y,w,3)}}),
  white:draw(60,84,(g,w,h)=>{g.fillStyle='#fff';g.fillRect(0,0,w,h)}),
  black:draw(60,84,(g,w,h)=>{g.fillStyle='#000';g.fillRect(0,0,w,h)}),
  orange:draw(60,84,(g,w,h)=>{g.fillStyle='#ff7a59';g.fillRect(0,0,w,h)}),
  blue:draw(60,84,(g,w,h)=>{g.fillStyle='#2f7dff';g.fillRect(0,0,w,h)}),
  noise:draw(120,168,(g,w,h)=>{const d=g.createImageData(w,h);for(let i=0;i<d.data.length;i+=4){const v=Math.random()*255;d.data[i]=v;d.data[i+1]=Math.random()*255;d.data[i+2]=v;d.data[i+3]=255}g.putImageData(d,0,0)}),
  checker:draw(120,168,(g,w,h)=>{for(let y=0;y<h;y+=6)for(let x=0;x<w;x+=6){g.fillStyle=((x+y)/6)%2?'#fff':'#e33';g.fillRect(x,y,6,6)}}),
  photo:draw(120,168,(g,w,h)=>{const l=g.createLinearGradient(0,0,w,h);l.addColorStop(0,'#fde68a');l.addColorStop(.5,'#f97316');l.addColorStop(1,'#1e3a8a');g.fillStyle=l;g.fillRect(0,0,w,h);g.fillStyle='#0008';g.beginPath();g.arc(w*.4,h*.4,30,0,7);g.fill()}),
};
const SIZE={s:[84,118],m:[130,182],l:[180,252]};
const root=(id,tier)=>{const r=document.createElement('div');r.id=id;r.className='fx-list';r.style.cssText='display:flex;flex-wrap:wrap;gap:10px;padding:10px;align-items:flex-start';document.getElementById('fx').append(r);tk.setTier(r,SIZE[tier][0]);return r};
// 一个格子：kind book / page / mark / fold，av，pic，tier；其余是各槽位的内容。
function make(r,o){
  const tier=r.dataset.tier,el=document.createElement('div');
  el.style.cssText='width:'+SIZE[tier][0]+'px;height:'+SIZE[tier][1]+'px;flex:none';
  tk.tileRoot(el,{kind:o.kind||'page',av:o.av,profile:o.profile||'full'});
  const bk=tk.slot(el,'bk');
  if(o.pic){const i=new Image();i.src=PICS[o.pic];i.alt='';bk.append(i)}
  if(o.count)tk.slot(el,'bl').append(tk.chip('bookmark',o.count,{tone:'accent',fill:true,keep:'text'}));
  if(o.index)tk.slot(el,'bl').prepend(tk.chip(null,o.index,{min:'l'}));
  if(o.virt)tk.slot(el,'br').append(tk.chip('book-virtual',null,{tone:'virt'}));
  if(o.type)tk.slot(el,'br').append(tk.chip(o.type==='audio'?'music':'film',o.time||null));
  if(o.progress!=null)el.append(tk.progressBar(o.progress));
  if(o.front){tk.slot(el,'el')}
  if(o.name)tk.nameBar(el,ts.nameOf(o.name,tier));
  if(o.actions){const tr=tk.slot(el,'tr');for(const [i,t] of [['to-top','Top'],['tag','Tag'],['star','Rate'],['more','More'],['archive','Archive']].slice(0,ts.ACTIONS_MAX[tier]))tr.append(tk.tileButton(i,t))}
  if(o.id)el.dataset.id=o.id;
  r.append(el);return el};
window.fx={PICS,SIZE,root,make};
return Object.keys(PICS);
})()`;

await browserTest({ name: 'tiles', size: '1500,1300' }, async (t) => {
  const { js, wait, settled, shot } = t;
  await tc.install(t);
  await js(
    `(()=>{const d=document.createElement('div');d.id='fx';d.style.cssText='position:fixed;inset:0;z-index:99999;overflow:auto;background:#1a1b1f;color:#ededf0';document.body.append(d)})()`,
  );
  await js(FIXTURE);

  // ---- 1. token 与规格一致（样式里的数值就是 tilespec 的数值）----
  const px = (v) => parseFloat(v);
  for (const tier of ['s', 'm', 'l']) {
    await js(`fx.root('r-${tier}','${tier}')`);
    const v =
      await js(`(()=>{const s=getComputedStyle(document.getElementById('r-${tier}')),g=n=>s.getPropertyValue(n).trim();
      return {tier:document.getElementById('r-${tier}').dataset.tier,m:g('--t-m'),chip:g('--t-chip-h'),font:g('--t-font'),icon:g('--t-icon'),tick:g('--t-tick'),btn:g('--t-btn'),bar:g('--t-bar-h'),barFont:g('--t-bar-font'),bar2:g('--t-bar2-h'),curW:g('--t-cur-w'),hotW:g('--t-hot-w'),deep:g('--t-hot-deep-w'),curDeep:g('--t-cur-deep-w'),glow:g('--t-cur-glow-blur'),flash:g('--t-flash'),chipBg:g('--t-chip-bg'),barBg:g('--t-bar-bg'),curDeepC:g('--t-cur-deep'),hotDeepC:g('--t-hot-deep'),pick:g('--pick')}})()`);
    const G = GEOM[tier];
    assert.equal(v.tier, tier);
    assert.deepEqual(
      [v.m, v.chip, v.font, v.icon, v.tick, v.btn, v.bar, v.barFont, v.bar2].map(px),
      [G.m, G.chip, G.font, G.icon, G.tick, G.btn, G.bar, G.barFont, G.bar2 || 0],
      'CSS tokens equal tilespec GEOM at ' + tier,
    );
    assert.equal(px(v.curW), RING.cur.w[tier]);
    assert.equal(px(v.hotW), RING.hot.w);
    assert.equal(px(v.deep), RING.hot.deep);
    assert.equal(px(v.curDeep), RING.cur.deep);
    assert.equal(px(v.glow), RING.cur.glow);
    assert.equal(px(v.flash), RING.flashMs);
    for (const [k, c] of [
      ['chipBg', COLORS.chipBg],
      ['barBg', COLORS.barBg],
      ['curDeepC', COLORS.deepCur],
      ['hotDeepC', COLORS.deepHot],
    ]) {
      const a = parseColor(v[k]),
        b = parseColor(c);
      assert.ok(
        ['r', 'g', 'b'].every((x) => Math.abs(a[x] - b[x]) < 1) && Math.abs(a.a - b.a) < 0.01,
        k + ' ' + v[k] + ' vs ' + c,
      );
    }
    assert.deepEqual(ACTIONS_MAX[tier], G.btnMax);
  }

  // ---- 2. 性能红线（样式与源码层面）----
  const css = await readFile(new URL('../src/ui/tilekit.css', import.meta.url), 'utf8').then((s) =>
    s.replace(/\/\*[\s\S]*?\*\//g, ''),
  );
  assert.ok(!/backdrop-filter/.test(css), 'No backdrop-filter on tiles');
  assert.ok(!/:has\(/.test(css), 'No :has() (virtual containers)');
  assert.ok(!/will-change/.test(css), 'No will-change');
  assert.ok(!/transition[^;{}]*\bfilter\b/.test(css), 'No transition on filter');
  assert.ok(!/transition(?:-property)?\s*:\s*all\b/.test(css), 'No transition: all');
  for (const m of css.matchAll(/transition(?:-property)?\s*:\s*([^;]+);/g))
    for (const p of m[1].split(',').map((x) => x.trim().split(/\s+/)[0]))
      assert.ok(['opacity', 'transform', 'box-shadow', 'visibility', 'none'].includes(p), 'Transition property: ' + p);
  const kit = await readFile(new URL('../src/ui/tilekit.mjs', import.meta.url), 'utf8').then((s) =>
    s.replace(/\/\/.*$/gm, ''),
  );
  assert.ok(
    !/pointermove|ResizeObserver|IntersectionObserver|getBoundingClientRect|offsetWidth|offsetHeight|clientWidth|getComputedStyle/.test(
      kit,
    ),
    'tilekit does not use pointermove, observers or layout reads',
  );
  assert.ok(!/document\.(?:body|documentElement)\.classList/.test(kit), 'tilekit never toggles classes on html / body');

  // ---- 3. 每种格子、每个档位的槽位象限与不相交；节点预算 ----
  const full = {
    kind: 'book',
    pic: 'photo',
    count: 3,
    virt: true,
    type: 'video',
    time: '1:23',
    progress: 0.42,
    front: true,
    actions: true,
    name: {
      kind: 'book',
      title: 'A very long book title that does not fit in the bar at all',
      pages: '120 p',
      progress: '42%',
    },
  };
  for (const tier of ['s', 'm', 'l']) {
    const id = `full-${tier}`;
    await js(`fx.make(document.getElementById('r-${tier}'),{...${JSON.stringify(full)},id:'${id}'})`);
    const sel = `[data-id="${id}"]`;
    await tc.quadrants(t, sel, ['tr', 'bl', 'br', 'pg', 'el', ...(tier === 'l' ? ['nm'] : [])]);
    await js(`document.querySelector('${sel}').classList.add('is-hot')`); // 悬停层与名称条出现后再查不相交
    await settled();
    await tc.noOverlap(t, sel);
    await js(`document.querySelector('${sel}').classList.remove('is-hot')`);
    await tc.nodeBudget(t, sel, BUDGET.full);
  }
  // 常驻名称条的媒体格（m / l）：角标上移到条上方；s 档名称条隐藏。
  for (const tier of ['s', 'm', 'l']) {
    const id = `vid-${tier}`;
    await js(
      `fx.make(document.getElementById('r-${tier}'),{kind:'page',av:'video',pic:'stripes',type:'video',time:'12:34',count:2,profile:'lite',name:{kind:'page',av:'video',file:'Episode 12 - A long file name 1080p.webm'},id:'${id}'})`,
    );
    const sel = `[data-id="${id}"]`;
    await tc.quadrants(t, sel, ['bl', 'br', ...(tier === 's' ? [] : ['nm'])]);
    await tc.noOverlap(t, sel);
    await tc.nodeBudget(t, sel, BUDGET.lite);
    const r =
      await js(`(()=>{const t=document.querySelector('${sel}'),b=t.querySelector('.t-br'),c=b.querySelector('.t-chip'),n=t.querySelector('.t-nm');
      return {nm:n?getComputedStyle(n).display:'none',brBottom:getComputedStyle(b).bottom,txt:c.textContent,chipFont:getComputedStyle(c).fontSize,bl:t.querySelector('.t-bl').children.length,blShown:[...t.querySelectorAll('.t-bl>*')].map(x=>getComputedStyle(x).display)}})()`);
    if (tier === 's') {
      assert.equal(r.nm, 'none', 'S has no name bar');
      assert.equal(r.chipFont, '0px', 'S keeps the icon of an icon + time chip');
    } else {
      assert.equal(px(r.brBottom), GEOM[tier].bar + 4, 'Chips sit above the name bar at ' + tier);
      assert.equal(r.txt, '12:34');
    }
  }
  // lite 的书签格：BR 只有一个胶囊 + 名称条（带书签图标）。
  await js(
    `fx.make(document.getElementById('r-m'),{kind:'mark',av:'audio',pic:'noise',type:'audio',time:'3:07',profile:'lite',name:{kind:'mark',av:'audio',named:true,name:'Chorus',file:'a.wav'},id:'mk-m'})`,
  );
  await tc.nodeBudget(t, '[data-id="mk-m"]', BUDGET.lite);
  assert.equal(await js(`document.querySelector('[data-id="mk-m"] .t-nm').textContent`), 'Chorus');
  assert.equal(await js(`document.querySelector('[data-id="mk-m"] .t-nm use').getAttribute('href')`), '#i-bookmark');

  // ---- 4. 状态样式：hot / cur / cur+hot / pick，环与罩层的计算值；任何组合只有一层环 ----
  const S = '[data-id="full-l"]',
    cls = (add, rm = []) =>
      js(
        `(()=>{const e=document.querySelector('${S}');e.classList.remove(...${JSON.stringify(rm)});e.classList.add(...${JSON.stringify(add)});return 1})()`,
      );
  const reset = () => cls([], ['is-hot', 'is-cur', 'is-picked', 'is-bad', 'is-load']);
  const sty = async (add) => (await reset(), await cls(add), await settled(), tc.ringStyle(t, S));
  const none = await sty([]);
  assert.equal(none.opacity, '0', 'Rest: no ring');
  assert.equal(none.tintOpacity, '0', 'Rest: no tint');
  const hot = await sty(['is-hot']),
    cur = await sty(['is-cur']),
    curHot = await sty(['is-cur', 'is-hot']),
    pick = await sty(['is-picked']),
    pickCurHot = await sty(['is-picked', 'is-cur', 'is-hot']);
  assert.equal(hot.opacity, '1');
  assert.ok(
    hot.ring.includes('rgb(255, 255, 255)') && !hot.ring.includes('255, 122, 89'),
    'Hot is a white ring: ' + hot.ring,
  );
  assert.ok(
    cur.ring.includes('rgb(255, 122, 89)') && !cur.ring.includes('rgb(255, 255, 255)'),
    'Cur is an accent ring: ' + cur.ring,
  );
  assert.ok(
    curHot.ring.includes('rgb(255, 122, 89)') && curHot.ring.includes('rgb(255, 255, 255)'),
    'Cur + hot keeps the accent ring and adds a white line',
  );
  assert.notEqual(cur.ring, curHot.ring);
  assert.notEqual(hot.ring, cur.ring);
  assert.equal(hot.lift, 'rgba(255, 255, 255, 0.08)', 'Hot lifts the picture');
  assert.equal(cur.lift, 'rgba(0, 0, 0, 0)', 'Cur does not lift');
  assert.equal(pick.opacity, '0', 'Pick draws no ring');
  assert.equal(pick.tintOpacity, '1');
  assert.equal(pick.tint, 'rgba(47, 125, 255, 0.28)');
  assert.equal(pickCurHot.tintOpacity, '1');
  assert.equal(pickCurHot.ring, curHot.ring, 'Pick adds a face, not a second ring');
  assert.equal(
    await js(`getComputedStyle(document.querySelector('${S}'),'::before').boxShadow`),
    'none',
    'The tint layer has no ring',
  );
  // 跨档位 / 跨种类：同一状态的样式相同（宽度随档位变的只有 cur 环）。
  await js(`document.querySelector('[data-id="vid-l"]').classList.add('is-hot')`);
  await reset();
  await cls(['is-hot']);
  await tc.sameStyle(t, { sel: S }, { sel: '[data-id="vid-l"]' }, ['ring', 'lift']);
  await js(`document.querySelector('[data-id="vid-l"]').classList.remove('is-hot')`);
  // bad：画面灰化、半透明；异常标记 TR；hot 时让位。
  await reset();
  await js(`tk.setBad(document.querySelector('${S}'),true,{label:'bad'})`);
  await settled();
  assert.deepEqual(
    await js(
      `(()=>{const e=document.querySelector('${S}'),b=getComputedStyle(e.querySelector('.t-bk')),w=e.querySelector('.t-warn');return [b.filter,b.opacity,!!w,getComputedStyle(w).opacity]})()`,
    ),
    ['grayscale(1)', '0.5', true, '1'],
  );
  await tc.quadrants(t, S, ['tr']);
  await cls(['is-hot']);
  await settled();
  assert.equal(
    await js(`getComputedStyle(document.querySelector('${S} .t-warn')).opacity`),
    '0',
    'Buttons replace the warning mark when hot',
  );
  await js(`tk.setBad(document.querySelector('${S}'),false)`);
  assert.equal(await js(`document.querySelector('${S} .t-warn')`), null);
  // load：扫光是平移伪元素的 transform 动画。
  await reset();
  await js(`tk.setLoad(document.querySelector('${S}'),true)`);
  assert.equal(await js(`getComputedStyle(document.querySelector('${S} .t-bk'),'::after').animationName`), 't-shimmer');
  await js(`tk.setLoad(document.querySelector('${S}'),false)`);
  await reset();

  // ---- 5. 几何：全部状态切换，格子与邻居的矩形不变，不缩放 ----
  await js(`fx.make(document.getElementById('r-l'),{kind:'page',pic:'photo',id:'nb-l'})`);
  for (const act of [
    `document.querySelector('${S}').classList.add('is-hot')`,
    `document.querySelector('${S}').classList.add('is-cur')`,
    `tk.setPicked(document.querySelector('${S}'),true)`,
    `tk.setBad(document.querySelector('${S}'),true)`,
    `tk.setLoad(document.querySelector('${S}'),true)`,
    `document.querySelector('${S}').classList.remove('is-hot','is-cur','is-picked','is-bad','is-load')`,
  ])
    await tc.geometry(t, S, act, ['[data-id="nb-l"]', '[data-id="vid-l"]']);
  await reset();

  // ---- 6. 档位：setTier 迟滞、只在变化时写 data-tier；档位决定槽位显隐，不换位 ----
  await js(
    `(()=>{const r=document.createElement('div');r.id='r-t';document.getElementById('fx').append(r);window.__w=0;new MutationObserver(m=>__w+=m.length).observe(r,{attributes:true,attributeFilter:['data-tier']})})()`,
  );
  const seq = [98, 101, 99, 103, 104, 101, 96, 95, 150, 153, 154, 151, 146, 145];
  const got = [];
  for (const w of seq) got.push(await js(`tk.setTier(document.getElementById('r-t'),${w})`));
  assert.deepEqual(got, ['s', 's', 's', 's', 'm', 'm', 'm', 's', 'm', 'm', 'l', 'l', 'l', 'm']);
  assert.equal(await js('__w'), 6, 'data-tier is written only when the tier changes');
  // l 档才有的角标（页码）：m / s 档隐藏；s 档每个角只留第一项。
  await js(
    `fx.make(document.getElementById('r-m'),{kind:'page',pic:'photo',index:'12',count:5,type:'video',time:'0:09',virt:true,id:'chips-m'})`,
  );
  await js(
    `fx.make(document.getElementById('r-l'),{kind:'page',pic:'photo',index:'12',count:5,type:'video',time:'0:09',virt:true,id:'chips-l'})`,
  );
  await js(
    `fx.make(document.getElementById('r-s'),{kind:'page',pic:'photo',index:'12',count:5,type:'video',time:'0:09',virt:true,id:'chips-s'})`,
  );
  const shown = (id) =>
    js(
      `[...document.querySelectorAll('[data-id="${id}"] :is(.t-bl,.t-br)>*')].map(e=>getComputedStyle(e).display!=='none')`,
    );
  assert.deepEqual(await shown('chips-l'), [true, true, true, true], 'L shows everything');
  assert.deepEqual(await shown('chips-m'), [false, true, true, true], 'M hides the L-only page number');
  assert.deepEqual(await shown('chips-s'), [false, true, true, false], 'S keeps one per corner (the first shown)');

  // ---- 7. 悬停：根上的委托，不给每格挂监听，滚动中不更新，停下后核对 ----
  await js(`(()=>{const r=document.createElement('div');r.id='hl';r.style.cssText='display:flex;flex-wrap:wrap;gap:8px;padding:8px;height:260px;overflow:auto;width:600px';document.getElementById('fx').append(r);
    window.__adds=[];const add=EventTarget.prototype.addEventListener;EventTarget.prototype.addEventListener=function(t,...a){__adds.push([this===r?'root':this.classList?.contains('cell')?'cell':'other',t]);return add.call(this,t,...a)};
    const gbr=Element.prototype.getBoundingClientRect;window.__rect=e=>gbr.call(e);
    window.__layout=0;for(const k of ['getBoundingClientRect','getClientRects']){const f=Element.prototype[k];Element.prototype[k]=function(...a){__layout++;return f.apply(this,a)}}
    window.__mut=0;new MutationObserver(m=>__mut+=m.length).observe(document.documentElement,{attributes:true,attributeFilter:['class']});new MutationObserver(m=>__mut+=m.length).observe(document.body,{attributes:true,attributeFilter:['class']});
    tk.setTier(r,120);
    for(let i=0;i<120;i++){const e=document.createElement('div');e.className='cell';e.style.cssText='width:90px;height:120px;flex:none';e.dataset.n=i;tk.tileRoot(e,{kind:'page',profile:'lite'});tk.slot(e,'bk');r.append(e)}
    window.hl=tk.hotTracker(r,{tile:'.cell',pin:t=>t.dataset.pin==='1'});
    window.__ctr=(n)=>{const b=__rect(r.children[n]);return [b.left+b.width/2,b.top+b.height/2]};
    window.__over=(n)=>{const [x,y]=__ctr(n),e=r.children[n];e.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse',clientX:x,clientY:y}))};
    window.__hots=()=>[...r.querySelectorAll('.is-hot')].map(e=>+e.dataset.n);
    window.__layout=0;})()`);
  await js('document.getElementById("hl").scrollIntoView({block:"center"})');
  const adds = await js('__adds.filter(a=>a[0]==="cell").length');
  assert.equal(adds, 0, 'No listener on any cell');
  const rootAdds = await js('__adds.filter(a=>a[0]==="root").map(a=>a[1]).sort()');
  assert.deepEqual(rootAdds, ['focusin', 'focusout', 'pointerleave', 'pointerover', 'scroll']);
  await js('__over(3)');
  assert.deepEqual(await js('__hots()'), [3]);
  await js('__over(7)');
  assert.deepEqual(await js('__hots()'), [7], 'One hot tile at a time');
  assert.equal(await js('__layout'), 0, 'Hovering reads no layout');
  // 钉住：别的格子抢不走；解除后 refresh 回到指针所在格。
  await js('hl.hot.dataset.pin="1";__over(9)');
  assert.deepEqual(await js('__hots()'), [7], 'Pinned tile keeps hot');
  await js('delete hl.hot.dataset.pin;hl.refresh()');
  await wait(async () => (await js('__hots()'))[0] === 9, 'refresh returns to the tile under the pointer');
  // 触屏没有悬停。
  await js(
    'document.querySelector("#hl").children[11].dispatchEvent(new PointerEvent("pointerover",{bubbles:true,pointerType:"touch"}))',
  );
  assert.deepEqual(await js('__hots()'), [9]);
  // 滚动 / 惯性中不更新；停下后按最后的指针位置核对一次。
  await js('(()=>{const r=document.getElementById("hl");r.dispatchEvent(new Event("scroll"));__over(0);__over(1)})()');
  assert.deepEqual(await js('__hots()'), [9], 'No hot update while scrolling');
  await wait(async () => (await js('__hots()'))[0] === 1, 'hot settles on the last pointer position');
  // 指针离开列表：清除。
  await js('document.getElementById("hl").dispatchEvent(new PointerEvent("pointerleave",{pointerType:"mouse"}))');
  assert.deepEqual(await js('__hots()'), []);
  assert.equal(await js('__mut'), 0, 'html / body are never touched');

  // ---- 8. 当前的一次性提示与动画预算 ----
  const base = await tc.animations(t);
  await js(
    `(()=>{const r=document.getElementById('hl');for(let i=0;i<100;i++){const e=document.createElement('div');e.className='cell';e.style.cssText='width:90px;height:120px;flex:none';tk.tileRoot(e,{kind:'page',profile:'lite'});tk.slot(e,'bk');tk.setCur(e,i===3);r.append(e)}})()`,
  );
  await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  assert.equal(await tc.animations(t), base, 'Mounting tiles plays no animation');
  await js('tk.setCur(document.querySelector("#hl .cell"),true,{flash:true})');
  assert.equal(await tc.flashes(t), 1, 'The flash is one animation');
  assert.ok((await tc.animations(t)) - base <= 4, 'At most 4 animations after a current-tile change');
  await wait(async () => (await tc.flashes(t)) === 0, 'the flash ends');
  // 滚动中请求的闪光等停下后再播。
  await js(
    '(()=>{const r=document.getElementById("hl");r.dispatchEvent(new Event("scroll"));tk.setCur(r.children[1],true,{flash:true})})()',
  );
  assert.equal(await tc.flashes(t), 0, 'No flash while scrolling');
  await wait(async () => (await tc.flashes(t)) > 0, 'the deferred flash plays after the scroll stops');
  await wait(async () => (await tc.flashes(t)) === 0, 'the flash ends');
  // 减少动态效果：过渡时长为 0，也不播闪光。
  await tc.reducedMotion(
    t,
    S,
    `(()=>{const e=document.querySelector('${S}');e.classList.add('is-hot','is-cur','is-picked');tk.setCur(e,true,{flash:true})})()`,
  );
  await reset();

  // ---- 9. 观感截图（MV_SHOTS）：各种图 × 各种状态 ----
  if (process.env.MV_SHOTS) {
    await t.cdp('Emulation.setDeviceMetricsOverride', {
      width: 1500,
      height: 1700,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await js(`document.getElementById('fx').replaceChildren()`);
    for (const tier of ['m', 'l']) {
      await js(`(()=>{const r=fx.root('mx-${tier}','${tier}'),pics=Object.keys(fx.PICS),rows=[[],['is-hot'],['is-cur'],['is-cur','is-hot'],['is-picked'],['is-picked','is-cur'],['is-picked','is-cur','is-hot'],['is-bad'],['is-load']];
        r.style.cssText='display:grid;grid-template-columns:repeat('+pics.length+','+fx.SIZE['${tier}'][0]+'px);gap:8px;padding:8px';
        for(const row of rows)for(const p of pics){const e=fx.make(r,{kind:'book',pic:p,count:3,type:'video',time:'1:23',progress:.4,actions:true,name:{kind:'book',title:'Book title',pages:'120 p',progress:'42%'}});
          for(const c of row){if(c==='is-picked')tk.setPicked(e,true);else if(c==='is-cur')tk.setCur(e,true);else if(c==='is-bad')tk.setBad(e,true);else if(c==='is-load')tk.setLoad(e,true);else e.classList.add(c)}}})()`);
      await settled();
      await shot('tiles-' + tier);
      await js(`document.getElementById('fx').replaceChildren()`);
    }
  }
  return 'tilekit tokens match tilespec; slots, states, combinations, geometry, tiers, hover delegation, scroll suppression, animations and reduced motion hold';
});
