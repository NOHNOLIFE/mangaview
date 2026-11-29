// 自绘确认框（src/ui/confirm.mjs 的 ctx.confirm）：模态、盖在别的对话框之上、文字保留换行且长了在框内滚动、
// Enter 确认 / Esc / 点遮罩 / 「取消」取消、危险操作的样式与默认焦点、关闭后焦点回到原处、打开时全局快捷键让路。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest(
  { name: 'confirm', media: true, lang: 'en-US' },
  async ({ js, wait, delay, cdp, key, click, shot }) => {
    await wait(() => js('!!window.mvCtx&&document.readyState==="complete"'), 'app ready');
    // 带虚拟键码的按键（Esc 触发 <dialog> 的 cancel、Tab 移动焦点都要它）。
    const VK = { Enter: 13, Escape: 27, Tab: 9 };
    const press = async (k) => {
      for (const type of ['keyDown', 'keyUp'])
        await cdp('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: VK[k] });
    };
    // 打开确认框：结果记在 window.r（未回答时为 'pending'）。
    const ask = (text, opts = {}) =>
      js(
        `(()=>{window.r='pending';mvCtx.confirm(${JSON.stringify(text)},${JSON.stringify(opts)}).then(v=>window.r=v);})()`,
      );
    const state = () =>
      js(
        `(()=>{const d=document.getElementById('confirmBox');return {open:!!d?.open,modal:!!d?.matches(':modal'),focus:document.activeElement.className,r:window.r};})()`,
      );
    // 打开前的焦点：一个临时按钮，关闭后焦点应回到它。
    await js(
      `(()=>{const b=document.createElement('button');b.id='before';b.textContent='x';document.body.append(b);b.focus();})()`,
    );

    // 1. 普通确认：默认焦点在确认按钮（主要操作的样式），文字保留换行；Enter 确认。
    await ask('First line\nSecond line', { ok: 'Do it' });
    await wait(async () => (await state()).open, 'open');
    assert.deepEqual(await state(), { open: true, modal: true, focus: 'cf-ok primary', r: 'pending' });
    assert.deepEqual(
      await js(
        `(()=>{const d=confirmBox;return [d.querySelector('.cf-text').innerText,d.querySelector('.cf-ok').textContent,d.querySelector('.cf-cancel').textContent,d.getAttribute('role')];})()`,
      ),
      ['First line\nSecond line', 'Do it', 'Cancel', 'alertdialog'],
    );
    await shot('confirm-plain');
    await press('Enter');
    await wait(async () => (await state()).r === true, 'Enter confirms');
    assert.deepEqual(await state(), { open: false, modal: false, focus: '', r: true });
    assert.equal(await js('document.activeElement.id'), 'before', 'Focus returns to where it was');

    // 2. 危险操作：确认按钮用危险色、默认焦点在「取消」，此时 Enter 即取消；Esc 取消。
    await ask('Delete it?', { danger: true });
    await wait(async () => (await state()).open, 'open danger');
    assert.equal((await state()).focus, 'cf-cancel', 'Danger: focus starts on Cancel');
    assert.equal(
      await js(`confirmBox.querySelector('.cf-ok').className+'|'+confirmBox.querySelector('.cf-ok').textContent`),
      'cf-ok danger|OK',
    );
    await shot('confirm-danger');
    await press('Enter');
    await wait(async () => (await state()).r === false, 'Enter on Cancel cancels');
    await ask('Delete it?', { danger: true });
    await wait(async () => (await state()).open, 'open again');
    await press('Escape');
    await wait(async () => (await state()).r === false && !(await state()).open, 'Esc cancels');
    assert.equal(await js('document.activeElement.id'), 'before');
    // 危险操作也能用键盘确认：Tab 到确认按钮再 Enter。
    await ask('Delete it?', { danger: true });
    await wait(async () => (await state()).open, 'open for tab');
    await press('Tab');
    assert.equal((await state()).focus, 'cf-ok danger');
    await press('Enter');
    await wait(async () => (await state()).r === true, 'Enter on the confirm button confirms');

    // 3. 点遮罩取消；点「取消」「确认」按钮。
    await ask('Backdrop?');
    await wait(async () => (await state()).open, 'open for backdrop');
    await click(4, 4);
    await wait(async () => (await state()).r === false && !(await state()).open, 'A click on the backdrop cancels');
    await ask('Buttons?');
    await wait(async () => (await state()).open, 'open for buttons');
    const center = (sel) =>
      js(
        `(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
      );
    await click(...(await center('#confirmBox .cf-text')));
    await delay(100);
    assert.equal((await state()).r, 'pending', 'A click on the text does nothing');
    await click(...(await center('#confirmBox .cf-cancel')));
    await wait(async () => (await state()).r === false, 'Cancel button');
    await ask('Buttons?');
    await wait(async () => (await state()).open, 'open for ok');
    await click(...(await center('#confirmBox .cf-ok')));
    await wait(async () => (await state()).r === true, 'OK button');

    // 4. 长列表：在框内滚动，框不超出窗口。
    await ask('Books:\n' + Array.from({ length: 120 }, (_, i) => '· Book ' + i).join('\n'));
    await wait(async () => (await state()).open, 'open long');
    assert.deepEqual(
      await js(
        `(()=>{const t=confirmBox.querySelector('.cf-text'),r=confirmBox.getBoundingClientRect(),o=confirmBox.querySelector('.cf-ok').getBoundingClientRect();return [t.scrollHeight>t.clientHeight+100,r.top>=0&&r.bottom<=innerHeight,o.bottom<=r.bottom,t.scrollTop];})()`,
      ),
      [true, true, true, 0],
      'A long list scrolls inside the box; the buttons stay visible',
    );
    await shot('confirm-long');
    await press('Escape');
    await wait(async () => (await state()).r === false, 'closed long');

    // 5. 盖在别的对话框（设置）之上；打开时全局快捷键（B 打开书架）让路；取消后设置面板仍开着。
    await js('mvCtx.actions.settings()');
    await wait(() => js('settings.open'), 'settings');
    await js(`(()=>{const b=settings.querySelector('.set-foot button');b.focus();b.click();})()`);
    await wait(async () => (await state()).open, 'reset asks');
    assert.match(await js(`confirmBox.querySelector('.cf-text').textContent`), /^Restore all settings and the layout/);
    assert.equal(await js(`confirmBox.querySelector('.cf-ok').textContent`), 'Restore default settings');
    assert.equal(
      await js(
        `(()=>{const r=confirmBox.getBoundingClientRect();return !!document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest('#confirmBox');})()`,
      ),
      true,
      'The confirm box is above the settings dialog',
    );
    await key('b');
    await delay(150);
    assert.deepEqual(await js('[shelf.open,confirmBox.open]'), [false, true], 'Shortcuts yield while it is open');
    await press('Escape');
    await wait(async () => !(await state()).open, 'cancelled');
    await delay(150);
    assert.equal(await js('settings.open'), true, 'Esc closes only the confirm box');
    assert.equal(await js(`document.activeElement===settings.querySelector('.set-foot button')`), true);
    await js('settings.close()');

    // 6. 上一个还没回答又来一个：上一个按取消处理。
    await js(
      `(()=>{window.r1='pending';mvCtx.confirm('one').then(v=>window.r1=v);mvCtx.confirm('two').then(v=>window.r2=v);})()`,
    );
    await wait(() => js('window.r1===false'), 'the first one is cancelled');
    assert.equal(await js(`confirmBox.open+'|'+confirmBox.querySelector('.cf-text').textContent`), 'true|two');
    await press('Enter');
    await wait(() => js('window.r2===true'), 'the second one answered');
    return 'confirm box (modal over other dialogs, multi-line text that scrolls, Enter / Esc / backdrop / buttons, danger style and default focus, focus restored, shortcuts yield, a second request cancels the first)';
  },
);
