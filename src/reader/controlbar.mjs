// 总控栏：取代原来的底部操作栏。鼠标贴近底缘稍作停留即弹出、移开后收起（设置里可关闭底缘弹出），按 T 与顶部工具栏一起显示 / 收起。
// 默认一行，分三区（排布见 core/control.mjs 的 ZONES，左右对称，大按钮在正中）：
// - 左（阅读）：上一本、书首、书尾、下一本（书架有筛选时带小圆点，只在筛选结果内切换）│ 滚动速率。
// - 中（运行）：滚动模式（轮换按钮 ui/cycle.mjs：漫画、混合、影音，图标为当前模式、始终强调色，点击轮换，悬停 / 聚焦弹出三个并列的图标直接选，
//   方向键左右逐个切换）、折叠模式（二级按钮，见下）、「自动滚动」（唯一的主按钮，= 空格；运行中显示暂停图标，再按停止；任何书里都可用）、
//   单文件模式、循环（轮换按钮：单文件 / 本书 / 跨书，ctx.transport.loop）。
//   折叠模式：两个开关都关时显示区段图标，悬停 / 聚焦 / 点击弹出二级按钮；任一开着时变成强调色的退出按钮（退出图标），点击即两个开关都关
//   （滚动模式不变），悬停仍弹出二级按钮。二级按钮是两个纯图标的开关（图片折叠模式、影音折叠模式：折叠隐藏区段书签范围外的图片 / 音视频，ctx.transport.sectionsImage /
//   sectionsMedia，可多选，选中的按下并在图标角上带勾 .pick-check），任一选中时后面多一个「退出折叠模式」。图片开关在当前书的图片区段
//   无效（ctx.marks.sectionable 为假：不是文件名正序）时变暗（aria-disabled，不用原生 disabled；开着的保持按下），提示写原因
//   （ctx.marks.sectionHint），点击弹出同一句提示、不切换。
//   中区以大按钮为界分成等宽的两半（.cb-half），大按钮在总控栏正中；分两行时不再等宽。
// - 右（媒体）：上一个媒体、下一个媒体（有当前曲目时在播放列表里切换，见 media/driver.mjs step）│ 播放速率、字幕（作用于文件栏显示的那个媒体：开 / 关，
//   多个字幕时弹出选择菜单，菜单与开关在 media/subtitles.mjs；没有字幕或不是媒体时变灰）、音量。本书没有媒体且没有当前曲目时除字幕外变灰。
// 速率按钮只显示一位小数的数字（不带「×」，与其他图标按钮同宽），提示与小面板里带「×」。
// 二级按钮（速率、音量、折叠模式、「⋯」）与轮换按钮的选项悬停或键盘聚焦即在按钮正上方弹出（折叠模式未开时与「⋯」点击也弹出），移开收起（ui/hoverpop.mjs）。
// 固定（布局类偏好 'cbPin'，开关在文件栏标题行最右端，filebar.mjs）：总控栏（含文件栏）停靠在阅读区底部常显（.docked，占满阅读区宽度），
// 阅读区让出它的高度（根元素的 --cbpin，style.css；视窗中心的内容不动由正文的尺寸变化处理）；底缘呼出、移开收起、Esc 与 T 都不再收起它
// （T 只开关顶部工具栏）。视频全屏时不停靠，照常由底缘弹出。
// 书名与阅读进度在顶部工具栏下方的名称区（toolbar.mjs）。三区那一行的上方是文件栏的行容器（#filebar，内容由文件栏模块放入；
// 空时 hidden、不占高度），与总控栏一起显示 / 收起、同宽：经 ctx.controlBar.fileRow 取得，显示 / 收起时派发 'controlbar'（是否显示）。
// 状态在 ctx.transport（transport.mjs）与 ctx.media（media/driver.mjs）；禁用规则在 core/control.mjs（变暗禁用，不隐藏、不移动）。
// 位置稳定：速率的数字宽度固定（一位小数），按钮禁用只变暗。窄窗口：先把左、右区的次要按钮收进本区末尾的「⋯」弹出层（.compact，仍是一行），
// 仍放不下时分两行（.stacked：中区一行，左、右区并排一行）；总控栏自身最多两行，任何宽度都不横向溢出。
import { extend } from '../core/lang.mjs';
import {
  RATES,
  RATE_STEP,
  rateOf,
  stepRate,
  rateText,
  rateLabel,
  disabledControls,
  MODES,
  arrange,
  LOOPS,
} from '../core/control.mjs';
import { make, icon } from '../ui/dom.mjs';
import { addIcons } from '../ui/icons.mjs';
import { DWELL, LEAVE } from './toolbar.mjs';
import { morePop, hoverPop } from '../ui/hoverpop.mjs';
import { cycle } from '../ui/cycle.mjs';
import { dial, volumeDial } from './controlbar-dial.mjs';

addIcons({
  'fold-exit': '<path d="M12 22v-6M12 8V2M4 12h16M15 19l-3 3-3-3M15 5l-3-3-3 3"/>',
  'sec-image':
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  'sec-media': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 9v6l5-3z" fill="currentColor"/>',
});

extend({
  tbEdgeBottom: [
    'Show the control bar at the bottom edge',
    '鼠标移到底缘时弹出总控栏',
    '下端でコントロールバーを表示',
    '아래쪽 가장자리에서 컨트롤 바 표시',
  ],
  cbScoped: [
    'Only switches within the shelf filter results',
    '仅在书架筛选结果内切换',
    '本棚の絞り込み結果の中だけで切り替え',
    '책장 필터 결과 안에서만 전환',
  ],
  cbScrollRate: ['Scroll speed', '滚动速率', 'スクロール速度', '스크롤 속도'],
  cbPlayRate: ['Playback speed', '播放速率', '再生速度', '재생 속도'],
  cbSingle: ['Single file', '单文件模式', '1 ファイルずつ表示', '한 파일씩 보기'],
  cbModeOf: ['Scroll mode: {m}', '滚动模式：{m}', 'スクロールモード：{m}', '스크롤 모드: {m}'],
  cbComic: ['Comic', '漫画', '漫画', '만화'],
  cbMixed: ['Mixed', '混合', 'ミックス', '혼합'],
  cbMedia: ['Media', '影音', 'メディア', '미디어'],
  cbMediaPrev: ['Previous media', '上一个媒体', '前のメディア', '이전 미디어'],
  cbMediaNext: ['Next media', '下一个媒体', '次のメディア', '다음 미디어'],
  cbMore: ['More', '更多', 'その他', '더 보기'],
  cbAutoScroll: ['Auto-scroll', '自动滚动', '自動スクロール', '자동 스크롤'],
  cbAutoScrollStop: ['Stop auto-scroll', '停止自动滚动', '自動スクロールを停止', '자동 스크롤 중지'],
  cbSections: ['Fold mode', '折叠模式', '折りたたみモード', '접기 모드'],
  cbSecImage: ['Image fold mode', '图片折叠模式', '画像の折りたたみモード', '이미지 접기 모드'],
  cbSecMedia: ['Audio & video fold mode', '影音折叠模式', '音声・動画の折りたたみモード', '오디오·비디오 접기 모드'],
  cbSecImageTip: [
    'fold away images outside the section bookmark ranges',
    '折叠隐藏区段书签范围外的图片',
    '区間しおりの範囲外の画像を折りたたむ',
    '구간 책갈피 범위 밖의 이미지 접기',
  ],
  cbSecMediaTip: [
    'fold away audio & video outside the section bookmark ranges',
    '折叠隐藏区段书签范围外的音视频',
    '区間しおりの範囲外の音声・動画を折りたたむ',
    '구간 책갈피 범위 밖의 오디오·비디오 접기',
  ],
  cbNamed: ['{name}: {text}', '{name}：{text}', '{name}：{text}', '{name}: {text}'],
  cbSecExit: ['Exit fold mode', '退出折叠模式', '折りたたみモードを解除', '접기 모드 해제'],
  cbNameOnly: [
    'Image section bookmarks and image fold mode only work with file name order (ascending)',
    '图片的区段书签与图片折叠模式只在「文件名正序」下可用',
    '画像の区間しおりと画像の折りたたみモードは「ファイル名の昇順」でのみ使えます',
    '이미지 구간 책갈피와 이미지 접기 모드는 「파일 이름 오름차순」에서만 쓸 수 있습니다',
  ],
  cbLoopFile: ['Loop: single file', '循环：单文件', 'ループ：1 ファイル', '반복: 파일 하나'],
  cbLoopBook: ['Loop: this book', '循环：本书', 'ループ：この本', '반복: 이 책'],
  cbLoopBooks: ['Loop: across books', '循环：跨书', 'ループ：本をまたぐ', '반복: 책 넘어'],
});

const MODE_ICON = { comic: 'mode-comic', mixed: 'mode-mixed', media: 'mode-media' },
  MODE_LABEL = { comic: 'cbComic', mixed: 'cbMixed', media: 'cbMedia' },
  LOOP_ICON = { file: 'loop-file', book: 'loop-book', books: 'loop-books' },
  LOOP_LABEL = { file: 'cbLoopFile', book: 'cbLoopBook', books: 'cbLoopBooks' };

export function install(ctx) {
  const { main, t, fmt } = ctx;
  const T = () => ctx.transport,
    M = () => ctx.media;
  const dialog = () => document.querySelector('dialog[open]');

  // ---- DOM：#controlbar 是弹出层，内含文件栏的行容器与三区那一行。
  const bar = make('div');
  bar.id = 'controlbar';
  bar.setAttribute('role', 'toolbar');
  bar.hidden = true;
  const fileRow = make('div');
  fileRow.id = 'filebar';
  fileRow.hidden = true;
  const zones = make('div', 'cb-zones');
  bar.append(fileRow, zones);
  const zone = (cls) => {
    const z = make('div', 'cb-zone ' + cls);
    zones.append(z);
    return z;
  };
  const left = zone('cb-left'),
    mid = zone('cb-mid'),
    right = zone('cb-right');
  // 图标按钮：文字只在 title 与 aria-label（label 为文案 key 或返回文字的函数）。
  const btns = {};
  function btn(id, name, label, action, cls = '') {
    const b = make('button', 'cb-btn ' + cls);
    b.type = 'button';
    b.dataset.id = id;
    b.append(icon(name));
    b.label = label;
    if (action) b.addEventListener('click', action);
    btns[id] = b;
    return b;
  }
  const setIcon = (b, name) => b.querySelector('use').setAttribute('href', '#i-' + name);
  const setLabel = (b, text) => {
    if (b.title !== text) b.title = text;
    if (b.getAttribute('aria-label') !== text) b.setAttribute('aria-label', text);
  };
  const labelOf = (b) => (typeof b.label === 'function' ? b.label() : t(b.label));
  const pressed = (b, on) => b.setAttribute('aria-pressed', String(!!on));
  const sep = () => {
    const s = make('span', 'cb-sep');
    s.setAttribute('aria-hidden', 'true');
    return s;
  };
  // 「⋯」弹出层：窄窗口时收进来的次要按钮（左、右区各一个，位于本区末尾）。悬停或键盘聚焦即在「⋯」正上方弹出，点了里面的按钮即收起
  // （速率按钮除外：它的小面板在弹出层上方接着用，与「⋯」嵌套显示）。
  const dials = [];
  function more(id) {
    const b = btn(id, 'more', 'cbMore', null, 'cb-more'),
      pop = make('div', 'cb-pop cb-more-pop');
    return { b, pop, h: morePop(b, pop) };
  }
  const closeMore = (m) => m.h.hide();

  // 左区
  const prevBook = btn('prevBook', 'book-prev', 'prev', null, 'cb-book'),
    toStart = btn('toStart', 'to-top', 'toTop', null),
    toEnd = btn('toEnd', 'to-end', 'toEnd', null),
    nextBook = btn('nextBook', 'book-next', 'next', null, 'cb-book'),
    moreL = more('moreLeft');
  prevBook.dataset.act = 'prev';
  nextBook.dataset.act = 'next';
  toStart.dataset.act = 'toStart';
  toEnd.dataset.act = 'toEnd';
  const scrollDial = dial({
    id: 'scrollRate',
    cls: 'cb-rate',
    label: () => t('cbScrollRate') + ' ' + rateLabel(T().scrollRate),
    face: (b) => {
      b.textContent = rateText(T().scrollRate);
    },
    click: () => T().setScrollRate(1),
    nudge: (d) => T().setScrollRate(stepRate(T().scrollRate, d, 'scroll')),
    slider: {
      min: RATES.scroll.min,
      max: RATES.scroll.max,
      step: RATE_STEP,
      get: () => T().scrollRate,
      set: (v) => T().setScrollRate(rateOf(v, 'scroll')),
      text: rateLabel,
    },
    presets: RATES.scroll.presets.map((v) => ({ value: v, text: rateLabel(v) })),
  });
  btns.scrollRate = scrollDial.button;

  // 中区：滚动模式、循环是轮换按钮（ui/cycle.mjs：一个按钮显示当前状态，点击轮换，悬停 / 聚焦弹出全部状态直接选，方向键左右逐个切换）。
  const cycles = [];
  const modeCycle = cycle({
    id: 'mode',
    states: MODES.map((m) => ({ value: m, icon: MODE_ICON[m] })),
    get: () => T().mode,
    set: (m) => T().setMode(m),
    label: (m) => fmt('cbModeOf', { m: t(MODE_LABEL[m]) }),
    cls: 'cb-btn',
    popCls: 'cb-pop',
  });
  const loopCycle = cycle({
    id: 'loop',
    states: LOOPS.map((v) => ({ value: v, icon: LOOP_ICON[v] })),
    get: () => T().loop,
    set: (v) => T().setLoop(v),
    label: (v) => t(LOOP_LABEL[v]),
    cls: 'cb-btn',
    popCls: 'cb-pop',
  });
  cycles.push(modeCycle, loopCycle);
  btns.mode = modeCycle.button;
  btns.loop = loopCycle.button;
  const loop = loopCycle.button;
  // 折叠模式：二级按钮（ui/hoverpop.mjs 的 hoverPop：悬停、键盘聚焦即在按钮正上方弹出）。两个开关都关时点击也弹出；
  // 任一开着时按钮是强调色的退出按钮，点击 = 两个开关都关（滚动模式不变）。弹出层：两个纯图标的开关（可多选，选中的按下并带勾，点了不收起），
  // 任一开着时后面多一个「退出折叠模式」。
  // 提示 = 名称 + 说明（如「图片折叠模式：折叠隐藏区段书签范围外的图片」）。
  const SECS = [
    ['secImage', 'sec-image', 'cbSecImage', 'sectionsImage', 'setSectionsImage', 'cbSecImageTip'],
    ['secMedia', 'sec-media', 'cbSecMedia', 'sectionsMedia', 'setSectionsMedia', 'cbSecMediaTip'],
  ];
  const anySec = () => T().sectionsImage || T().sectionsMedia;
  const exitSecs = () => {
    T().setSectionsImage(false);
    T().setSectionsMedia(false);
  };
  // 图片区段只在文件名正序下有效（ctx.marks.sectionable，marks/ 提供；没有时按有效处理）。无效时图片开关不用原生 disabled
  // （它吞掉悬停与点击）：aria-disabled + 变暗，提示写原因（ctx.marks.sectionHint，没有时用 cbNameOnly），点击弹出同一句提示、不切换。
  const sectionable = () => !ctx.current || (ctx.marks?.sectionable?.(ctx.current) ?? true);
  const nameOnlyHint = () => ctx.marks?.sectionHint?.(ctx.current) || t('cbNameOnly');
  const sections = btn('sections', 'sections', () => t(anySec() ? 'cbSecExit' : 'cbSections'), null, 'cb-secs'),
    secPop = make('div', 'cb-pop cb-sec-pop'),
    secItems = SECS.map(([id, name, label, get, set, tip]) => {
      const b = make('button', 'cb-btn cb-sec-item'),
        check = icon('check');
      b.type = 'button';
      b.dataset.id = id;
      check.classList.add('pick-check');
      b.append(icon(name), check);
      b.addEventListener('click', () => {
        if (b.getAttribute('aria-disabled') === 'true') ctx.notice(null, nameOnlyHint());
        else T()[set](!T()[get]);
      });
      secPop.append(b);
      return { b, id, label, get, tip };
    }),
    secSep = sep(),
    secExit = make('button', 'cb-btn cb-sec-exit');
  secExit.type = 'button';
  secExit.dataset.id = 'secExit';
  secExit.append(icon('fold-exit'));
  secExit.addEventListener('click', exitSecs);
  secPop.setAttribute('role', 'group');
  secPop.append(secSep, secExit);
  const secMenu = hoverPop(sections, secPop);
  sections.setAttribute('aria-haspopup', 'true');
  sections.setAttribute('aria-expanded', 'false');
  secPop.addEventListener('toggle', (e) => sections.setAttribute('aria-expanded', String(e.newState === 'open')));
  sections.addEventListener('click', () => (anySec() ? exitSecs() : secMenu.show()));
  function syncSections() {
    const on = anySec(),
      ok = sectionable();
    setIcon(sections, on ? 'fold-exit' : 'sections');
    sections.classList.toggle('exit', on);
    setLabel(sections, labelOf(sections));
    for (const s of secItems) {
      const nameOnly = s.id === 'secImage' && !ok;
      pressed(s.b, T()[s.get]);
      if (nameOnly) s.b.setAttribute('aria-disabled', 'true');
      else s.b.removeAttribute('aria-disabled');
      setLabel(s.b, fmt('cbNamed', { name: t(s.label), text: nameOnly ? nameOnlyHint() : t(s.tip) }));
    }
    secSep.hidden = secExit.hidden = !on;
    setLabel(secExit, t('cbSecExit'));
  }
  const play = btn('play', 'autoscroll', 'cbAutoScroll', () => T().toggle(), 'cb-play'),
    single = btn('single', 'single-file', 'cbSingle', () => T().setSingle(!T().single), 'cb-toggle');

  // 右区
  const mediaPrev = btn('mediaPrev', 'skip-back', 'cbMediaPrev', () => M()?.step(-1)),
    mediaNext = btn('mediaNext', 'skip-forward', 'cbMediaNext', () => M()?.step(1)),
    moreR = more('moreRight');
  const playDial = dial({
    id: 'playRate',
    cls: 'cb-rate',
    label: () => t('cbPlayRate') + ' ' + rateLabel(T().playRate),
    face: (b) => {
      b.textContent = rateText(T().playRate);
    },
    click: () => T().setPlayRate(1),
    nudge: (d) => T().setPlayRate(stepRate(T().playRate, d, 'play')),
    slider: {
      min: RATES.play.min,
      max: RATES.play.max,
      step: RATE_STEP,
      get: () => T().playRate,
      set: (v) => T().setPlayRate(rateOf(v, 'play')),
      text: rateLabel,
    },
    presets: RATES.play.presets.map((v) => ({ value: v, text: rateLabel(v) })),
  });
  btns.playRate = playDial.button;
  // 音量：与画中画面板标题行的是同一个组件（controlbar-dial.mjs volumeDial）。
  const volDial = volumeDial(ctx);
  btns.volume = volDial.button;
  // 字幕：作用于文件栏显示的那个媒体（ctx.media.target()），开关与选择菜单用字幕模块登记的同一份控件（ctx.player.add 的 'subs'）。
  const subsControl = () => ctx.player?.controls().find((x) => x.id === 'subs');
  const subsTarget = () => {
    const p = M()?.target?.()?.player ?? null;
    return p && p.state !== 'failed' ? p : null;
  };
  const subs = btn('subs', 'subtitles', 'mvSubs', () => {
    const p = subsTarget();
    if (p) subsControl()?.click?.(p, ctx.player.api, subs);
    syncSubs();
  });
  subs.dataset.control = 'subs'; // 字幕菜单按 [data-control="subs"] 判断是否点在同一个按钮上（再点一次即收起）
  dials.push(scrollDial, playDial, volDial);
  document.body.append(bar);

  // ---- 排布：按 core/control.mjs 的 arrange 把按钮（连同它的小面板）、分隔线、「⋯」放进各区与「⋯」弹出层。
  const popOf = {
    scrollRate: scrollDial.pop,
    playRate: playDial.pop,
    volume: volDial.pop,
    sections: secPop,
    mode: modeCycle.pop,
    loop: loopCycle.pop,
  };
  const parts = {
    left: { row: left, sep: sep(), more: moreL },
    mid: { row: mid },
    right: { row: right, sep: sep(), more: moreR },
  };
  // 中区的两半：大按钮之前、之后（等宽，大按钮正中）。
  const halfA = make('div', 'cb-half cb-half-a'),
    halfB = make('div', 'cb-half cb-half-b');
  let compacted = null;
  function hidePops() {
    for (const d of dials) d.hide();
    closeMore(moreL);
    closeMore(moreR);
    secMenu.hide();
    for (const x of cycles) x.hide();
  }
  function arrangeAll(compact) {
    if (compacted === compact) return;
    compacted = compact;
    hidePops();
    for (const [name, p] of Object.entries(parts)) {
      const nodes = (id) =>
        id === '|' ? [p.sep] : id === 'more' ? [p.more.b, p.more.pop] : [btns[id], ...(popOf[id] ? [popOf[id]] : [])];
      const { row, more: inMore } = arrange(name, compact);
      if (name === 'mid') {
        const k = row.indexOf('play');
        halfA.replaceChildren(...row.slice(0, k).flatMap(nodes));
        halfB.replaceChildren(...row.slice(k + 1).flatMap(nodes));
        p.row.replaceChildren(halfA, ...nodes('play'), halfB);
      } else p.row.replaceChildren(...row.flatMap(nodes));
      p.more?.pop.replaceChildren(...inMore.flatMap(nodes));
    }
    bar.classList.toggle('compact', compact);
  }
  arrangeAll(false);

  // ---- 状态显示
  const showing = () => ctx.showing(bar);
  const others = () => !!ctx.current && ctx.readingList(ctx.current).some((b) => b !== ctx.current);
  let hasMedia = false;
  function texts() {
    bar.setAttribute('aria-label', t('controlBar'));
    for (const b of Object.values(btns)) if (b.label) setLabel(b, labelOf(b));
  }
  function syncBooks() {
    const o = others(),
      scoped = !!ctx.filtering?.();
    for (const b of [prevBook, nextBook]) {
      b.disabled = !o;
      b.classList.toggle('scoped', scoped);
      setLabel(b, t(b.label) + (scoped ? ' · ' + t('cbScoped') : ''));
    }
  }
  function syncScroll() {
    toStart.disabled = ctx.atStart();
    toEnd.disabled = ctx.atEnd();
    syncSteps();
  }
  function syncSteps() {
    if (!showing()) return; // 要逐页查找，只在显示时计算
    const off = disabledControls({ mode: T().mode, hasMedia, hasTrack: !!M()?.hasTrack?.() });
    mediaPrev.disabled = off.has('mediaPrev') || !M()?.canStep(-1);
    mediaNext.disabled = off.has('mediaNext') || !M()?.canStep(1);
    syncSubs();
  }
  function syncSubs() {
    const p = subsTarget(),
      ctl = subsControl(),
      s = p && ctl?.state ? (ctl.state(p, ctx.player.api, subs) ?? {}) : { disabled: true };
    if (!p) subs.removeAttribute('aria-haspopup');
    subs.disabled = !!s.disabled;
    pressed(subs, !s.disabled && s.pressed);
    subs.label = s.label ?? 'mvSubs';
    setLabel(subs, t(subs.label));
  }
  function syncTransport() {
    hasMedia = !!M()?.hasMedia(ctx.current);
    const tr = T(),
      off = disabledControls({ mode: tr.mode, hasMedia, hasTrack: !!M()?.hasTrack?.() });
    syncSections();
    pressed(single, tr.single);
    // 自动滚动：运行中是暂停图标（再按停止）。
    setIcon(play, tr.running ? 'pause' : 'autoscroll');
    play.label = tr.running ? 'cbAutoScrollStop' : 'cbAutoScroll';
    setLabel(play, t(play.label));
    pressed(play, tr.running);
    for (const id of ['scrollRate', 'playRate', 'volume']) btns[id].disabled = off.has(id);
    // 滚动模式、循环：图标与提示随当前状态（轮换按钮自己重画）。
    for (const x of cycles) x.sync();
    loop.dataset.loop = tr.loop;
    for (const d of dials) d.sync();
    bar.dataset.mode = tr.mode;
    syncMedia();
  }
  function syncMedia() {
    volDial.sync();
    syncSteps();
  }
  function syncAll() {
    texts();
    syncBooks();
    syncTransport();
    syncScroll();
  }

  // ---- 窄窗口：一行放不下时先收次要按钮（仍一行），仍放不下再分两行（中区一行，左、右区并排一行）。
  // 中区的两半被挤得不等宽（大按钮不在正中）也算放不下。
  const overflows = () =>
    bar.scrollWidth > bar.clientWidth + 1 ||
    zones.scrollWidth > zones.clientWidth + 1 ||
    [...zones.children].some((z) => z.scrollWidth > z.clientWidth + 1) ||
    Math.abs(halfA.offsetWidth - halfB.offsetWidth) > 1;
  function fit() {
    if (bar.hidden) return;
    bar.classList.remove('stacked');
    arrangeAll(false);
    if (!overflows()) return;
    arrangeAll(true);
    if (overflows()) bar.classList.add('stacked');
  }

  // ---- 弹出与收起（底缘停留弹出，离开收起；T 与工具栏一起开关；Esc 收起）
  let showTimer = 0,
    leaveTimer = 0,
    open = false,
    auto = false; // 由底缘弹出（或指针进过栏）：指针离开后自动收起；按 T 打开的不随指针移动收起
  const cancel = () => {
      clearTimeout(showTimer);
      showTimer = 0;
    },
    stay = () => {
      clearTimeout(leaveTimer);
      leaveTimer = 0;
    };
  function show(on, edge = false) {
    stay();
    if (!on && docked()) return; // 固定时常显
    if (on) auto = edge && !docked();
    ctx.fade(bar, on);
    document.body.classList.toggle('controlbar-open', on && !docked()); // 固定时页码提示让到总控栏上方，不隐藏（style.css）
    if (on) {
      syncAll();
      fit();
    } else hidePops();
    if (on !== open) {
      open = on;
      ctx.emit('controlbar', on);
    }
  }
  // 指针在浮出的侧栏（缩略图栏、书架书签栏）上时不算：否则总控栏盖住侧栏底部的格子（同工具栏的 overSide）。
  const nearBottom = (e) => {
    const r = main.getBoundingClientRect();
    return (
      ctx.atEdge('bottom', e) &&
      e.clientX >= r.left &&
      e.clientX <= r.right &&
      !e.target?.closest?.('#panel, #shelfmarks')
    );
  };
  let scrollFrame = 0;
  main.addEventListener(
    'scroll',
    () => {
      if (showing() && !scrollFrame)
        scrollFrame = requestAnimationFrame(() => {
          scrollFrame = 0;
          syncScroll();
        });
    },
    { passive: true },
  );
  new ResizeObserver(() => {
    if (showing()) fit();
  }).observe(main); // 窗口缩放、侧栏停靠时阅读区宽度变化
  // 按钮不留焦点，F / Enter / 空格继续作用于正文；速率小面板里的滑杆、键盘操作的小面板除外。
  bar.addEventListener('click', (e) => {
    if (e.target.closest('.dial-pop') || (e.detail === 0 && e.target.closest('.hover-pop'))) return;
    main.focus();
  });
  ctx.on('select', () => {
    dock();
    if (!ctx.current) show(false);
    else setTimeout(() => (showing() ? syncAll() : syncTransport()));
  });
  ctx.on('books', () => showing() && syncBooks());
  ctx.on('synced', (book) => book === ctx.current && syncTransport());
  // 开关与模式的状态随时更新（不显示时也保持最新，开销很小）；逐页查找只在显示时更新。
  ctx.on('transport', syncTransport);
  // 图片开关是否可用（ctx.marks.sectionable）随当前书的排序变化：折叠、书签的更新途径与本书的同步都重新核对。
  ctx.on('fold', syncTransport);
  ctx.on('marks', (book) => book === ctx.current && syncSections());
  ctx.on('layout', syncSections);
  ctx.on('media', (key) => {
    if (key === 'time' || key === 'display') return;
    if (key === 'full') dock(); // 视频全屏时不停靠
    if (key === 'track') syncTransport();
    else if (key === 'current' || key === 'state') syncSteps();
    else syncMedia();
  });
  ctx.on('lang', () => showing() && (syncAll(), fit()));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && showing() && !docked()) show(false);
  });
  document.addEventListener('pointermove', (e) => {
    const mouse = e.pointerType === 'mouse' && !e.buttons;
    const low = mouse && ctx.current && nearBottom(e) && !showing() && !dialog() && ctx.get('edgeBottom', true);
    if (!low) cancel();
    else if (!showTimer)
      showTimer = setTimeout(() => {
        showTimer = 0;
        if (ctx.current && !dialog()) show(true, true);
      }, DWELL);
    if (showing() && e.pointerType === 'mouse' && !docked()) {
      if (bar.contains(e.target)) auto = true;
      if (!auto) return;
      if (bar.contains(e.target) || nearBottom(e)) stay();
      else if (!leaveTimer)
        leaveTimer = setTimeout(() => {
          leaveTimer = 0;
          if (!bar.matches(':hover') && !bar.querySelector(':focus-visible')) show(false);
        }, LEAVE);
    }
  });
  document.addEventListener('pointerout', (e) => {
    if (!e.relatedTarget) cancel();
  });
  // ---- 固定：停靠在阅读区底部常显，阅读区让出它的高度（--cbpin）。
  const PIN = 'cbPin';
  ctx.prefs?.add(PIN);
  let pinned = ctx.get(PIN, false) === true,
    isDocked = false;
  const docked = () => isDocked;
  function dock() {
    const want = pinned && !!ctx.current && !document.body.classList.contains('mv-fullvideo');
    if (want === isDocked) return;
    isDocked = want;
    bar.classList.toggle('docked', want);
    if (want) {
      show(true);
      room();
    } else {
      document.documentElement.style.removeProperty('--cbpin');
      show(false);
    }
  }
  // 阅读区让出的高度：总控栏的高度（文件栏固定时播放行始终占位，切换文件类型高度不变，filebar.mjs）。
  function room() {
    if (!isDocked) return;
    const h = Math.ceil(bar.offsetHeight) + 'px',
      root = document.documentElement.style;
    if (root.getPropertyValue('--cbpin') !== h) root.setProperty('--cbpin', h);
  }
  new ResizeObserver(room).observe(bar);
  function pin(on) {
    on = !!on;
    if (on === pinned) return;
    pinned = on;
    ctx.put(PIN, on);
    ctx.emit('controlbar', showing(), 'pin'); // 先让文件栏按固定排好（播放行占位），阅读区只让出一次最终的高度
    dock();
  }
  // 书首 / 书尾只滚动（已在首尾时变灰），切书交给两端的上一本 / 下一本；Home / End 在首尾再按一次切书的键盘行为不变（keys.mjs）。
  ctx.actions.toStart = () => {
    if (!ctx.atStart()) ctx.toStart();
  };
  ctx.actions.toEnd = () => {
    if (!ctx.atEnd()) ctx.toEnd();
  };
  texts();
  ctx.prefs?.sync('edgeBottom');
  ctx.settings.push({
    id: 'edgeBottom',
    group: 'toolbar',
    label: 'tbEdgeBottom',
    type: 'toggle',
    get: () => ctx.get('edgeBottom', true),
    set: (v) => ctx.put('edgeBottom', !!v),
  });
  // show(是否显示)：按 T 时与工具栏一起开关（keys.mjs；固定时不收起）；fileRow：文件栏的行容器；showing()：总控栏是否显示；
  // pinned()：是否开着「固定」；pin(开关)：固定 / 取消（派发 'controlbar'（是否显示, 'pin')）；docked()：是否正停靠在底部（固定且不在视频全屏）。
  ctx.controlBar = { show: (on) => show(!!on), fit, fileRow, showing, pinned: () => pinned, pin, docked };
}
