// 画中画面板的按键（media/pipview.mjs 装配）：装在 keys 上（真实的画中画窗口是它的 window，普通容器是容器本身），
// 处理过的按键不再冒泡，不会作用到主窗口的全局快捷键。
// 空格 播放 / 暂停；← → / A D 点按 2 秒、按住递增快退 / 快进（ctx.pageHold，与长按 A / D 同一份逻辑）；↑ ↓ 在列表里移动选中项，Enter 播放它；
// Q / ; 、E / ' 音量（提示带音量条）；Shift+Q / ; 、Shift+E / ' 播放列表的上一个 / 下一个（按住不连续切换）。焦点在按钮上时空格、Enter 交给按钮；
// 菜单、输入框里的按键不在这里处理。窗口失去焦点时结束按住。
// pipKeys(ctx, {keys, win, player, hud, list}) → {destroy()}：player() 为当前曲目的播放器；hud 为这个面板的提示浮层；
// list 为播放列表（piplist.mjs）：move(d)、enter()。
import { nudge } from '../core/model.mjs';

export function pipKeys(ctx, { keys, win, player, hud, list }) {
  const Q = () => ctx.media.queue,
    M = () => ctx.media;
  let holding = null; // 正在按住的键（e.code）
  function stopHold() {
    if (!holding) return;
    holding = null;
    ctx.pageHold.stop();
  }
  function down(e) {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const tg = e.target?.nodeType === 1 ? e.target : null;
    if (tg?.closest('input,textarea,[contenteditable="true"],.pip-menu')) return;
    const k = e.key,
      low = k.toLowerCase();
    if (tg?.closest('button') && (k === ' ' || k === 'Enter')) return e.stopPropagation();
    if (k === ' ') {
      if (!e.repeat) Q().toggle();
    } else if (['arrowleft', 'arrowright', 'a', 'd'].includes(low)) {
      if (!e.repeat && !holding && Q().track()) {
        holding = e.code;
        ctx.pageHold.start(low === 'arrowleft' || low === 'a' ? -1 : 1, player(), hud);
      }
    } else if (low === 'arrowup' || low === 'arrowdown') {
      list.move(low === 'arrowup' ? -1 : 1);
    } else if (k === 'Enter') {
      if (!e.repeat) list.enter();
    } else if (
      low === 'q' ||
      low === ';' ||
      e.code === 'Semicolon' ||
      low === 'e' ||
      low === "'" ||
      e.code === 'Quote'
    ) {
      const d = low === 'q' || low === ';' || e.code === 'Semicolon' ? -1 : 1;
      if (!e.shiftKey) M().setVolume(nudge(M().volume, d), hud);
      else if (!e.repeat) Q().step(d);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
  function up(e) {
    if (!holding || e.code !== holding) return;
    stopHold();
    e.stopPropagation();
  }
  keys.addEventListener('keydown', down);
  keys.addEventListener('keyup', up);
  win.addEventListener('blur', stopHold);
  return {
    destroy() {
      stopHold();
      keys.removeEventListener('keydown', down);
      keys.removeEventListener('keyup', up);
      win.removeEventListener('blur', stopHold);
    },
  };
}
