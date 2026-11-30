// 把一个界面装进别的文档（画中画窗口，media/deckview.mjs）的通用步骤：样式表、图标 sprite、lang、窗口标题、深色底色、拖动滚动。
// 别的文档不受 Service Worker 控制，它自己发出的请求直接走网络，离线或本地服务器没开时一张也拿不到（主窗口靠离线缓存照常运行）；
// 所以由主窗口取样式表的文本（这里的 fetch 经 Service Worker），按 sheets 的顺序以 <style data-href> 注入，那个文档自己不发请求。
// 取不到的（失败、超时）退回 <link>。样式表里的 url() 因此只能是 data: 或绝对地址。主文档里（自动化测试把界面装进普通容器）则用 <link>，还没有的补上。
// 同一个文档的样式只装一次（再次装配沿用同一个 Promise）；取到的文本留着，再开窗口不再取。
// hostDoc(doc, {sheets, title, background}) → {own, ready, refresh(title)}：sheets 为样式表的绝对地址（按顺序）；title 为窗口标题；
// own 为 doc 不是主文档；ready 为全部装好（或失败、超时）的 Promise（装好之前窗口是深色底，界面可先不显示）；
// refresh(title) 在界面语言变了时同步 lang 与标题（主文档里什么也不做）。
import { install as dragScroll } from './dragscroll.mjs';

const WAIT = 2000; // 一张样式表最多等这么久
function link(doc, href) {
  const l = doc.createElement('link');
  l.rel = 'stylesheet';
  l.href = href;
  doc.head.append(l);
  return new Promise((r) => {
    l.onload = l.onerror = r;
    setTimeout(r, WAIT);
  });
}
const texts = new Map(); // 地址 → Promise<文本 | null>；取到的留着，失败的下次重取
function sheetText(href) {
  let p = texts.get(href);
  if (p) return p;
  p = Promise.race([
    fetch(href).then(
      (r) => (r.ok ? r.text() : null),
      () => null,
    ),
    new Promise((r) => setTimeout(r, WAIT, null)),
  ]);
  texts.set(href, p);
  p.then((text) => text == null && texts.get(href) === p && texts.delete(href));
  return p;
}
const styled = new WeakMap(); // 别的文档 → 装样式的 Promise
function styles(doc, hrefs) {
  if (doc === document) {
    const have = new Set([...doc.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.href));
    return Promise.all(hrefs.filter((href) => !have.has(href)).map((href) => link(doc, href)));
  }
  let done = styled.get(doc);
  if (!done) {
    done = Promise.all(hrefs.map(sheetText)).then((list) =>
      Promise.all(
        list.map((text, i) => {
          if (text == null) return link(doc, hrefs[i]);
          const s = doc.createElement('style');
          s.dataset.href = hrefs[i];
          s.textContent = text;
          doc.head.append(s);
        }),
      ),
    );
    styled.set(doc, done);
  }
  return done;
}
const wired = new WeakSet(); // 已接上拖动滚动的窗口

export function hostDoc(doc, { sheets, title, background = '#111215' }) {
  const own = doc !== document,
    ready = styles(doc, sheets);
  const refresh = (text) => {
    if (!own) return;
    doc.documentElement.lang = document.documentElement.lang;
    doc.title = text;
  };
  if (own) {
    doc.documentElement.style.background = background; // 样式装好之前窗口也是深色（style.css 的 --bg）
    if (!doc.querySelector('svg.sprite')) doc.body.prepend(document.querySelector('svg.sprite').cloneNode(true));
    refresh(title);
    const win = doc.defaultView;
    if (!wired.has(win)) {
      wired.add(win);
      dragScroll(win);
    }
  }
  return { own, ready, refresh };
}
