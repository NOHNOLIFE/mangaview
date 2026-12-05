// 压力测试：书库规模。合成数千到上万本书（每本数百页、带封面缩略图，部分带书签缩略图、标签、阅读位置，分布在书架 / 书库），
// 量启动、书架、书架书签栏、全屏书架书签与日常操作在大书库下的耗时、帧间隔、DOM 节点数与内存，核对开发文档 {HiBako_H}/pwa/docs/rules/data-perf.md 的性能要求有没有兑现。
// 只用测试自己生成的临时数据（开发文档 {HiBako_H}/pwa/docs/rules/principles.md 的红线）：harness 的临时浏览器配置 + OPFS 里现场生成的文件夹 + 直接写进 IndexedDB 的合成记录。
// 造数据：OPFS 里建 dirs 个文件夹（L0…，各 pages 张 600×900 的 WebP，同一个 Blob），经真实界面（桩掉 showDirectoryPicker）导入 L0，
//   等封面与指纹生成后以它为模板克隆出 books 本书写进库：书名各不相同（中文词 + 英文词 + 序号），第 i 本的源指向 L(i % dirs)，
//   页表与文件夹里的文件名一致（自动检查不会改写页表），fp 与封面缩略图（`${id}:cover`，64 张不同的小图轮流用）照 covercache.ts / card.ts 的读法构造；
//   每 3 本一本在书架、其余在书库，每 4 本一本带 1–3 个标签，每 3 本一本有阅读位置；marked 本均匀分布的书各有 marks 个书签（带缩略图）。
// 量的项（每项一行，结束时打印成 markdown 表）：
//   1. 造数据各阶段用时、IndexedDB 占用（navigator.storage.estimate）；
//   2. 启动（autoCheck 关 / 开）：导航到 ctx.started、单独的 storage().books.getAll() 与 probeAll、启动后 8 秒内（后台封面扫描）的帧间隔，
//      autoCheck 开时全部检查跑完的用时与期间的帧间隔（另量列一个文件夹的原生耗时与 listDir 的耗时，区分浏览器与应用的开销）；
//   3. 启动后的 JS 堆、DOM 节点数、进程内存；
//   4. 书架：打开（B 键）到卡片出现、可见封面加载完；页签切换；整个列表从头滚到尾；三种显示模式；搜索框逐字输入；DOM 节点数；
//   5. 滚完整个书架后堆与进程内存的增量、经 ctx.getThumb 取过的不同键数与 reader/thumbs.ts 会话缓存的实际条目数、字节数（按字节封顶），
//      以及清掉这个缓存（forget('')，释放对象 URL）之后的进程内存，看增量是不是被缓存钉住；
//   6. 书架书签栏（#shelfmarks）的构建、滚动、节点数；全屏书架书签（C 键）的打开、滚动、逐字搜索；
//   7. 日常操作：上一本 / 下一本（Shift+S / Shift+W，书签栏关 / 开）、添加书签（右键面板的按钮，书签栏关 / 开）、ctx.persist 一本书、
//      删除一本书（阅读区 Delete、书架卡片上 Delete）、整理顺序（按名称）及其后续的后台任务。
// 参数（--键=值）：books（书的数量，默认 5000）、pages（每本页数，默认 200）、marked（有书签的书的数量，默认 1000）、
//   marks（每本的书签数，默认 20）、dirs（OPFS 文件夹数，默认 10）、steps（一次滚动最多多少帧，默认 900）、
//   check（autoCheck 开时最多等全部检查多少秒，默认 270：OPFS 列一个 200 项的文件夹约 50ms，上万本跑不完时按已列的文件夹数折算，再重新载入停掉它）、
//   size（窗口 '宽,高'，默认 1400,900）、out（另存结果 JSON 的路径）。
// 运行：node tests/stress/library.mjs "<浏览器路径>" --books=5000
//   小规模试跑：node tests/stress/library.mjs "<浏览器路径>" --books=300 --pages=50 --marked=60 --marks=5
import { stress, num } from './util.mjs';

const N = Math.max(10, num('books', 5000)),
  P = Math.max(10, num('pages', 200)),
  MARKED = Math.min(num('marked', 1000), N),
  MARKS = Math.min(num('marks', 20), P),
  DIRS = Math.max(1, num('dirs', 10)),
  STEPS = Math.max(50, num('steps', 900)),
  CHECK = Math.max(10, num('check', 270));

// ---- 页面里运行的函数（经 toString 送进页面，不在 Node 里执行）
// 页面工具：等一帧、轮询、按键（派发到阅读区，经 window 的 keydown 分派），以及 ctx.getThumb 的计数（不改行为）。
async function helpers() {
  while (!window.mvCtx?.started) await new Promise((r) => setTimeout(r, 20));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  async function until(fn, ms = 600000) {
    const end = performance.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (performance.now() > end) throw Error('page until timed out: ' + fn);
      await sleep(16);
    }
  }
  function press(key, { shift = false, target = document.getElementById('reader') } = {}) {
    const code = key.length === 1 ? 'Key' + key.toUpperCase() : key,
      init = { key, code, shiftKey: shift, bubbles: true, cancelable: true };
    target.dispatchEvent(new KeyboardEvent('keydown', init));
    target.dispatchEvent(new KeyboardEvent('keyup', init));
  }
  const ctx = window.mvCtx;
  if (!ctx.__stress) {
    const orig = ctx.getThumb,
      seen = new Set();
    let calls = 0,
      done = 0,
      booksEv = 0;
    ctx.getThumb = async (k) => {
      calls++;
      try {
        const r = await orig(k);
        if (r) seen.add(k);
        return r;
      } finally {
        done++;
      }
    };
    ctx.on('books', () => booksEv++);
    ctx.__stress = { thumbs: () => ({ calls, done, keys: seen.size }), books: () => booksEv };
  }
  const visibleCards = () => {
    const box = document.getElementById('books').getBoundingClientRect();
    return [...document.querySelectorAll('#books .book')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.bottom > box.top && r.top < box.bottom;
    });
  };
  async function scrollAll(el, max) {
    el.scrollTop = 0;
    await frame();
    const range = el.scrollHeight - el.clientHeight,
      step = Math.max(400, Math.ceil(range / max)),
      steps = Math.ceil(range / step) + 2;
    const f = await mvStress.scroll(el, { steps, step });
    return { ...f, range, step, steps, end: el.scrollTop + el.clientHeight >= el.scrollHeight - 2 };
  }
  // 逐字输入（每个字一次 input 事件，同真实键入）：每一下的帧统计与之后 probe() 的值，最后清空。
  async function typeInto(input, word, probe) {
    const each = [],
      seen = [];
    for (let k = 1; k <= word.length; k++) {
      each.push(
        await mvStress.frames(async () => {
          input.value = word.slice(0, k);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          await frame();
        }),
      );
      seen.push(probe());
    }
    const clear = await mvStress.frames(async () => {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await frame();
    });
    return { each, seen, clear, after: probe() };
  }
  window.H = { sleep, frame, until, press, visibleCards, scrollAll, typeInto };
  return true;
}

async function makeDirs(dirs, pages) {
  const root = await navigator.storage.getDirectory(),
    blob = await mvStress.picture(600, 900, 1),
    names = Array.from({ length: pages }, (_, j) => 'p' + String(j + 1).padStart(4, '0') + '.webp');
  for (let d = 0; d < dirs; d++) {
    const dir = await root.getDirectoryHandle('L' + d, { create: true });
    for (let j = 0; j < pages; j += 25)
      await Promise.all(
        names.slice(j, j + 25).map(async (n) => {
          const w = await (await dir.getFileHandle(n, { create: true })).createWritable();
          await w.write(blob);
          await w.close();
        }),
      );
  }
  return { fileKB: Math.round(blob.size / 1024) };
}

// 经真实界面导入 L0（桩掉系统选择框），之后以它为模板。
async function importFirst() {
  const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('L0');
  window.showDirectoryPicker = async () => d;
  document.querySelector('#bar [data-act="folder"]').click();
  await H.until(() => addDialog.open, 20000);
  addMany.click();
  const { storage } = await import('./src/core/store.ts');
  return H.until(async () => {
    const z = (await storage().books.getAll()).find((b) => b.title === 'L0');
    return z?.fp?.thumb && z.fp.cover?.hash && z.pages.length ? z.pages.length : 0;
  }, 120000);
}

async function generate(o) {
  const { storage } = await import('./src/core/store.ts'),
    root = await navigator.storage.getDirectory(),
    dirs = [];
  for (let d = 0; d < o.dirs; d++) dirs.push(await root.getDirectoryHandle('L' + d));
  const z = (await storage().books.getAll()).find((b) => b.title === 'L0'),
    t = {};
  let t0 = performance.now();
  const covers = [],
    shots = [];
  for (let i = 0; i < 64; i++) covers.push(await mvStress.picture(240, 360, i));
  for (let i = 0; i < 64; i++) shots.push(await mvStress.picture(320, 206, 500 + i));
  t.pictures = Math.round(performance.now() - t0);
  const coverKB = covers.reduce((n, b) => n + b.size, 0) / covers.length / 1024,
    shotKB = shots.reduce((n, b) => n + b.size, 0) / shots.length / 1024;
  const A = ['幻想', '星海', '旅人', '黄昏', '龙骑', '少女', '机甲', '魔导', '侦探', '剑客', '雪国', '花火', '迷宫'],
    B = ['Moon', 'River', 'Storm', 'Garden', 'Echo', 'Silver', 'Night', 'Harbor', 'Crown', 'Forest', 'Glass'],
    TAGS = Array.from({ length: 40 }, (_, i) => '标签' + String(i + 1).padStart(2, '0'));
  const { dir: _d, ...src0 } = z.sources[0],
    { sources: _s, pages: _p, bookmarks: _b, ...rest } = z,
    base = structuredClone(rest),
    pages = z.pages.map((p) => ({ name: p.name, w: 600, h: 900 })),
    now = Date.now();
  let bookMs = 0,
    thumbMs = 0,
    marked = 0,
    recBytes = 0;
  const posKeys = [];
  for (let s = 0; s < o.books; s += 500) {
    const recs = [],
      th = [];
    for (let i = s; i < Math.min(o.books, s + 500); i++) {
      const id = 'sb' + String(i).padStart(5, '0'),
        title = A[i % A.length] + B[Math.floor(i / A.length) % B.length] + ' 第' + (i + 1) + '卷',
        b = {
          ...structuredClone(base),
          id,
          title,
          name: null,
          added: now - (o.books - i) * 60000,
          place: i % 3 === 0 ? 'shelf' : 'library',
          tags: i % 4 === 0 ? TAGS.slice(i % 37, (i % 37) + 1 + (i % 3)) : [],
          sources: [{ ...structuredClone(src0), title, dir: dirs[i % o.dirs] }],
          pages: pages.map((p) => ({ ...p })),
          bookmarks: [],
          coverRatio: 1.5,
        };
      delete b.rank;
      delete b.folderTime;
      if ((i * o.marked) % o.books < o.marked) {
        marked++;
        for (let k = 0; k < o.marks; k++) {
          const mid = id + 'm' + k;
          b.bookmarks.push({
            id: mid,
            page: pages[Math.floor(((k + 0.5) * pages.length) / o.marks)].name,
            f: 0.4,
            created: now - k,
          });
          th.push({ key: id + ':bm:' + mid, value: { blob: shots[(i + k) % 64], w: 320, h: 206 } });
        }
      }
      th.push({ key: id + ':cover', value: { blob: covers[i % 64], w: 240, h: 360 } });
      if (i % 3 === 1) posKeys.push([id, pages[Math.floor(pages.length * 0.37)].name]);
      if (i === s)
        recBytes +=
          JSON.stringify({ ...b, sources: [{ ...b.sources[0], dir: null }] }).length * Math.min(500, o.books - s);
      recs.push(b);
    }
    t0 = performance.now();
    await mvStress.putAll('books', recs, 250);
    bookMs += performance.now() - t0;
    t0 = performance.now();
    await mvStress.putAll('thumbs', th, 500);
    thumbMs += performance.now() - t0;
  }
  for (const [id, name] of posKeys) localStorage.setItem('mv2:pos:' + id, JSON.stringify({ name, f: 0.2 }));
  const mid = Math.floor(o.books / 2);
  let last = 'sb' + String(mid).padStart(5, '0');
  for (let i = mid; i < o.books; i++)
    if ((i * o.marked) % o.books < o.marked) {
      last = 'sb' + String(i).padStart(5, '0');
      break;
    }
  localStorage.setItem('mv2:last', JSON.stringify(last));
  localStorage.setItem('mv2:shelfView', JSON.stringify('all'));
  localStorage.setItem('mv2:autoCheck', 'false');
  const est = await navigator.storage.estimate();
  return {
    bookMs: Math.round(bookMs),
    thumbMs: Math.round(thumbMs),
    pictures: t.pictures,
    marked,
    coverKB: Math.round(coverKB * 10) / 10,
    shotKB: Math.round(shotKB * 10) / 10,
    recMB: Math.round((recBytes / 1048576) * 10) / 10,
    usageMB: Math.round((est.usage / 1048576) * 10) / 10,
    idbMB: est.usageDetails?.indexedDB != null ? Math.round((est.usageDetails.indexedDB / 1048576) * 10) / 10 : null,
    opfsMB: est.usageDetails?.fileSystem != null ? Math.round((est.usageDetails.fileSystem / 1048576) * 10) / 10 : null,
    last,
  };
}

async function loadCosts() {
  const { storage } = await import('./src/core/store.ts'),
    { probeAll } = await import('./src/core/status.ts'),
    { readingList } = await import('./src/reader/session.ts'),
    med = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const getAll = [],
    probe = [],
    list = [];
  let n = 0;
  for (let k = 0; k < 3; k++) {
    let t = performance.now();
    n = (await storage().books.getAll()).length;
    getAll.push(performance.now() - t);
    t = performance.now();
    await probeAll([...mvCtx.books.values()]);
    probe.push(performance.now() - t);
    t = performance.now();
    readingList();
    list.push(performance.now() - t);
  }
  return { n, getAll: Math.round(med(getAll)), probe: Math.round(med(probe)), list: Math.round(med(list) * 10) / 10 };
}

// 列一个文件夹（P 项）：原生 for await 与应用的 listDir（每一项都经 timed 限时），区分浏览器与应用的开销。
async function listCost() {
  const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('L1'),
    { listDir } = await import('./src/core/scan.ts');
  let t = performance.now(),
    n = 0;
  for await (const e of d.values()) if (e) n++;
  const raw = performance.now() - t;
  t = performance.now();
  await listDir(d, false);
  return { n, raw: Math.round(raw), app: Math.round(performance.now() - t) };
}
// 列目录计数（全部检查的进度）：在页面载入前注入，只数调用次数，不改行为。
const COUNT_LISTS = `(()=>{const v=FileSystemDirectoryHandle.prototype.values;window.__listed=0;FileSystemDirectoryHandle.prototype.values=function(...a){window.__listed++;return v.apply(this,a);};})();`;

// autoCheck 开：从现在等到刷新按钮的 .busy 消失（全部检查跑完），返回完成时刻（页面时间）与页表被改写的书数（应为 0）。
async function waitRefresh(P, capMs) {
  const f = await mvStress.frames(async () => {
    const end = performance.now() + capMs;
    while (document.querySelector('[data-act="refresh"].busy') && performance.now() < end) await H.sleep(50);
    return {
      at: Math.round(performance.now()),
      done: !document.querySelector('[data-act="refresh"].busy'),
      listed: window.__listed ?? null,
    };
  });
  let changed = 0;
  for (const b of mvCtx.books.values()) if (b.id.startsWith('sb') && b.pages.length !== P) changed++;
  return { ...f, changed };
}

async function openShelf() {
  const f = await mvStress.frames(async () => {
    H.press('b');
    await H.until(() => document.querySelector('#books .book'));
  });
  const t0 = performance.now();
  let covers = -1;
  try {
    await H.until(() => {
      const v = H.visibleCards();
      return v.length && v.every((el) => el.querySelector('.cover img')?.complete || el.querySelector('.text-cover'));
    }, 30000);
    covers = Math.round(f.ms + performance.now() - t0);
  } catch {}
  return { ...f, covers, cards: document.querySelectorAll('#books .book').length };
}

async function tabs() {
  const out = {};
  for (const v of ['shelf', 'library', 'all']) {
    const tab = document.querySelector('#views [data-view="' + v + '"]');
    out[v] = await mvStress.frames(async () => {
      tab.click();
      await H.frame();
    });
    out[v].count = tab.querySelector('.count').textContent;
  }
  return out;
}

async function scrollShelf(max) {
  const s = await H.scrollAll(document.getElementById('books'), max);
  await H.sleep(2500); // 等滚动途中触发的封面读取完成
  return { ...s, cards: document.querySelectorAll('#books .book').length, thumbs: mvCtx.__stress.thumbs() };
}

async function dropCoverCache() {
  const { forget } = await import('./src/reader/thumbs.ts');
  forget('');
  await H.sleep(2000);
  return true;
}

async function modes() {
  const btn = document.getElementById('layoutBtn'),
    el = document.getElementById('books'),
    out = [];
  for (let k = 0; k < 3; k++) {
    el.scrollTop = el.scrollHeight / 2;
    await H.frame();
    const f = await mvStress.frames(async () => {
      btn.click();
      await H.frame();
    });
    const s = await mvStress.scroll(el, { steps: 120, step: 300 });
    out.push({ mode: btn.dataset.mode, f, s, cards: document.querySelectorAll('#books .book').length });
  }
  return out;
}

async function shelfSearch(word) {
  return H.typeInto(document.getElementById('query'), word, () => document.getElementById('shelfCount').textContent);
}

async function dockBuild(max) {
  const btn = document.querySelector('#bar [data-act="shelfmarks"]'),
    before = mvCtx.__stress.thumbs();
  const f = await mvStress.frames(async () => {
    btn.click();
    await H.frame();
  });
  // 构建后每一项的缩略图读取（ctx.getThumb）全部返回、图片设好为止，期间的帧间隔另记。
  const settled = await mvStress.frames(async () => {
    await H.until(() => {
      const x = mvCtx.__stress.thumbs();
      return x.done === x.calls;
    }, 120000);
    await H.frame();
  });
  const list = document.querySelector('#shelfmarks .sm-list'),
    groups = document.querySelectorAll('#shelfmarks .sm-book').length,
    items = document.querySelectorAll('#shelfmarks .bm-item').length,
    imgs = document.querySelectorAll('#shelfmarks img[src]').length,
    count = document.querySelector('#shelfmarks .sm-head .count').textContent,
    after = mvCtx.__stress.thumbs();
  const s = await H.scrollAll(list, max);
  return { f, settled, groups, items, imgs, count, thumbCalls: after.calls - before.calls, keys: after.keys, s };
}
const toggleDock = async () => {
  const f = await mvStress.frames(async () => {
    document.querySelector('#bar [data-act="shelfmarks"]').click();
    await H.frame();
  });
  return { ...f, pinned: document.body.classList.contains('shelfmarks') };
};

async function overviewMarks(word, max) {
  const reader = document.getElementById('reader');
  reader.focus();
  const f = await mvStress.frames(async () => {
    H.press('c');
    await H.until(() => shelfOverview.open);
    await H.frame();
  });
  // 列表只建可见范围（2.2.6 起）：结果数取位置文字里的总数（书签数），另记文档里的格子数。
  const results = () => +(/\/\s*(\d+)/.exec(shelfOverview.querySelector('.ov-pos').textContent)?.[1] ?? 0);
  const sections = shelfOverview.querySelectorAll('.ov-sec').length,
    items = shelfOverview.querySelectorAll('.ov-item').length,
    total = results(),
    sc = shelfOverview.querySelector('.ov-scroll') || shelfOverview.querySelector('[class*=scroll]');
  const s = await H.scrollAll(sc, max);
  const r = await H.typeInto(shelfOverview.querySelector('.ov-find input'), word, results);
  return { f, sections, items, total, s, ...r };
}

// 上一本 / 下一本：Shift+S / Shift+W，到当前书换掉并画完一帧。
async function stepBooks(n) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const was = mvCtx.current;
    out.push(
      await mvStress.frames(async () => {
        H.press(k % 2 ? 'W' : 'S', { shift: true });
        await H.until(() => mvCtx.current !== was, 30000);
        await H.frame();
      }),
    );
  }
  return out;
}

// 添加书签：滚到两个书签之间，右键打开书签面板，点「添加书签」，到记录写进库（含保存）。
async function addMark(at) {
  const { storage } = await import('./src/core/store.ts'),
    b = mvCtx.current,
    n = b.bookmarks.length,
    main = document.getElementById('reader');
  mvCtx.view.jump({ i: at, f: 0.5 });
  await H.frame();
  await H.sleep(300);
  const r = main.getBoundingClientRect(),
    x = r.left + r.width / 2,
    y = r.top + r.height / 2;
  const open = await mvStress.frames(async () => {
    main.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }),
    );
    await H.frame();
  });
  const add = await mvStress.frames(async () => {
    document.querySelector('.bm-panel .bm-add:not(.bm-range)').click();
    await H.until(
      async () => b.bookmarks.length === n + 1 && (await storage().books.get(b.id))?.bookmarks.length === n + 1,
      30000,
    );
    await H.frame();
  });
  const after = await mvStress.frames(() => H.sleep(1500)); // 截取书签缩略图与界面更新
  document.querySelector('.bm-panel').hidden = true;
  return { open, add, after, marks: b.bookmarks.length };
}

async function persistCost(n) {
  const b = mvCtx.current,
    ms = [];
  for (let k = 0; k < n; k++) {
    const t = performance.now();
    await mvCtx.persist(b);
    ms.push(performance.now() - t);
  }
  ms.sort((x, y) => x - y);
  return { med: Math.round(ms[Math.floor(n / 2)] * 10) / 10, max: Math.round(ms[n - 1] * 10) / 10 };
}

// 阅读区 Delete 删除当前书（确认框桩为同意）：到切到下一本、记录与缩略图删完。
async function deleteCurrent() {
  const { storage } = await import('./src/core/store.ts'),
    b = mvCtx.current,
    size = mvCtx.books.size;
  window.confirm = () => true;
  document.getElementById('reader').focus();
  const f = await mvStress.frames(async () => {
    H.press('Delete');
    await H.until(async () => mvCtx.current && mvCtx.current !== b && !(await storage().books.get(b.id)), 30000);
    await H.until(
      async () => !(await storage().thumbs.getAllKeys()).filter((k) => k.startsWith(b.id + ':')).length,
      30000,
    );
    await H.frame();
  });
  const after = await mvStress.frames(() => H.sleep(2000));
  return { f, after, gone: size - mvCtx.books.size };
}
// 书架里选中的卡片上按 Delete：到卡片移除、列表重画完。
async function deleteCard() {
  const { storage } = await import('./src/core/store.ts');
  window.confirm = () => true;
  const el = document.querySelector('#books .book.active') || H.visibleCards()[0],
    id = el.dataset.id;
  const f = await mvStress.frames(async () => {
    el._pick.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', bubbles: true, cancelable: true }),
    );
    await H.until(async () => !el.isConnected && !(await storage().books.get(id)), 30000);
    await H.frame();
  });
  const after = await mvStress.frames(() => H.sleep(2000));
  return { f, after };
}

// 整理顺序（按名称正序）：打开排序菜单点一项，到 'books' 事件（全部位次保存完）；之后 4 秒的后台任务另记。
async function arrangeByName() {
  const n0 = mvCtx.__stress.books(),
    btn = document.getElementById('sortBtn');
  const menu = await mvStress.frames(async () => {
    btn.click();
    await H.until(() => sortPop.matches(':popover-open'));
    await H.frame();
  });
  const first = document.querySelector('#books .book')?.dataset.id;
  const f = await mvStress.frames(async () => {
    sortPop.querySelector('[data-sort="nameAsc"]').click();
    await H.until(() => mvCtx.__stress.books() > n0);
    await H.frame();
  });
  const after = await mvStress.frames(() => H.sleep(4000));
  return { menu, f, after, moved: document.querySelector('#books .book')?.dataset.id !== first };
}

// ---- Node 一侧
const fr = (f) =>
  'p50 ' +
  f.p50 +
  ' / p95 ' +
  f.p95 +
  ' / max ' +
  f.max +
  ' ms，>50ms ' +
  f.over50 +
  ' 帧，长任务 ' +
  f.longTasks +
  '（最长 ' +
  f.longMax +
  ' ms），共 ' +
  f.frames +
  ' 帧';
const runIn =
  (js) =>
  (fn, ...a) =>
    js('(' + fn + ')(...' + JSON.stringify(a) + ')');

await stress('library', async ({ js, cdp, startup, heap, procMem, row }) => {
  const run = runIn(js),
    scale = N + ' 本 × ' + P + ' 页，' + MARKED + ' 本 × ' + MARKS + ' 个书签';
  const mem = async (scene, metric, note = '') => {
    const h = await heap(),
      p = await procMem();
    row(scene, metric + '：JS 堆', h.heapMB, 'MB', note);
    row(
      scene,
      metric + '：DOM 节点（含已摘下仍被引用的）',
      h.nodes,
      '个',
      '文档里 ' + (await js("document.getElementsByTagName('*').length")) + (note ? '；' + note : ''),
    );
    if (p)
      row(scene, metric + '：进程内存（私有 / 工作集）', p.privateMB + ' / ' + p.workingMB, 'MB', p.procs + ' 个进程');
    return { h, p };
  };
  const frameRow = (scene, metric, f, note = '') => row(scene, metric, f.ms, 'ms', fr(f) + (note ? '；' + note : ''));

  // 1. 造数据
  let t = Date.now();
  await run(helpers);
  const files = await run(makeDirs, DIRS, P);
  row('造数据', 'OPFS 文件夹', Date.now() - t, 'ms', DIRS + ' 个 × ' + P + ' 张，每张 ' + files.fileKB + ' KB');
  t = Date.now();
  await run(importFirst);
  row('造数据', '经界面导入模板书（含封面、指纹生成）', Date.now() - t, 'ms');
  t = Date.now();
  const g = await run(generate, { books: N, marks: MARKS, marked: MARKED, dirs: DIRS });
  row('造数据', '合成记录与缩略图', Date.now() - t, 'ms', scale);
  row('造数据', '写书目记录（putAll books）', g.bookMs, 'ms', '记录约 ' + g.recMB + ' MB（JSON 估算，不含句柄）');
  row(
    '造数据',
    '写缩略图（putAll thumbs）',
    g.thumbMs,
    'ms',
    N + ' 张封面（平均 ' + g.coverKB + ' KB）+ ' + g.marked * MARKS + ' 张书签图（平均 ' + g.shotKB + ' KB）',
  );
  row('造数据', '存储占用（estimate）', g.usageMB, 'MB', 'IndexedDB ' + g.idbMB + ' MB，OPFS ' + g.opfsMB + ' MB');

  // 2. 启动：autoCheck 关
  for (const k of [1, 2]) {
    const s = await startup();
    await run(helpers);
    row('启动', 'autoCheck 关：导航 → ctx.started（第 ' + k + ' 次）', s.started, 'ms', scale);
    if (k === 1) {
      const bg = await js('mvStress.frames(()=>new Promise(r=>setTimeout(r,8000)))');
      frameRow('启动', '启动后 8 秒（后台封面 / 大小扫描）', bg);
    }
  }
  const lc = await run(loadCosts);
  row('启动', 'storage().books.getAll()', lc.getAll, 'ms', lc.n + ' 条，3 次取中位数');
  row('启动', 'probeAll（全部书的句柄探测）', lc.probe, 'ms', '3 次取中位数');
  row('启动', 'readingList()（切书、书签栏用的阅读列表）', lc.list, 'ms', '3 次取中位数');
  await js('new Promise(r=>setTimeout(r,2000))');
  const m0 = await mem('启动后', 'autoCheck 关、静置后');

  // autoCheck 开：启动 + 全部检查
  const lst = await run(listCost);
  row('启动', '列一个文件夹：原生 for await / 应用 listDir', lst.raw + ' / ' + lst.app, 'ms', lst.n + ' 项（OPFS）');
  await js("localStorage.setItem('mv2:autoCheck','true')");
  const { identifier } = await cdp('Page.addScriptToEvaluateOnNewDocument', { source: COUNT_LISTS });
  const s2 = await startup();
  await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await run(helpers);
  const rf = await run(waitRefresh, P, CHECK * 1000);
  row('启动', 'autoCheck 开：导航 → ctx.started', s2.started, 'ms');
  const took = rf.out.at - s2.started;
  if (rf.out.done)
    frameRow(
      '启动',
      'autoCheck 开：全部检查（started → 刷新按钮结束 busy）',
      { ...rf, ms: took },
      '列目录 ' + rf.out.listed + ' 次；页表被改写的书 ' + rf.changed + ' 本',
    );
  else
    frameRow(
      '启动',
      'autoCheck 开：全部检查（' + CHECK + ' 秒内未跑完）',
      { ...rf, ms: took },
      '已列目录 ' +
        rf.out.listed +
        ' / ' +
        N +
        ' 次，按此速度折算全部约 ' +
        Math.round((took * N) / Math.max(1, rf.out.listed) / 1000) +
        ' 秒',
    );
  await js("localStorage.setItem('mv2:autoCheck','false')");
  if (rf.out.done) {
    const after = await js('mvStress.frames(()=>new Promise(r=>setTimeout(r,4000)))');
    frameRow('启动', '检查完成后 4 秒（books 事件引起的后台任务）', after);
    await mem('启动后', 'autoCheck 开、检查完');
  } else {
    await startup(); // 停掉没跑完的检查
    await run(helpers);
    await js('new Promise(r=>setTimeout(r,8000))');
  }

  // 4. 书架
  const before = await mem('书架', '打开前');
  const op = await run(openShelf);
  frameRow('书架', '打开（B）→ 卡片出现', op, '挂载 ' + op.cards + ' 张卡片');
  row('书架', '打开 → 可见封面加载完', op.covers, 'ms', op.covers < 0 ? '30 秒内没加载完' : '');
  const tb = await run(tabs);
  for (const [v, f] of Object.entries(tb))
    frameRow(
      '书架',
      '切换页签：' + { shelf: '书架', library: '书库', all: '全部' }[v],
      f,
      v + ' 有 ' + f.count + ' 本',
    );
  const sc = await run(scrollShelf, STEPS);
  frameRow(
    '书架',
    '整个列表从头滚到尾',
    sc,
    '滚动 ' +
      sc.range +
      ' px，每帧 ' +
      sc.step +
      ' px，' +
      (sc.end ? '到底' : '未到底') +
      '；滚完后挂载 ' +
      sc.cards +
      ' 张卡片',
  );
  row(
    '书架',
    '滚完后经 ctx.getThumb 取过的不同封面键（≈ 会话缓存条目）',
    sc.thumbs.keys,
    '个',
    '调用 ' + sc.thumbs.calls + ' 次',
  );
  const tcs = await js("import('./src/reader/thumbs.ts').then((m) => m.thumbCacheSize?.() ?? null)");
  if (tcs)
    row(
      '书架',
      '滚完后 getThumb 会话缓存（实际）',
      Math.round((tcs.bytes / 1048576) * 10) / 10,
      'MB',
      tcs.count + ' 条，上限 ' + Math.round(tcs.limit / 1048576) + ' MB',
    );
  const m1 = await mem('书架', '滚完整个列表后');
  row('书架', '滚完后 JS 堆增量', Math.round((m1.h.heapMB - before.h.heapMB) * 10) / 10, 'MB', '相对打开前');
  if (m1.p && before.p)
    row(
      '书架',
      '滚完后进程私有内存增量',
      Math.round((m1.p.privateMB - before.p.privateMB) * 10) / 10,
      'MB',
      '相对打开前',
    );
  await run(dropCoverCache);
  const m2 = await mem('书架', "清掉 getThumb 缓存（forget('')）2 秒后");
  if (m2.p && m1.p)
    row(
      '书架',
      '清掉缓存后进程私有内存变化',
      Math.round((m2.p.privateMB - m1.p.privateMB) * 10) / 10,
      'MB',
      '相对滚完后',
    );
  for (const m of await run(modes)) {
    frameRow('书架', '切换显示模式 → ' + m.mode, m.f, '挂载 ' + m.cards + ' 张卡片');
    frameRow('书架', m.mode + ' 下滚动 120 帧（每帧 300 px）', m.s);
  }
  const ss = await run(shelfSearch, 'river');
  ss.each.forEach((f, i) =>
    frameRow('书架', '搜索框逐字输入第 ' + (i + 1) + ' 个字（river）', f, '筛出 ' + ss.seen[i]),
  );
  frameRow('书架', '清空搜索框', ss.clear);
  await mem('书架', '搜索后');
  await js("document.getElementById('reader').focus(),H.press('b'),H.frame()");

  // 6. 书架书签栏与全屏书架书签
  const d0 = await mem('书签栏', '打开前');
  const dk = await run(dockBuild, STEPS);
  frameRow(
    '书签栏',
    '打开（常驻）并构建',
    dk.f,
    '共 ' +
      dk.count +
      ' 个书签，建出 ' +
      dk.groups +
      ' 组 / ' +
      dk.items +
      ' 项，缩略图返回后设了图的 ' +
      dk.imgs +
      ' 个',
  );
  frameRow('书签栏', '构建后到缩略图读取全部返回', dk.settled, '构建时 ctx.getThumb 调用 ' + dk.thumbCalls + ' 次');
  frameRow('书签栏', '从头滚到尾', dk.s, '滚动 ' + dk.s.range + ' px，每帧 ' + dk.s.step + ' px');
  const d1 = await mem('书签栏', '打开并滚完后');
  row('书签栏', 'DOM 节点增量', d1.h.nodes - d0.h.nodes, '个');
  // 7a. 日常操作（书签栏开着）
  const stOn = await run(stepBooks, 4);
  stOn.forEach((f, i) =>
    frameRow('日常', '书签栏开：' + (i % 2 ? '上一本（Shift+W）' : '下一本（Shift+S）') + ' #' + (i + 1), f),
  );
  const amOn = await run(addMark, Math.floor(P / MARKS));
  frameRow('日常', '书签栏开：右键打开书签面板', amOn.open);
  frameRow('日常', '书签栏开：添加书签（到写进库）', amOn.add, '这本书现有 ' + amOn.marks + ' 个书签');
  frameRow('日常', '书签栏开：添加书签之后 1.5 秒', amOn.after);
  const off = await run(toggleDock);
  frameRow('书签栏', '关闭', off);
  await mem('书签栏', '关闭后');
  const stOff = await run(stepBooks, 4);
  stOff.forEach((f, i) =>
    frameRow('日常', '书签栏关：' + (i % 2 ? '上一本（Shift+W）' : '下一本（Shift+S）') + ' #' + (i + 1), f),
  );
  const amOff = await run(addMark, Math.floor(P / MARKS) + 1);
  frameRow('日常', '书签栏关：添加书签（到写进库）', amOff.add);
  frameRow('日常', '书签栏关：添加书签之后 1.5 秒', amOff.after);

  const ov = await run(overviewMarks, '幻想', STEPS);
  frameRow(
    '全屏书签',
    '打开（C）',
    ov.f,
    '共 ' + ov.total + ' 个书签，建出 ' + ov.sections + ' 组 / ' + ov.items + ' 项',
  );
  frameRow('全屏书签', '从头滚到尾', ov.s, '滚动 ' + ov.s.range + ' px，每帧 ' + ov.s.step + ' px');
  ov.each.forEach((f, i) =>
    frameRow('全屏书签', '搜索逐字输入第 ' + (i + 1) + ' 个字（幻想）', f, '剩 ' + ov.seen[i] + ' 个书签'),
  );
  frameRow('全屏书签', '清空搜索', ov.clear, '回到 ' + ov.after + ' 个书签');
  await mem('全屏书签', '打开时');
  await js('shelfOverview.close(),new Promise(r=>setTimeout(r,500))');

  // 7b. 其余日常操作
  const pc = await run(persistCost, 10);
  row('日常', 'ctx.persist 一本书', pc.med, 'ms', '10 次中位数，最大 ' + pc.max + ' ms；' + P + ' 页、带书签');
  const dc = await run(deleteCurrent);
  frameRow('日常', '阅读区 Delete 删除当前书（到记录与缩略图删完、切到下一本）', dc.f);
  frameRow('日常', '删除之后 2 秒', dc.after);
  await run(openShelf);
  const dd = await run(deleteCard);
  frameRow('日常', '书架卡片上 Delete 删除（到卡片移除、重画完）', dd.f);
  frameRow('日常', '书架删除之后 2 秒', dd.after);
  const ar = await run(arrangeByName);
  frameRow('日常', '打开整理顺序菜单', ar.menu);
  frameRow(
    '日常',
    '整理顺序：按名称正序（全部书，到位次全部保存完）',
    ar.f,
    (ar.moved ? '顺序已变' : '顺序没变') + '，对象 ' + (N - 1) + ' 本',
  );
  frameRow('日常', '整理顺序之后 4 秒', ar.after);
  await js("document.getElementById('reader').focus(),H.press('b'),H.frame()");
  await mem('结束', '全部操作之后');
  void m0;
});
