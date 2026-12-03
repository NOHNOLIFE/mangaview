// 虚拟书的标识：一个图标（book-virtual）加一个配色（--virt），各处用这一个共用件，不各画一套。
// virtMark(cls?) → <i class="virt-mark …"><svg 图标></i>：放在书名前、封面角上、分组小标题里。样式在 ui/virtmark.css：
// .virt-mark（图标，--virt 色）；加类 virt-corner 即实底圆角标（旧形态，现只有书架书签栏的虚拟书分组在用，见 marks/dock.ts）。
// virtChip() → 格子 BR 槽里的虚拟书标识（图片化列表的统一形态，规则见 {HiBako_H}/pwa/docs/guide/ui/tile-ui.md）：深底角标 + --virt 色图标，尺寸随档位
// （ui/tilekit.css 的 --t-chip-h / --t-icon），放进 slot(格子, 'br')，排在类型胶囊之前（s 档每角只留最靠前的一项，所以虚拟书标识优先）。
// 播放器面板里的播放列表的位置样式在 media/decklist.css。图标不带文字，调用方需要提示时自己写 title。
// 显示书名的地方：bookName(元素, 书名, 是否虚拟书, {icon}) 写入书名；虚拟书时元素带 .virt-name（--virt 色），书名前默认放标识
// （图标与文字同在一个 .virt-wrap 里，限行省略照常）；格子里的书名传 {icon: false}：只着 --virt 色、不带图标（图标已在 BR 槽）。
// 自己另放标识的地方（顶部工具栏、播放列表与缩略图的小标题）只加 .virt-name。
import { make, icon } from './dom.ts';

export interface BookNameOptions {
  icon?: boolean;
}

export function bookName(
  el: Element,
  text: string,
  virtual?: boolean,
  { icon: withIcon = true }: BookNameOptions = {},
): void {
  el.classList.toggle('virt-name', !!virtual);
  if (!virtual || !withIcon) return void (el.textContent = text);
  const wrap = make('span', 'virt-wrap');
  wrap.append(virtMark('virt-inline'), text);
  el.replaceChildren(wrap);
}
export function virtMark(cls = ''): HTMLElement {
  const el = make('i', 'virt-mark' + (cls ? ' ' + cls : ''));
  el.append(icon('book-virtual'));
  return el;
}
export const virtChip = (): HTMLElement => virtMark('t-chip t-ico t-tone-virt');
