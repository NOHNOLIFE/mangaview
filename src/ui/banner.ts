// 提示条（横幅）：图标 + 一句话 + 若干按钮，版式在 style.css 的 .banner。
// 找不到文件夹的 #access（reader/shell.ts）、存储已在别的窗口升级的 #dbUpgraded 与新版本已就绪的 #swUpdate（reader/update.ts）共用。
// banner({id, icon, text, tone?, popover?, hidden?, role?, actions}) → {el, text, buttons, show}：
//   text 是文案 key（写在 data-t 上，随界面语言由 localize 刷新；内容随状态变的由调用方改 text 元素的文字）；
//   tone 'neutral' 为中性底色与强调色图标，缺省是提醒的暖色；popover 放在顶层（对话框打开时也看得见），show() 用 showPopover，否则取消 hidden；
//   actions 的每项 {key（按钮文字的文案 key）, tip?（悬停提示的文案 key）, icon?, iconOnly?, primary?, act?（data-act，由 reader/actions.ts 委托）, run?}。
import { t } from '../core/locale.ts';
import { make, icon } from './dom.ts';

export interface BannerAction {
  key: string;
  tip?: string;
  icon?: string;
  iconOnly?: boolean;
  primary?: boolean;
  act?: string;
  run?: (btn: HTMLButtonElement) => void;
}
export interface BannerOptions {
  id: string;
  icon: string;
  text: string;
  tone?: string;
  popover?: boolean;
  hidden?: boolean;
  role?: string | null;
  actions?: BannerAction[];
}
export interface BannerHandle {
  el: HTMLDivElement;
  text: HTMLSpanElement;
  buttons: Record<string, HTMLButtonElement>;
  show(): void;
}

export function banner({
  id,
  icon: name,
  text,
  tone = '',
  popover = false,
  hidden = false,
  role = 'status',
  actions = [],
}: BannerOptions): BannerHandle {
  const el = make('div', 'banner' + (tone ? ' ' + tone : '')),
    label = make('span'),
    box = make('div', 'actions'),
    buttons: Record<string, HTMLButtonElement> = {};
  el.id = id;
  if (role) el.setAttribute('role', role);
  el.hidden = hidden;
  if (popover) el.popover = 'manual';
  label.dataset.t = text;
  label.textContent = t(text);
  for (const a of actions) {
    const b = make('button', a.primary ? 'primary' : a.iconOnly ? 'icon-btn' : '');
    if (a.act) b.dataset.act = a.act;
    if (a.iconOnly) {
      b.dataset.label = a.key;
      b.title = t(a.key);
      b.setAttribute('aria-label', b.title);
      if (a.icon) b.append(icon(a.icon));
    } else {
      if (a.tip) {
        b.dataset.title = a.tip;
        b.title = t(a.tip);
      }
      if (a.icon) b.append(icon(a.icon));
      const s = make('span', '', t(a.key));
      s.dataset.t = a.key;
      b.append(s);
    }
    const run = a.run;
    if (run) b.onclick = () => run(b);
    buttons[a.act ?? a.key] = b;
    box.append(b);
  }
  el.append(icon(name), label, box);
  document.body.append(el);
  const show = (): void => {
    if (!popover) return void (el.hidden = false);
    try {
      el.showPopover();
    } catch {}
  };
  return { el, text: label, buttons, show };
}
