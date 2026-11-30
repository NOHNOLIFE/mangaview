// 虚拟书的标识（需求见 docs/req-2.2.18.zh-CN.md 第 7 节）：一个图标（book-virtual）加一个配色（--virt），各处用这一个共用件，不各画一套。
// virtMark(cls?) → <i class="virt-mark …"><svg 图标></i>：放在书名前、封面角上、分组小标题里。样式在 ui/virtmark.css：
// .virt-mark（图标，--virt 色）；加类 virt-corner 即实底圆角标（封面角上，位置由各处的样式给）。
// 画中画窗口里的播放列表不载入 virtmark.css，它自己的样式在 media/piplist.css。图标不带文字，调用方需要提示时自己写 title。
import { make, icon } from './dom.mjs';

export function virtMark(cls = '') {
  const el = make('i', 'virt-mark' + (cls ? ' ' + cls : ''));
  el.append(icon('book-virtual'));
  return el;
}
