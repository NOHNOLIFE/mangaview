// 浏览器测试的共用骨架（测试都用它，不复制启动代码）：临时配置目录、本地静态服务器（服务构建产物 build/，由 tests/run.mjs 先执行 npm run build:test；单个测试文件直接运行前自己先构建一次）、静音的无头浏览器（tests/chrome.mjs）、
// CDP 连接与常用工具，结束时检查页面没有抛出异常并清理。只用测试自己生成的临时数据（开发文档 {HiBako_H}/pwa/docs/rules/principles.md 的红线）。
// 两种用法：
// 1) browserTest（新测试用它，tests/smoke.browser.mjs 是最小的例子）：
//   import assert from 'node:assert/strict';
//   import { browserTest } from './harness.mjs';
//   await browserTest({ name: 'myfeature', media: true }, async ({ js, wait, tap, shot }) => {
//     await wait(() => js('...'), 'what we wait for');
//     assert.equal(await js('...'), 1);
//     return 'one line saying what was covered';   // 打印为 "PASS: …"
//   });
// 2) openBrowser（测试体写在顶层的文件用它）：
//   const t = await openBrowser({ name: 'myfeature', media: true });
//   const { js, wait } = t;
//   try {
//     …
//     t.pass('one line saying what was covered');   // 检查页面没有抛出异常，打印 "PASS: …"
//   } finally {
//     await t.close();
//   }
// 选项：name（临时目录前缀）；size（窗口 '宽,高'，默认 800,900）；autoplay（关掉浏览器的自动播放拦截，媒体测试用）；
//   media（注入 tests/media-fixtures.mjs 的 mvMedia）；lang（navigator.languages，默认 zh-CN）；
//   open（是否自动打开应用首页，默认 true）；serve(path, data) → data（改写服务器返回的文件，如模拟新版本；文件不存在时 data 为 null，返回内容就造出一个页面，如不运行应用的同源空白页）。lang 也可以是数组（多个首选语言）。
//   页面里总有 window.mvCtx（应用的 ctx，见 src/app.ts 末尾的测试钩子）与 mvClearQueue()。
// 工具：origin、port（浏览器的远程调试端口，要连播放器面板等别的页面目标时用）、cdp(method, params)、js(表达式)（awaitPromise，返回值）、wait(check, 说明, 时限毫秒 = 10000)（轮询到真值）、
//   delay(ms)、shot(name)（设了环境变量 MV_SHOTS=目录 时截图存进去）、click(x, y)、tap(选择器)（真实鼠标点击元素中心）、
//   move(x, y)、key(键, {code, shift})、errors（页面抛出的异常，结束时必须为空）、
//   settled()（等页面里的过渡 / 动画结束，样式快照前用）、dwell(t, 表达式, 动作)（边缘悬停弹出的停留时间，见下）、
//   reopen()（真正关闭当前标签页、在新标签页里继续，旧页面不会留在后退缓存里；重新装好初始化脚本，不自动打开首页）、
//   stopServer()（停掉静态服务器，之后的请求都连不上）。
// 素材缓存：服务器的 /__fixture/<键> 把页面里现场录制的视频存进 tests/.last/fixtures（见 media-fixtures.mjs 的 webm），
//   同样参数的素材只在第一次运行时按真实时间录制。
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launch } from './chrome.mjs';
import { MEDIA_FIXTURES, CTX_HOOK } from './media-fixtures.mjs';

const MIME = {
  ts: 'text/javascript', // mode=test 的产物保留 src/….ts 这个名字（vite.config.ts）
  mjs: 'text/javascript',
  js: 'text/javascript',
  html: 'text/html',
  webmanifest: 'application/manifest+json',
  png: 'image/png',
  css: 'text/css',
  json: 'application/json',
  svg: 'image/svg+xml',
};
const fixtures = new URL('./.last/fixtures/', import.meta.url);

// 自动回答自绘确认框（src/ui/confirm.ts 的 ctx.confirm）：在页面里执行它返回的代码（js(answerConfirm(true))），之后弹出的确认框
// 立即按 answer 确认 / 取消；不给 answer 时用页面里的 window.answer（可以随时改）。问过的文字依次记在 window.asked（每次调用清空）。
// 也可放进 Page.addScriptToEvaluateOnNewDocument，在页面脚本之前装好。
export const answerConfirm = (answer) =>
  `(()=>{window.asked=[];${answer === undefined ? '' : 'window.answer=' + !!answer + ';'}if(window.__mvAnswer)return;window.__mvAnswer=1;` +
  `const show=HTMLDialogElement.prototype.showModal;HTMLDialogElement.prototype.showModal=function(){show.call(this);if(this.id!=='confirmBox')return;` +
  `window.asked.push(this.querySelector('.cf-text').textContent);const a=window.answer;setTimeout(()=>this.querySelector(a?'.cf-ok':'.cf-cancel').click());};})()`;

// 轮询到真值；check 抛出也算还没好。时限按真实时间算（默认约 10 秒）。
// 环境变量 MV_SLOW=毫秒：把耗时超过它的等待（wait）和固定延时（delay）的合计打印出来，找测试里的慢处用。
const SLOW = Number(process.env.MV_SLOW) || 0;
let delayed = 0;
export async function wait(check, what = '', ms = 10000) {
  const t0 = Date.now(),
    until = t0 + ms;
  let last;
  for (;;) {
    try {
      last = await check();
      if (last) {
        if (SLOW && Date.now() - t0 > SLOW) console.error('[slow wait ' + (Date.now() - t0) + ' ms] ' + what);
        return last;
      }
    } catch (e) {
      last = e;
    }
    if (Date.now() > until) throw Error('Timed out: ' + what + ' ' + check + '; last: ' + last);
    await delay(25);
  }
}

// 素材缓存（/__fixture/<键>）：GET 取、PUT 存；写入先落临时文件再改名，并行的测试不会读到半个文件。
async function fixture(req, res, key) {
  if (!/^[\w.-]+$/.test(key)) throw Error();
  if (req.method === 'PUT') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    // 页面在上传途中被关掉时服务器只收到一部分（或一个空文件）：不完整的不存，否则缓存里留下坏文件，之后每次取到的都是残缺素材。
    if (!req.complete || !body.length || body.length !== Number(req.headers['content-length'] ?? body.length))
      throw Error('incomplete upload');
    await mkdir(fixtures, { recursive: true });
    const tmp = new URL(key + '.' + process.pid + '.tmp', fixtures);
    await writeFile(tmp, body);
    await rename(tmp, new URL(key, fixtures));
    res.writeHead(204);
    return res.end();
  }
  const data = await readFile(new URL(key, fixtures));
  if (!data.length) throw Error('empty fixture'); // 残留的空文件当作没有（页面会重新录制）
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(data);
}

export async function openBrowser({
  name = 'test',
  size = '800,900',
  autoplay = false,
  media = false,
  lang = 'zh-CN',
  open = true,
  serve = null,
} = {}) {
  const binary = process.argv[2];
  if (!binary) throw Error('Usage: node tests/<name>.browser.mjs <chrome-or-edge-executable>');
  await readFile(new URL('../build/index.html', import.meta.url)).catch(() => {
    throw Error('build/ not found: run npm run build:test first (tests/run.mjs does it for you)');
  });
  const profile = await mkdtemp(join(process.env.MV_TEST_TEMP || tmpdir(), 'mv-' + name + '-'));
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
      if (path.startsWith('__fixture/')) return await fixture(req, res, path.slice(10));
      if (!/^(?:[\w@-]+\/)*[\w.-]+$/.test(path)) throw Error();
      let data = await readFile(new URL('../build/' + path, import.meta.url)).catch(() => null);
      if (serve) data = (await serve(path, data)) ?? data;
      if (data === null) throw Error();
      res.writeHead(200, { 'Content-Type': MIME[path.split('.').pop()] ?? 'text/html', 'Cache-Control': 'no-cache' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + server.address().port + '/';
  const chrome = launch(binary, profile, { size, autoplay });
  let ws,
    id = 0;
  const pending = new Map(),
    errors = [];
  async function close() {
    if (SLOW) console.error('[fixed delays in total ' + delayed + ' ms]');
    if (ws?.readyState === 1) {
      ws.send(JSON.stringify({ id: ++id, method: 'Browser.close' }));
      ws.close();
    }
    server.close();
    for (let i = 0; i < 30 && chrome.exitCode === null; i++) await delay(100);
    if (chrome.exitCode === null) chrome.kill();
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  }
  try {
    // 浏览器先建出 DevToolsActivePort 再写内容：读到的端口不是数字（文件还没写完）就接着等，页面列表同样等到有页面为止。
    const port = await wait(async () => {
      const p = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0].trim();
      return /^\d+$/.test(p) && p;
    }, 'browser start');
    let target = await wait(
      async () =>
        (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find((t) => t.type === 'page'),
      'the first page',
    );
    const attach = async (page) => {
      ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((r) => ws.addEventListener('open', r, { once: true }));
      ws.onmessage = ({ data }) => {
        const m = JSON.parse(data);
        if (m.id) {
          const p = pending.get(m.id);
          pending.delete(m.id);
          if (m.error) p.reject(Error(m.error.message));
          else p.resolve(m.result);
        }
        if (m.method === 'Runtime.exceptionThrown')
          errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      };
    };
    await attach(target);
    const cdp = (method, params = {}) =>
      new Promise((resolve, reject) => {
        pending.set(++id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    const js = async (expression) => {
      const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const shot = async (file) => {
      if (!process.env.MV_SHOTS) return;
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(process.env.MV_SHOTS, file + '.png'), Buffer.from(data, 'base64'));
    };
    const move = (x, y) => cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    const click = async (x, y) => {
      await move(x, y);
      for (const type of ['mousePressed', 'mouseReleased'])
        await cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, x, y });
    };
    const tap = async (sel) => {
      const [x, y] = await js(
        `(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];})()`,
      );
      await click(x, y);
    };
    const key = async (k, { code = k.length === 1 ? 'Key' + k.toUpperCase() : k, shift = false } = {}) => {
      const p = { key: k, code, modifiers: shift ? 8 : 0 };
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...p, text: k.length === 1 ? k : undefined });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
    };
    const setup = async () => {
      await cdp('Runtime.enable');
      await cdp('Page.enable');
      // 排查并行时偶发的时序失败：MV_THROTTLE=4 让页面的主线程慢 4 倍，在没有负载的机器上也能复现。
      if (Number(process.env.MV_THROTTLE) > 1)
        await cdp('Emulation.setCPUThrottlingRate', { rate: Number(process.env.MV_THROTTLE) });
      await cdp('Page.addScriptToEvaluateOnNewDocument', {
        source:
          `Object.defineProperty(navigator,'languages',{value:${JSON.stringify([].concat(lang))}});` +
          // 测试构建一个模块一个文件，资源条目会超过默认的 250 条缓冲，放大它，免得 performance.getEntriesByType('resource') 丢条目。
          `performance.setResourceTimingBufferSize(2000);` +
          // __hover(卡片)：测试里让书架卡片进入悬停（按钮层按需建，没悬停过的卡片没有按钮）；返回这张卡片。
          `window.__hover=c=>{c.scrollIntoView({block:'nearest'});const p=c.querySelector('.pick')||c,r=c.getBoundingClientRect();p.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse',screenX:Math.random()*1e4,screenY:Math.random()*1e4,clientX:r.left+6,clientY:r.bottom-30}));return c};` +
          CTX_HOOK,
      });
      if (media) await cdp('Page.addScriptToEvaluateOnNewDocument', { source: MEDIA_FIXTURES });
    };
    await setup();
    if (open) {
      await cdp('Page.navigate', { url: origin });
      await wait(() => js('document.readyState==="complete"&&!!document.querySelector("#reader")'), 'the app loads');
    }
    const pass = (said) => {
      assert.deepEqual(errors, [], 'No uncaught errors in the page');
      console.log('PASS: ' + (said || name));
    };
    const reopen = async () => {
      const list = async () => (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      const old = target.id,
        oldSocket = ws;
      const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
      target = await wait(async () => (await list()).find((x) => x.id === targetId), 'the new tab');
      await attach(target);
      // 经新标签页的连接关掉旧的：让旧页面关掉它自己时，连接可能先于回复断开，这条命令就永远等不到结果。
      await cdp('Target.closeTarget', { targetId: old });
      oldSocket.close();
      await wait(async () => !(await list()).some((x) => x.id === old), 'the old tab closes');
      // 旧页面作为 Service Worker 的客户端要等渲染进程拆除后才释放，等待中的新版本才能接管；立刻导航会被旧版本接走（构建产物文件多时更慢）。
      await delay(500);
      await setup();
    };
    // 过渡 / 动画结束（页面里没有在跑的有限动画）：样式快照前用它，不用固定的 delay(300)——机器忙时过渡会拖长，取到的是中间值。
    const settled = async () => {
      await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      await wait(
        () =>
          js(
            "document.getAnimations().every(a=>a.playState!=='running'||a.effect?.getComputedTiming().iterations===Infinity)",
          ),
        'animations and transitions finish',
      );
    };
    const delayLogged = (ms) => ((delayed += ms), delay(ms));
    // 停掉静态服务器（之后的请求都连不上）：模拟本地运行时服务没开。
    const stopServer = () => {
      server.close();
      server.closeAllConnections();
    };
    return {
      stopServer,
      origin,
      port,
      cdp,
      js,
      wait,
      delay: delayLogged,
      shot,
      move,
      click,
      tap,
      key,
      errors,
      pass,
      reopen,
      close,
      settled,
    };
  } catch (e) {
    await close();
    throw e;
  }
}

// 悬停停留（边缘弹出的栏要停留一会儿才出现，快速划过不弹）：act() 做出指针动作，之后等 shown（页面里的布尔表达式）成立，
// 返回「最后一次指针移动 → 面板出现」的毫秒数。页面里用 MutationObserver 在变化当下记时，不靠「过了 40 ms 还没出现」的固定延时断言：
// 机器忙时那 40 ms 早已过去，面板正常地出现了。用法：assert.ok((await dwell(t, '!bar.hidden', () => move(400, 2))) >= 40)。
export async function dwell({ js, wait }, shown, act) {
  await js(`(()=>{window.__dwell={move:0,at:0};
    if(!window.__dwellOn){window.__dwellOn=1;addEventListener('pointermove',()=>{if(!__dwell.at)__dwell.move=performance.now();},true);}
    const check=()=>{if(!__dwell.at&&(${shown}))__dwell.at=performance.now();};
    new MutationObserver(check).observe(document.documentElement,{attributes:true,subtree:true,childList:true});})()`);
  await act();
  await wait(() => js('__dwell.at'), 'the panel appears: ' + shown);
  return js('__dwell.at-__dwell.move');
}

export async function browserTest(options, body) {
  const t = await openBrowser(options);
  try {
    t.pass(await body(t));
  } finally {
    await t.close();
  }
}
