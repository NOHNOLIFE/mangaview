// 媒体按键：长按 A / D / ← / → 快退 / 快进文件栏显示的媒体（ctx.pageHold）；空格、Shift+空格、Q / E 调音量、Shift+Q / E 切换媒体（ctx.keys）。
// 空格（规则见 core/selection.mjs spaceAction）：自动滚动运行中即停止；否则阅读焦点是能播放的视频、音频就后台播放 / 暂停它（driver.mjs press，
// 不是当前曲目的随之成为当前曲目）；否则有当前曲目就播放 / 暂停它，没有则开始自动滚动。Shift+空格固定是自动滚动的开关。
// 按住快退 / 快进的推进（S.hold）是同一份逻辑：长按 A / D 与文件栏、音频卡片时间处的快退 / 快进按钮（shell.mjs makeTime）共用，
// 按下立即走一步（core/model.mjs seekStep：最初 2 秒），按住每 250 毫秒再走一步，步长随按住的时间递增；提示浮层显示累计偏移与目标时间，
// 显示在操作发生处的浮层里（hud 参数，hud.mjs；默认主窗口的）：画中画面板里的按键、时间处的按钮传入面板自己的浮层。
import { clock, seekStep, nudge } from '../core/model.mjs';
import { spaceAction } from '../core/selection.mjs';
import { ofRanges, toAxis } from '../core/timeline.mjs';

export function install(ctx, S) {
  const { api } = S;
  const current = (...a) => S.current(...a),
    setVolume = (...a) => S.setVolume(...a),
    progress = (...a) => S.progress(...a);
  // 按住快退 / 快进：start(播放器, d, 提示浮层?)（d 为 ±1；播放器没挂上源时不响应，返回 false），stop() 松开。暂停中的也可以。
  let held = null;
  function tick() {
    const { p, d, t0, hud } = held;
    if (p.state !== 'ready' || !S.all().includes(p)) {
      hold.stop();
      return;
    }
    const el = p.el,
      end = api.duration(p),
      from = el.currentTime;
    let to = Math.max(0, from + d * seekStep(performance.now() - t0));
    if (end) to = Math.min(end, to);
    // 开着影音折叠模式且该媒体有区段：目标落在区段书签范围外的取到范围内，偏移与目标按区段的时间轴显示（与进度条一致，core/timeline.mjs）。
    const aim = S.secAim(p, from, to),
      tl = aim ? ofRanges(p.book, p.page, S.secOf(p)) : null,
      on = (s) => (tl ? toAxis(tl, p.book, p.page, s) : s);
    if (aim) {
      to = aim.t;
      p.sec = aim.k;
      p.selfSeek = true;
    }
    el.currentTime = to;
    held.moved += on(to) - on(from);
    progress(p, to);
    hud.show(
      d > 0 ? 'fast-forward' : 'rewind',
      (held.moved < 0 ? '−' : '+') + clock(Math.abs(held.moved)) + ' → ' + clock(on(to)),
      null,
      0,
    );
  }
  const hold = {
    start(p, d, hud = S.hud) {
      hold.stop();
      if (!p || p.state !== 'ready') return false;
      held = { p, d, hud, t0: performance.now(), moved: 0 };
      tick();
      if (held) held.timer = setInterval(() => held && tick(), 250);
      return !!held;
    },
    stop() {
      if (!held) return;
      clearInterval(held.timer);
      const { hud } = held;
      held = null;
      hud.hide(700);
    },
  };
  S.hold = hold;
  // 长按 A / D / ← / →（reader/keys.mjs 的长按翻页键，经 ctx.pageHold 交到这里）：文件栏显示的媒体（当前文件，规则见 core/selection.mjs）快退 / 快进；
  // 文件栏显示的是图片时无功能。start(d, 播放器?, 提示浮层?)：画中画面板传入当前曲目的播放器与面板自己的浮层。
  ctx.pageHold = {
    start: (d, p = current(), hud) => hold.start(p, d, hud),
    stop: () => hold.stop(),
  };
  // 空格（见文件开头），不滚动。
  function space(shift) {
    const tr = ctx.transport,
      p = S.pick(),
      act = spaceAction({ shift, running: tr.running, playable: !!p, track: !!S.track });
    if (act === 'toggle') tr.toggle();
    else if (act === 'focus') S.press(p, 'bar');
    else if (act === 'track') S.press(S.track, 'bar');
    else tr.start();
  }
  // 按键：空格、Shift+空格；Q / ; 音量减、E / ' 音量加（每次 5%，按住连续调）；
  // Shift+Q / Shift+; 播放列表的上一个、Shift+E / Shift+' 下一个（ctx.media.queue.step：与总控栏的上一个 / 下一个媒体在有当前曲目时同一个动作，
  // 不滚动、不定位，保持播放或暂停；没有当前曲目时没有效果）。按一次切一个，按住不连续切换。按键按 code 认（Shift+; 的 key 是 ':'）。
  ctx.keys.push({
    down(e) {
      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) space(e.shiftKey);
        return true;
      }
      if (e.altKey) return false;
      const k = e.key.toLowerCase();
      const d =
        k === 'q' || k === ';' || e.code === 'Semicolon' ? -1 : k === 'e' || k === "'" || e.code === 'Quote' ? 1 : 0;
      if (!d) return false;
      e.preventDefault();
      if (e.shiftKey) {
        if (!e.repeat) ctx.media.queue?.step(d);
      } else setVolume(nudge(S.volume, d), true);
      return true;
    },
  });
}
