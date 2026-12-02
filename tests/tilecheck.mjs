// 图片化列表（格子）的通用断言：各列表的一致性测试（tests/tiles.<列表>.browser.mjs）与共用件自己的测试（tests/tiles.browser.mjs）都调它，
// 数值与规则只写在这里与 core/tilespec.mjs，不在各列表的测试里再写一遍。
// 用法：const tc = await import('./tilecheck.mjs'); await tc.install(t);（t 是 tests/harness.mjs 的 openBrowser / browserTest 给的对象），
//   然后 await tc.quadrants(t, '.cell', {...}) 等；tileSel 是格子根的 CSS 选择器（取第一个匹配的格子，或第 index 个）。
// 断言一律读 getComputedStyle / getBoundingClientRect；只在测试页里读，不影响应用。
import assert from 'node:assert/strict';

const q = (s) => JSON.stringify(s);
// 页面里的辅助函数（window.__tc），install 时注入一次。
const PAGE = String.raw`(()=>{
if(window.__tc)return;
const r=e=>{const b=e.getBoundingClientRect();return {l:b.left,t:b.top,r:b.right,b:b.bottom,w:b.width,h:b.height,cx:b.left+b.width/2,cy:b.top+b.height/2}};
const shown=e=>{let o=1;for(let x=e;x&&x!==document.body;x=x.parentElement){const s=getComputedStyle(x);if(s.display==='none')return false;o*=parseFloat(s.opacity)}const b=e.getBoundingClientRect();return getComputedStyle(e).visibility!=='hidden'&&o>0.01&&b.width>0&&b.height>0};
const nth=(sel,i=0)=>{const e=document.querySelectorAll(sel)[i];if(!e)throw Error('No tile: '+sel+' #'+i);return e};
// 与 tilespec 的 countNodes 同一规则
const count=t=>{let n=0;const w=e=>{for(const c of e.children){if(c.localName==='svg'||c.classList.contains('t-tr')||c.classList.contains('t-bk')||/^(?:img|canvas|video)$/.test(c.localName))continue;n++;w(c)}};w(t);return n};
const ring=t=>{const a=getComputedStyle(t,'::after'),b=getComputedStyle(t,'::before');return {ring:a.boxShadow,lift:a.backgroundColor,opacity:a.content==='none'?'0':a.opacity,transform:a.transform,tint:b.backgroundColor,tintOpacity:b.content==='none'?'0':b.opacity,tf:getComputedStyle(t).transform}};
window.__tc={r,shown,nth,count,ring};
})()`;
export async function install(t) {
  await t.js(PAGE);
}
const at = (sel, i) => `__tc.nth(${q(sel)},${i})`;

// 槽位的象限：tl / tr / bl / br 的中心在格子对应的象限里；nm、pg 贴底并铺满宽；el 贴左缘；返回找到的槽位名。
// expect：要断言存在的槽位名数组（没列出的不检查存在与否）。
export async function quadrants(t, tileSel, expect, index = 0) {
  const res = await t.js(`(()=>{const t=${at(tileSel, index)},T=__tc.r(t),out={};
    for(const s of ['tl','tr','bl','br','nm','pg','el']){const e=t.querySelector(':scope .t-'+s);if(!e)continue;const b=__tc.r(e);
      out[s]={...b,T,vis:__tc.shown(e)}}
    return out})()`);
  for (const name of expect) {
    const s = res[name];
    assert.ok(s, 'Slot present: ' + name);
    const T = s.T;
    if (name === 'tl') assert.ok(s.cx < T.cx && s.cy < T.cy, 'tl in the top-left quadrant');
    if (name === 'tr') assert.ok(s.cx > T.cx && s.cy < T.cy, 'tr in the top-right quadrant');
    if (name === 'bl') assert.ok(s.cx < T.cx && s.cy > T.cy, 'bl in the bottom-left quadrant');
    if (name === 'br') assert.ok(s.cx > T.cx && s.cy > T.cy, 'br in the bottom-right quadrant');
    if (name === 'nm')
      assert.ok(
        Math.abs(s.b - T.b) <= 5 && Math.abs(s.l - T.l) <= 1 && Math.abs(s.r - T.r) <= 1,
        'nm spans the bottom edge',
      );
    if (name === 'pg')
      assert.ok(Math.abs(s.b - T.b) <= 1 && Math.abs(s.h - 3) <= 0.5 && s.w >= T.w - 1, 'pg is the bottom 3px');
    if (name === 'el')
      assert.ok(Math.abs(s.l - T.l) <= 1 && Math.abs(s.w - 4) <= 0.5 && s.h >= T.h - 1, 'el is the left 4px');
  }
  return res;
}

// 格子里可见的槽位与角标两两不相交（TL 勾、TR 按钮层 / 异常标记、BL、BR、名称条、角标里的各个子项）。
export async function noOverlap(t, tileSel, index = 0) {
  const rects = await t.js(`(()=>{const t=${at(tileSel, index)},out=[];
    for(const e of t.querySelectorAll(':scope .t-tl,:scope .t-warn,:scope .t-nm,:scope .t-pg,:scope .t-tr>*,:scope .t-bl>*,:scope .t-br>*')){
      if(!__tc.shown(e))continue;const b=__tc.r(e);out.push({n:e.className,l:b.l,t:b.t,r:b.r,b:b.b})}
    return out})()`);
  for (let i = 0; i < rects.length; i++)
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i],
        b = rects[j];
      const hit = a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
      // 进度条贴最底边、叠在名称条之下是规定的（pg 不让位），不算相交。
      if (hit && !/t-pg/.test(a.n + b.n)) assert.fail('Overlap: ' + a.n + ' vs ' + b.n);
    }
  return rects.length;
}

// 状态层的计算样式（环层 ::after、罩层 ::before）。
export const ringStyle = (t, tileSel, index = 0) => t.js(`__tc.ring(${at(tileSel, index)})`);
// 两格（可来自不同列表）的状态样式相同：状态样式一致性的核心断言。
export async function sameStyle(t, a, b, keys = ['ring', 'lift', 'tint']) {
  const [x, y] = await Promise.all([ringStyle(t, a.sel, a.index), ringStyle(t, b.sel, b.index)]);
  for (const k of keys) assert.equal(x[k], y[k], 'Same ' + k + ': ' + a.sel + ' vs ' + b.sel);
}
// 几何不变：act 之前与之后，格子与给出的邻居（选择器数组）的矩形完全相同，格子自己的 transform 是 none。act 是页面里执行的代码字符串。
export async function geometry(t, tileSel, act, neighbours = [], index = 0) {
  const snap = `(()=>{const t=${at(tileSel, index)};return [t,...${q(neighbours)}.map(s=>document.querySelector(s))].filter(Boolean).map(e=>{const b=e.getBoundingClientRect();return [b.left,b.top,b.width,b.height]})})()`;
  const before = await t.js(snap);
  await t.js(act);
  await t.settled();
  const after = await t.js(snap);
  assert.deepEqual(after, before, 'Geometry is unchanged by the state: ' + act);
  assert.equal(await t.js(`getComputedStyle(${at(tileSel, index)}).transform`), 'none', 'The tile is not scaled');
}
// 节点预算：格子里的常驻元素个数（规则同 tilekit 的 countNodes）不超过 limit（lite 6 / full 12，见 tilespec 的 BUDGET）。
export async function nodeBudget(t, tileSel, limit, index = 0) {
  const n = await t.js(`__tc.count(${at(tileSel, index)})`);
  assert.ok(n <= limit, 'Resident nodes ' + n + ' <= ' + limit + ' in ' + tileSel);
  return n;
}
// 减少动态效果：开启后格子各层的过渡时长都是 0s，之后切换状态不产生任何动画（document.getAnimations() 为空）。toggle 是切换状态的页面代码。
export async function reducedMotion(t, tileSel, toggle, index = 0) {
  await t.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  try {
    const d = await t.js(`(()=>{const t=${at(tileSel, index)},o={};
      for(const [k,s] of [['after','::after'],['before','::before']]){const c=getComputedStyle(t,s);o[k]=[c.transitionDuration,c.animationName]}
      for(const k of ['.t-nm','.t-tr','.t-tick','.t-bl','.t-br']){const e=t.querySelector(k);if(e)o[k]=getComputedStyle(e).transitionDuration}
      return o})()`);
    for (const [k, v] of Object.entries(d)) {
      const dur = Array.isArray(v) ? v[0] : v;
      assert.ok(
        dur.split(',').every((x) => parseFloat(x) === 0),
        'No transition under reduced motion: ' + k + ' ' + dur,
      );
    }
    await t.js(toggle);
    await t.js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    assert.equal(await t.js('document.getAnimations().length'), 0, 'No animation under reduced motion');
  } finally {
    await t.cdp('Emulation.setEmulatedMedia', { features: [] });
  }
}
// 页面里正在运行的动画个数（当前标记变化后 ≤ 4；挂载新格子为 0）。
export const animations = (t) => t.js('document.getAnimations().length');
// 脚本播放的一次性提示（Web Animations，不是 CSS 过渡 / 动画）的个数。
export const flashes = (t) =>
  t.js('document.getAnimations().filter(a=>!(a instanceof CSSTransition)&&!(a instanceof CSSAnimation)).length');
