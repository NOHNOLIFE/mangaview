// 悬停弹层（ui/hoverpop.mjs）的 Esc 与回收：Esc 的监听每个窗口只有一个（建多少个弹层、滚过多少张音频卡片都不增加），
// 主窗口里 Esc 收起全部打开着的弹层，别的窗口（这里用 iframe 代替画中画窗口）里只收起那个窗口的；移出文档的按钮与浮层能被回收。
// 只用页面里现场建的元素，不读任何用户数据。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest({ name: 'hoverpop' }, async ({ js, cdp, wait }) => {
  const winKeys = async (expr = 'window') => {
    const { result } = await cdp('Runtime.evaluate', { expression: expr });
    const { listeners } = await cdp('DOMDebugger.getEventListeners', { objectId: result.objectId });
    await cdp('Runtime.releaseObject', { objectId: result.objectId });
    return listeners.filter((l) => l.type === 'keydown').length;
  };
  // 堆里还活着的带标记的按钮（先回收一次）。
  const alive = async () => {
    await cdp('HeapProfiler.collectGarbage');
    const { result } = await cdp('Runtime.evaluate', { expression: 'HTMLButtonElement.prototype' });
    const { objects } = await cdp('Runtime.queryObjects', { prototypeObjectId: result.objectId });
    const r = await cdp('Runtime.callFunctionOn', {
      objectId: objects.objectId,
      functionDeclaration: 'function(){return this.filter(e=>e.classList.contains("hp-probe")).length;}',
      returnByValue: true,
    });
    await cdp('Runtime.releaseObject', { objectId: objects.objectId });
    await cdp('Runtime.releaseObject', { objectId: result.objectId });
    return r.result.value;
  };
  await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the app has started');
  await js(`(async()=>{window.HP=await import('./src/ui/hoverpop.mjs');
    window.mk=(doc,n)=>{const b=doc.createElement('button'),p=doc.createElement('div');b.className='hp-probe';b.textContent=n;p.textContent='pop '+n;
      doc.body.append(b,p);return {b,p,h:HP.morePop(b,p)};};})()`);
  const before = await winKeys();
  // 1. 建 300 个弹层，各弹出、收起一次：window 上的 keydown 监听数不变。
  await js(`(()=>{const box=document.createElement('div');box.id='hpBox';document.body.append(box);
    for(let i=0;i<300;i++){const {b,p,h}=mk(document,i);box.append(b,p);h.show();h.hide();}})()`);
  assert.equal(await winKeys(), before, 'One Esc listener per window, however many pops');
  // 2. 移出文档后，按钮（连同闭包里的浮层与宿主）能被回收。
  assert.ok((await alive()) >= 300);
  await js(`document.getElementById('hpBox').remove()`);
  await wait(async () => (await alive()) === 0, 'removed pops are collected');
  // 3. Esc：主窗口里收起全部打开着的弹层（嵌套的里外两层）。
  await js(
    `(()=>{window.A=mk(document,'a');const inner=mk(document,'in');A.p.append(inner.b);window.IN=inner;A.h.show();IN.h.show();})()`,
  );
  assert.deepEqual(await js(`[A.p.matches(':popover-open'),IN.p.matches(':popover-open')]`), [true, true]);
  await js(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  assert.deepEqual(await js(`[A.p.matches(':popover-open'),IN.p.matches(':popover-open')]`), [false, false]);
  // 4. 别的窗口：在那里弹出时接上监听；那个窗口里的 Esc 只收起它自己的，主窗口的 Esc 也收起它。
  await js(
    `new Promise(r=>{const f=document.createElement('iframe');f.id='hpFrame';f.srcdoc='<body></body>';f.onload=r;document.body.append(f);})`,
  );
  await js(`(()=>{const w=hpFrame.contentWindow;window.F=mk(w.document,'f');window.G=mk(w.document,'g');})()`);
  const frameWin = 'document.getElementById("hpFrame").contentWindow';
  await js('F.h.show();F.h.hide();G.h.show();G.h.hide();F.h.show()');
  assert.equal(await js(`F.p.matches(':popover-open')`), true);
  const esc = (w) =>
    js(`(W=>W.document.body.dispatchEvent(new W.KeyboardEvent('keydown',{key:'Escape',bubbles:true})))(${w})`);
  await esc(frameWin);
  assert.equal(await js(`F.p.matches(':popover-open')`), false, 'Esc in that window closes its pop');
  {
    await js('F.h.show()');
    await esc('window');
    assert.equal(await js(`F.p.matches(':popover-open')`), false, 'Esc in the main window closes every pop');
  }
  await js('A.h.show()');
  await esc(frameWin);
  assert.equal(await js(`A.p.matches(':popover-open')`), true, "Esc in another window leaves the main window's pops");
  await esc('window');
  assert.equal(await js(`A.p.matches(':popover-open')`), false);
  assert.equal(await winKeys(), before);
  return 'one Esc listener per window; Esc closes all pops in the main window and only its own in another window; removed pops are collected';
});
