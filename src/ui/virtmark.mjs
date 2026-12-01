// 虚拟书的标识：一个图标（book-virtual）加一个配色（--virt），各处用这一个共用件，不各画一套。
// virtMark(cls?) → <i class="virt-mark …"><svg 图标></i>：放在书名前、封面角上、分组小标题里。样式在 ui/virtmark.css：
// .virt-mark（图标，--virt 色）；加类 virt-corner 即实底圆角标（封面角上，位置由各处的样式给）。
// 播放器面板里的播放列表的位置样式在 media/decklist.css。图标不带文字，调用方需要提示时自己写 title。
// 显示书名的地方：bookName(元素, 书名, 是否虚拟书) 写入书名；虚拟书时元素带 .virt-name（--virt 色），书名前放标识
// （图标与文字同在一个 .virt-wrap 里，限行省略照常）。自己另放标识的地方（顶部工具栏、播放列表与缩略图的小标题）只加 .virt-name。
import { make, icon } from './dom.mjs';

export function bookName(el, text, virtual) {
  el.classList.toggle('virt-name', !!virtual);
  if (!virtual) return void (el.textContent = text);
  const wrap = make('span', 'virt-wrap');
  wrap.append(virtMark('virt-inline'), text);
  el.replaceChildren(wrap);
}
export function virtMark(cls = '') {
  const el = make('i', 'virt-mark' + (cls ? ' ' + cls : ''));
  el.append(icon('book-virtual'));
  return el;
}
