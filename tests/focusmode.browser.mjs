// 专注模式：常驻的书架书签栏没有悬停、没有键盘焦点时隐藏内容；键盘焦点进入栏内时显示（focus.mjs 标的 .kb），焦点离开后再隐藏。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

await browserTest({ name: 'focusmode', media: true }, async ({ js, wait, cdp }) => {
  await wait(() => js('!!window.mvCtx?.started'), 'the app starts');
  await js('mvCtx.actions.shelfmarks()');
  await wait(() => js('document.body.matches(".shelfmarks.focus-mode")'), 'the dock is pinned in focus mode');
  const opacity = () => js(`getComputedStyle(document.querySelector('#shelfmarks .sm-head')).opacity`),
    marked = () => js(`document.querySelector('#shelfmarks').classList.contains('kb')`);
  await wait(async () => (await opacity()) === '0', 'content hidden without hover or focus');
  assert.equal(await marked(), false);
  // 底色：内容隐藏的侧栏用底色 A（--side），阅读区是底色 B（--reader，比 A 亮一档）。
  const bg = (sel) => js(`getComputedStyle(document.querySelector('${sel}')).backgroundColor`);
  assert.equal(await bg('#shelfmarks .sm-dock, #shelfmarks.sm-dock'), 'rgb(17, 18, 21)', 'Hidden dock: background A');
  assert.equal(await bg('#reader'), 'rgb(23, 24, 28)', 'Reading area: background B');
  assert.equal(
    await js('getComputedStyle(document.documentElement).backgroundColor'),
    'rgb(17, 18, 21)',
    'Window: background A',
  );
  const tab = async () => {
    for (const type of ['rawKeyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  };
  let inside = false;
  for (let i = 0; i < 80 && !inside; i++) {
    await tab();
    inside = await js(`!!document.querySelector('#shelfmarks :focus-visible')`);
  }
  assert.ok(inside, 'Tab reaches the dock');
  await wait(marked, 'the dock is marked while keyboard focus is inside');
  await wait(async () => (await opacity()) === '1', 'content shown with keyboard focus inside');
  await js('document.activeElement.blur()');
  await wait(async () => !(await marked()), 'the mark is removed when focus leaves');
  await wait(async () => (await opacity()) === '0', 'content hidden again');
  return 'focus mode: background A for the hidden dock and the window, B for the reading area; the pinned dock hides its content, shows it while keyboard focus is inside and hides it again';
});
