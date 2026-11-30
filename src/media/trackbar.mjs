// 标题行 + 播放行：文件栏（reader/filebar.mjs）与画中画功能栏（media/pipview.mjs）共用的同一个组件。
// - 标题行（.tb-head）：文件名在行的正中（ui/names.mjs fileName：只显示最末一段、不带扩展名，过长省略中间、放不下时向左让出，完整路径在提示里；
//   视频、音频的文件名是按钮，点击 / Enter 调用宿主的 locate 定位，图片是可选中的文字），右端是按钮区（.tb-tools，靠右排列、有几个排几个）：
//   一律以「添加书签」「添加区段书签」开头（作用于这里显示的文件，沿用 ctx.player.add 的登记：点击调用登记的 click(播放器)，
//   登记带 state 时按它的 disabled / icon / label；图标取登记的 icon），之后是宿主经 setTools 放入的按钮
//   （文件栏的图片行：设置为封面；画中画：「固定」的三段按钮）。
//   两个书签按钮在没有文件、文件打不开时禁用；因条件暂时不能用的不用原生 disabled（它吞掉悬停与点击），而是 aria-disabled + 变暗，
//   悬停提示写原因与办法、点击弹出同一句提示（say）、不执行：文件不在当前书里（书签模块只给当前书添加，tbOtherBook）；
//   图片的「添加区段书签」在 ctx.marks.canSection 为假（图片区段只在文件名正序下有效）时，原因是 ctx.marks.sectionHint(书)。
// - 播放行（.tb-line）：播放 / 暂停（宿主的 press）、进度条（seekbar.mjs makeBar：书签与区段标记、悬停预览 peek.mjs）、
//   时间（seekbar.mjs makeTime：「轴上的位置 / 轴总长」，悬停换成快退 / 快进，提示在宿主给的浮层里）。
//   没有播放器、或文件不是视频 / 音频时带 .tb-void（文件栏据此只隐藏、不让位）；播放中带 .playing，开着影音折叠模式（进度条只显示区段书签范围）时带 .sec-only。
// - 进度条的时间轴（core/timeline.mjs）：显示的是当前曲目、且 ctx.media.merge?.timelineOf?.(播放器) 返回含它的 {spans} 时用这条
//   （合并进度条，media/merge.mjs），否则是播放器自己的（整个文件，或开着影音折叠模式时它的区段并集）。'media' 事件的 'merge' 到来时
//   宿主调用 refresh 重新取。定位：目标在这个文件里照旧定位，在别的文件里交给 ctx.media.merge.seek(span, t)（拖动中只移动滑块、松开才切）；
//   书签标记画出轴上所有文件的，点击别的文件上的标记同样经 merge.seek。播放越过 span 边界由播放一侧负责，这里只跟着显示。
// - 两处的差异作为参数传入：所在文档（元素先在主文档建好、由宿主放进去）、按钮的样子（button 工厂）、各元素另带的类名（names）、
//   宿主的显示时机（live() 为假时进度条与时间不响应）、提示浮层（hud）。组件不依赖主文档的全局委托，状态只在宿主调用 refresh / states / progress 时更新。
// - 「添加书签」「添加区段书签」两个按钮的建立与状态是 markKit（trackBar 与总控栏的媒体功能面板 media/mediapanel.mjs 共用，规则只写这一处）。
// trackBar(ctx, {names, button, target, live?, press, playable?, locate?, hud?, after?}) →
//   {head, name, tools, line, play, seek, time, buttons: {bookmark, section}, setTools(按钮数组), refresh() → 文件或类型是否变了,
//    states(), progress() → 时间轴是否变了, marks(书?), lang(), file()}。
//   names：{head, name, tools, line, play, time} 各元素另带的类名；button(id, 图标, 文案 key, 动作) → 按钮元素；
//   target() → {book, page, kind, player} 或 null（显示的文件）；press(文件)、locate(文件)；playable(文件)：播放键可用与否（默认要有播放器）；
//   after()：按钮点击之后（宿主重画）。
import { isAv } from '../core/model.mjs';
import { setIcon, setLabel, say } from '../ui/dom.mjs';
import { fileName } from '../ui/names.mjs';
import { length, sig, has } from '../core/timeline.mjs';
import { extend } from '../core/lang.mjs';

extend({
  tbOtherBook: [
    'This file is not in the open book: bookmarks are added to the open book. Open its book first.',
    '这个文件不在当前打开的书里：书签只能添加到当前书，请先打开它所在的书',
    'このファイルは開いている本にありません：しおりは開いている本にだけ追加できます。先にその本を開いてください',
    '이 파일은 열려 있는 책에 없습니다. 책갈피는 열린 책에만 추가됩니다. 먼저 그 책을 여세요',
  ],
});

// 两个书签按钮的默认图标与文案（登记里有图标时用登记的）。
const LOOK = {
  bookmark: { icon: 'bookmark', label: 'bmAdd' },
  section: { icon: 'bm-section', label: 'rangeMark' },
};
const MARKS = ['bookmark', 'section'];

// 两个书签按钮（添加书签、添加区段书签）：button(id, 图标, 文案 key, 动作) 建按钮，file() 为作用的文件 {book, page, kind, player} 或 null，
// after() 在点击之后调用。按钮带 .tb-mark 与 data-slot（id）；states() 按文件重画图标、提示与可用状态。
// 暂时不能用的不用原生 disabled（它吞掉悬停与点击）：aria-disabled + 原因（data-why），点击只弹出这句原因：文件不在当前书里（tbOtherBook）；
// 图片的区段书签在 ctx.marks.sectionable 为假时（图片区段只在文件名正序下有效）原因是 ctx.marks.sectionHint(书)。
export function markKit(ctx, { button, file, after = null }) {
  const { t } = ctx;
  const P = () => ctx.player;
  const setKey = (b, key) => {
    if (b.dataset.label != null) b.dataset.label = key;
    setLabel(b, t(key));
  };
  const control = (id) =>
    P()
      ?.controls()
      .find((c) => c.id === id);
  const buttons = {};
  for (const id of MARKS) {
    const b = button(id, LOOK[id].icon, LOOK[id].label, () => {
      if (b.dataset.why) return say(b.dataset.why); // 暂时不能用：只说明原因
      control(id)?.click?.(file()?.player ?? undefined, P().api, b);
      after?.();
    });
    b.classList.add('tb-mark');
    b.dataset.slot = id;
    buttons[id] = b;
  }
  function states() {
    const tg = file(),
      p = tg?.player ?? null,
      failed = p?.state === 'failed';
    for (const id of MARKS) {
      const b = buttons[id],
        c = control(id),
        s = (p && c?.state?.(p, P().api, b)) || {};
      const off = !tg || failed || !c;
      // 暂时不能用的原因（空串为可用）：不在当前书里；图片的区段书签不是文件名正序。
      let why = '';
      if (!off && tg.book && ctx.current && tg.book !== ctx.current) why = t('tbOtherBook');
      else if (!off && id === 'section' && tg.kind === 'image' && ctx.marks?.sectionable?.(tg.book) === false)
        why = ctx.marks.sectionHint?.(tg.book) || t('secOnlyName');
      b.disabled = off || !!s.disabled;
      if (why) {
        b.dataset.why = why;
        b.setAttribute('aria-disabled', 'true');
      } else {
        delete b.dataset.why;
        b.removeAttribute('aria-disabled');
      }
      setIcon(b, s.icon ?? c?.icon ?? LOOK[id].icon);
      setKey(b, s.label ?? LOOK[id].label);
      if (why) {
        if (b.title !== why) b.title = why;
        if (b.getAttribute('aria-label') !== why) b.setAttribute('aria-label', why);
      }
    }
  }
  return { buttons, states };
}

export function trackBar(
  ctx,
  { names, button, target, live = () => true, press, playable = (f) => !!f?.player, locate = null, hud, after = null },
) {
  const { t, make } = ctx;
  const P = () => ctx.player,
    M = () => ctx.media;
  // 按文案 key 换提示（带 data-label 的按钮同时记下 key，换语言时重画）。
  const setKey = (b, key) => {
    if (b.dataset.label != null) b.dataset.label = key;
    setLabel(b, t(key));
  };
  let tg = null; // 显示的文件 {book, page, kind, player}
  const player = () => tg?.player ?? null;

  // ---- DOM
  const head = make('div', 'tb-head ' + names.head),
    name = make('div', 'tb-name ' + names.name),
    tools = make('div', 'tb-tools ' + names.tools),
    line = make('div', 'tb-line ' + names.line);
  head.append(name, tools);
  const play = button('play', 'play', 'mvPlay', () => {
    if (live() && tg && playable(tg)) press(tg);
  });
  play.classList.add('tb-play', names.play);
  const seek = P().seekBar(() => (live() ? player() : null));
  seek.line = (p) => merged(p);
  seek.jump = (span, s) => M()?.merge?.seek?.(span, s);
  const time = P().timeBox(() => (live() ? player() : null), 'tb-time ' + names.time, hud);
  line.append(play, seek.bar, time.box);
  const kit = markKit(ctx, { button, file: () => tg, after });
  const buttons = kit.buttons;
  function setTools(nodes) {
    tools.replaceChildren(buttons.bookmark, buttons.section, ...nodes);
  }
  setTools([]);

  // ---- 时间轴：合并进度条（只对当前曲目），否则 null（进度条用播放器自己的）。
  function merged(p) {
    if (!p || M()?.track?.() !== p) return null;
    const tl = M()?.merge?.timelineOf?.(p);
    return tl?.spans?.length && has(tl, p.book, p.page) ? tl : null;
  }

  // ---- 状态
  let shownPage = null,
    shownKind = undefined,
    drawn = { p: null, tl: null, key: '' };
  function refresh() {
    tg = target() ?? null;
    let changed = false;
    if (tg?.page !== shownPage) {
      changed = true;
      shownPage = tg?.page ?? null;
      if (shownPage) {
        const f = tg;
        name.replaceChildren(fileName(f.page, isAv(f?.kind) && locate ? () => locate(f) : null));
      } else name.replaceChildren();
    }
    if (tg?.kind !== shownKind) {
      changed = true;
      shownKind = tg?.kind;
    }
    states();
    progress();
    return changed;
  }
  function states() {
    const p = player(),
      failed = p?.state === 'failed',
      on = !!p && p.state === 'ready' && !p.el.paused;
    setIcon(play, on ? 'pause' : 'play');
    setKey(play, on ? 'mvPause' : 'mvPlay');
    play.disabled = !playable(tg) || failed;
    time.sync(p);
    line.classList.toggle('playing', on);
    line.classList.toggle('sec-only', !!p?.node?.classList.contains('sec-only'));
    line.classList.toggle('tb-void', !p || !isAv(tg?.kind));
    kit.states();
  }
  // 进度与时间；时间轴变了（读到时长、区段变化、合并段变化）时按轴长重设时间的宽度、重画书签标记。返回时间轴是否变了。
  function progress() {
    const p = player(),
      text = P().paintBar(seek, p);
    time.text.textContent = p ? text : '';
    const tl = p ? (seek.axis ?? null) : null;
    if (drawn.p === p && drawn.tl === tl) return false;
    const key = tl ? sig(tl) : '';
    if (drawn.p === p && drawn.key === key) {
      drawn.tl = tl;
      return false;
    }
    drawn = { p, tl, key };
    time.size(tl ? length(tl) : null);
    marks();
    return true;
  }
  // 书签标记：book 给出时只在轴上有这本书的文件时重画（书签增删）。
  function marks(book = null) {
    const p = player();
    if (book && tg?.book !== book && !seek.axis?.spans?.some((s) => s.book === book)) return;
    P().drawMarks(seek.bar, p, merged(p), (s, f) => {
      if (!p) return;
      if (!f || (f.page === p.page && f.book === p.book)) return P().api.seek(p, s);
      const span = seek.axis?.spans?.find((x) => x.page === f.page && x.book === f.book && s >= x.a && s <= x.b);
      if (span) M()?.merge?.seek?.(span, s);
    });
  }
  function lang() {
    seek.bar.setAttribute('aria-label', t('mvSeek'));
    time.labels();
    states();
  }
  return {
    head,
    name,
    tools,
    line,
    play,
    seek,
    time,
    buttons,
    setTools,
    refresh,
    states,
    progress,
    marks,
    lang,
    file: () => tg,
  };
}
