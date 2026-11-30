// 正文首尾的保险区的内容（view.mjs 的「保险区」，由 Reader 在进入视窗、换书、过期时经 hooks.zone 调用）。
import { t, fmt, title } from '../core/locale.mjs';
import { extend } from '../core/lang.mjs';
import { main, make, icon } from '../ui/dom.mjs';
import { view, step, neighbor } from './session.mjs';
extend({
  zoneEnd: ['The end', '已看完', '読了', '다 읽음'],
  zonePrev: ['Previous book: {name}', '上一本：{name}', '前の本：{name}', '이전 책: {name}'],
  zoneNext: ['Next book: {name}', '下一本：{name}', '次の本：{name}', '다음 책: {name}'],
});
let ctx;
// 正文首尾的保险区（view.mjs 的「保险区」）：顶部中间是书名（单行，过长省略末尾，同作品名的规则；完整书名在提示里），底部中间是「已看完」；
// 两端是上一本（左）/ 下一本（右）的小封面（书架的封面缓存，ctx.coverBg，不读原图），点击即切到那本（同上一本 / 下一本），提示为书名；
// 没有可切的书时那一端空着（仍占位，文字始终居中）。进入视窗、书目或折叠规则变化时由 view 重新调用。
function zone(el, book, which) {
  const side = (d) => {
    const b = neighbor(d),
      btn = make('button', 'zone-book ' + (d < 0 ? 'prev' : 'next'));
    btn.dataset.nodrag = '';
    if (!b) {
      btn.classList.add('none'); // 不显示，仍占位
      btn.disabled = true;
      btn.setAttribute('aria-hidden', 'true');
      return btn;
    }
    const name = title(b);
    btn.title = name;
    btn.setAttribute('aria-label', fmt(d < 0 ? 'zonePrev' : 'zoneNext', { name }));
    btn.append(icon(d < 0 ? 'book-prev' : 'book-next')); // 没有封面图（文字封面、还没生成）时显示
    ctx.coverBg?.(btn, b);
    btn.onclick = () => step(d);
    return btn;
  };
  const text = make('div', 'zone-text');
  if (which === 'top') {
    const name = make('span', 'zone-title', title(book));
    name.title = title(book);
    text.append(name);
  } else text.textContent = t('zoneEnd');
  el.replaceChildren(side(-1), text, side(1));
}
export function install(c) {
  ctx = c;
  view.hooks.zone = zone;
  // 保险区的书名、前后两本书随书目、折叠规则、界面语言变化（阅读列表的页签与筛选在书架里改，回到阅读时指针移入即重填）。
  for (const type of ['books', 'synced', 'fold', 'lang']) ctx.on(type, () => view.zonesStale());
  for (const z of view.zones)
    z.addEventListener('pointerenter', () => {
      z.mvStale = true;
      view.edgeZones(view.top, main.clientHeight);
    });
}
