// 画中画窗口离线时也有样式：那个窗口的文档不受 Service Worker 控制，自己发出的请求直接走网络，服务器不在（离线、
// 本地服务器没开）时一张样式表都拿不到。所以样式表由主窗口取文本（它的请求经 Service Worker 的缓存）再注入画中画窗口，
// 那个文档自己不发任何请求；样式装好之前面板不显示（不闪出没有样式的内容）。
// 独立临时配置 + OPFS 测试数据；音频由 tests/media-fixtures.mjs 在测试页里现场生成，不使用任何真实文件。
import assert from 'node:assert/strict';
import { browserTest } from './harness.mjs';

let down = false; // 为真时服务器什么都不给（404），等同于离线
await browserTest(
  {
    name: 'deckstyles',
    media: true,
    autoplay: true,
    serve: () => {
      if (down) throw Error('offline');
    },
  },
  async ({ js, cdp, wait }) => {
    await wait(() => js('document.querySelector("#empty")?.hidden===false'), 'the empty state');
    await js(`(async()=>{const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle('Offline',{create:true});
      await mvMedia.write(dir,'01 song.wav',mvMedia.wav({seconds:9}));
      window.showDirectoryPicker=async()=>dir;document.querySelector('#empty [data-act="folder"]').click();await new Promise(r=>{const w=()=>addDialog.open?r():setTimeout(w,10);w();});addMany.click();})()`);
    await wait(() => js(`!!document.querySelector('#reader .page[data-name="01 song.wav"]')`), 'the book opens');
    // 页面由 Service Worker 接管（离线缓存已装好）之后，服务器下线。
    await wait(() => js('!!navigator.serviceWorker.controller'), 'the service worker controls the page');
    down = true;
    assert.equal(await js(`fetch('README.md',{cache:'reload'}).then(r=>r.status)`), 404, 'The server is gone');
    // 入口须在用户手势里调用。
    await cdp('Runtime.evaluate', {
      expression: `(()=>{const b=[...mvCtx.books.values()][0];mvCtx.deck.entry({book:b,page:b.pages[0],kind:'audio'});})()`,
      userGesture: true,
    });
    await wait(() => js('!!mvCtx.deck.window()'), 'the picture-in-picture window opens');
    const look =
      await js(`(()=>{const w=mvCtx.deck.window(),d=w.document,deck=d.querySelector('.deck'),cs=s=>w.getComputedStyle(d.querySelector(s));
      return {bg:cs('.deck').backgroundColor,display:cs('.deck').display,shown:cs('.deck').visibility,body:cs('.deck-body').position,play:cs('.deck-play').borderRadius,
        icon:cs('.deck-play .i').width,full:deck.getBoundingClientRect().height===w.innerHeight,
        rules:[...d.styleSheets].map(s=>s.cssRules.length),requests:w.performance.getEntriesByType('resource').length};})()`);
    assert.equal(look.bg, 'rgb(17, 18, 21)', 'The panel has the dark background');
    assert.deepEqual(
      [look.display, look.shown, look.body, look.play, look.full],
      ['flex', 'visible', 'relative', '50%', true],
      'The panel is laid out by its style sheets and shown',
    );
    assert.ok(parseFloat(look.icon) <= 24, 'Icons have their size: ' + look.icon);
    assert.ok(look.rules.length >= 12 && look.rules.every((n) => n > 0), 'Every style sheet has rules: ' + look.rules);
    assert.equal(look.requests, 0, 'The window itself requests nothing');
    await js('mvCtx.deck.close()');
    return 'the picture-in-picture window is fully styled with the server gone: style sheets come through the main window';
  },
);
