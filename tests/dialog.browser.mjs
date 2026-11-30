// 对话框的共用部分（src/ui/dialog.mjs）：关闭收尾不在「关了又立刻重开」时执行、点背景关闭（按下与松开都在框外才算）、标题栏；
// 设置面板（src/panels/settings.mjs）：声明式的开关登记 toggle（偏好登记 + 条目 + apply，跨窗口同步）、切换开关只更新控件自己（不重建整个面板）、点背景关闭。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest({ name: 'dialog', media: true, lang: 'en-US' }, async ({ js, wait, delay, cdp, click, shot }) => {
  await wait(() => js('!!window.mvCtx&&document.readyState==="complete"'), 'app ready');
  const mouse = async (type, x, y) =>
    cdp('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
    });
  const center = (sel) =>
    js(
      `(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
    );

  // 1. 共用助手：造一个对话框。
  await js(`(async()=>{
    const m=await import('./src/ui/dialog.mjs');
    const d=document.createElement('dialog');d.id='probe';d.style.cssText='width:240px;height:160px';
    const h=m.dialogHeader({id:'probeTitle',onClose:()=>d.close()});
    d.setAttribute('aria-labelledby','probeTitle');
    const p=document.createElement('p');p.id='probeText';p.textContent='text';
    d.append(h.head,p);document.body.append(d);
    window.cleaned=0;window.header=h;
    m.onClosed(d,()=>window.cleaned++);m.backdropClose(d);
  })()`);
  // 标题栏：标题与关闭按钮的提示一起设。
  await js('header.sync("Probe")');
  assert.deepEqual(
    await js(
      '[probeTitle.textContent,header.close.title,header.close.getAttribute("aria-label"),header.close.type,probe.querySelector("header>h2")===probeTitle]',
    ),
    ['Probe', 'Close', 'Close', 'button', true],
    'The header carries the title and a labelled close button',
  );
  // 点背景关闭；点框内不关闭；在框内按下、拖到框外松开不关闭。
  await js('probe.showModal()');
  await click(...(await center('#probeText')));
  await delay(100);
  assert.equal(await js('probe.open'), true, 'A click inside keeps it open');
  await mouse('mousePressed', ...(await center('#probeText')));
  await mouse('mouseReleased', 4, 4);
  await delay(150);
  assert.equal(await js('probe.open'), true, 'Pressing inside and releasing on the backdrop does not close');
  await click(4, 4);
  await wait(async () => !(await js('probe.open')), 'a click on the backdrop closes');
  await wait(() => js('cleaned===1'), 'onClosed ran once');
  // 关闭按钮。
  await js('probe.showModal()');
  await click(...(await center('#probe header .icon-btn')));
  await wait(async () => !(await js('probe.open')), 'the close button closes');
  await wait(() => js('cleaned===2'), 'onClosed ran again');
  // 关闭后紧接着又打开：close 事件到达时它已经是打开的，收尾不执行。
  await js('probe.showModal();probe.close();probe.showModal()');
  await delay(200);
  assert.deepEqual(await js('[probe.open,cleaned]'), [true, 2], 'Reopened right after closing: no cleanup');
  await js('probe.close()');
  await wait(() => js('cleaned===3'), 'cleanup after a real close');

  // 2. 设置面板：用 toggle 登记一个开关（偏好键 zzTest，默认关）。
  await js(`(async()=>{
    const m=await import('./src/panels/settings.mjs');
    window.applied=[];
    m.toggle(mvCtx,{id:'zzTest',group:'reading',label:'autoCheck',hint:'resetPrefsHint',def:false,apply:(v)=>applied.push(v)});
  })()`);
  assert.equal(
    await js('mvCtx.prefs.has("zzTest")'),
    true,
    'The key is registered as a preference (reset by Restore default settings)',
  );
  await js('mvCtx.actions.settings()');
  await wait(() => js('settings.open'), 'settings open');
  const row = '#settings [data-id=zzTest]';
  const checked = () => js(`document.querySelector('${row} [role=switch]').getAttribute('aria-checked')`);
  assert.equal(await checked(), 'false', 'The default applies');
  assert.equal(await js(`document.querySelector('${row} small')?.textContent.length>0`), true, 'The hint shows');
  assert.deepEqual(
    await js('[settings.querySelector("h2").textContent,settings.querySelector("header .icon-btn").title]'),
    ['Settings', 'Close'],
  );
  // 切换只更新控件自己：行、开关与其他行的元素都还是原来的，别的自绘项不重建；偏好写入、apply 被调用。
  await js(`window.keepSw=document.querySelector('${row} [role=switch]');window.keepRow=document.querySelector('#settings [data-id=autoCheck]');
    window.keepCustom=settings.querySelector('.set-custom');`);
  await click(...(await center(row + ' [role=switch]')));
  await wait(async () => (await checked()) === 'true', 'switch on');
  assert.deepEqual(
    await js(`[document.querySelector('${row} [role=switch]')===keepSw,document.querySelector('#settings [data-id=autoCheck]')===keepRow,settings.querySelector('.set-custom')===keepCustom,
      localStorage.getItem('mv2:zzTest'),JSON.stringify(applied),document.activeElement===keepSw]`),
    [true, true, true, 'true', '[true]', true],
    'Toggling updates the control in place (focus stays), persists, and calls apply',
  );
  await click(...(await center(row + ' [role=switch]')));
  await wait(async () => (await checked()) === 'false', 'switch off');
  assert.equal(await js('JSON.stringify(applied)'), '[true,false]');
  // 别的窗口改了它（storage 事件）：apply 被调用，面板跟着更新。
  await js(
    `localStorage.setItem('mv2:zzTest','true');window.dispatchEvent(new StorageEvent('storage',{storageArea:localStorage,key:'mv2:zzTest',newValue:'true'}))`,
  );
  await wait(async () => (await checked()) === 'true', 'follows the other window');
  assert.equal(await js('JSON.stringify(applied)'), '[true,false,true]', 'apply runs for a change from another window');
  await shot('dialog-settings');

  // 3. 设置面板：点背景关闭，点框内不关闭。
  await click(...(await center('#settings .set-body h3')));
  await delay(100);
  assert.equal(await js('settings.open'), true);
  await click(4, 4);
  await wait(async () => !(await js('settings.open')), 'a click on the backdrop closes the settings');
  await js('localStorage.removeItem("mv2:zzTest")');
  return 'dialog helpers (header, close guard, backdrop close), declarative toggle (preference + entry + apply + cross-window), in-place toggling, settings close on backdrop';
});
