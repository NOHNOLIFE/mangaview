// 正文媒体页壳与音频卡片 DOM 组装（含视频未播封面 poster 与响应式控件收折）。
import type { Book, MediaKind, Page } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState, PlayerControl, PageNode } from './types.ts';
import { extend } from '../core/lang.ts';
import { shownName, stem } from '../core/model.ts';
import { midName } from '../ui/names.ts';
import { setIcon, setLabel, keepFocus } from '../ui/dom.ts';
import { morePop } from '../ui/hoverpop.ts';
import { audioArt } from './art.ts';
import { wave } from './wave.ts';

extend({
  mvPlay: ['Play', '播放', '再生', '재생'],
  mvPause: ['Pause', '暂停', '一時停止', '일시 정지'],
  mvMore: ['More controls', '更多控件', 'その他の操作', '더 보기'],
});
const BTN = 32,
  GAP = 2,
  PAD = 12,
  BAR_MIN = 120,
  BARS = 24;

export function install(ctx: Ctx, S: MediaState): void {
  const { t, make, icon } = ctx,
    { players, controls, decorators, api } = S;
  // 点击不夺焦点（防止之后按空格误触），设 nodrag 不拦截拖动滚动。
  function button(name: string, label: string, action: (e: MouseEvent) => unknown, cls = ''): HTMLButtonElement {
    const b = keepFocus(ctx.iconButton(name, label, action, cls));
    b.dataset.nodrag = '';
    return b;
  }

  function build(node: PageNode | null, book: Book, page: Page, kind: MediaKind): MediaPlayer {
    const host = node ?? document.createElement('div');
    if (!node) host.className = 'page';
    const el = document.createElement(kind);
    el.preload = 'metadata';
    el.controls = false;
    el.disableRemotePlayback = true;
    if (kind === 'video') {
      (el as HTMLVideoElement).playsInline = true;
      (el as HTMLVideoElement).disablePictureInPicture = true;
    }
    const p: MediaPlayer = {
      node: host,
      book,
      page,
      kind,
      el,
      state: 'idle',
      url: null,
      res: null,
      stamp: null,
      timer: 0,
      wantPlay: false,
      userPaused: false,
      done: false,
      narrow: null,
      extra: new Map(),
      by: null,
      visible: false,
      hop: false,
      _line: null,
      posEvery: 0,
      screen: null,
      lifted: false,
      subs: null,
      big: null,
      fail: null,
      card: null,
      art: null,
      wave: null,
      shell: null,
      bar: null,
      fill: null,
      knob: null,
      timeEl: null,
      clockEl: null,
      play: null,
      more: null,
      pop: null,
      moreH: null,
    };
    host.classList.add('media', kind);
    p.subs = make('div', 'mv-subs');
    p.subs.setAttribute('aria-live', 'off');
    p.big = make('span', 'mv-big');
    p.big.setAttribute('aria-hidden', 'true');
    p.big.append(icon('play'));
    if (kind === 'video') host.replaceChildren(el, poster(p), p.subs, p.big);
    else {
      shell(p);
      const full = shownName(page),
        name = midName(stem(full.slice(full.lastIndexOf('/') + 1)));
      name.title = full;
      name.dataset.nodrag = '';
      const card = make('div', 'mv-card'),
        head = make('div', 'mv-head'),
        eq = make('span', 'mv-eq');
      eq.setAttribute('aria-hidden', 'true');
      eq.append(make('i'), make('i'), make('i'), make('i'));
      head.append(icon('music'), eq, name);
      const art = audioArt(ctx, make('span'), book, page);
      const bars = make('span', 'mv-bars');
      bars.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < BARS; i++) bars.append(make('i'));
      p.subs.append(bars);
      p.wave = wave(p, bars);
      card.append(head, art, p.subs!, p.shell!);
      p.card = card;
      p.art = art;
      host.replaceChildren(card, el, p.big);
    }
    p.fail = make('div', 'mv-fail');
    p.fail.dataset.nodrag = '';
    p.fail.hidden = true;
    host.append(p.fail);
    el.volume = S.volume;
    el.muted = S.muted;
    el.defaultPlaybackRate = el.playbackRate = ctx.transport.playRate;
    S.events(p);
    posterEvents(p);
    if (node) {
      node._dispose = () => S.letGo(p);
      players.set(node, p);
    }
    decorate(p);
    render(p);
    return p;
  }
  interface Poster {
    img: HTMLImageElement;
    fresh: boolean;
    shown: boolean;
  }
  const posters = new WeakMap<MediaPlayer, Poster>();
  const showPoster = (s: Poster): void => void (s.img.hidden = !(s.fresh && s.shown));
  function fetchPoster(p: MediaPlayer, s: Poster): void {
    void ctx.frames
      .cached(p.book, p.page)
      .then((th) => {
        if (!th || !s.fresh || s.img.src === th.url) return;
        s.img.onload = () => {
          s.shown = true;
          showPoster(s);
        };
        s.img.src = th.url;
      })
      .catch(() => {});
  }
  function poster(p: MediaPlayer): HTMLImageElement {
    const img = make('img', 'mv-poster');
    img.alt = '';
    img.draggable = false;
    img.hidden = true;
    const s: Poster = { img, fresh: true, shown: false };
    posters.set(p, s);
    fetchPoster(p, s);
    return img;
  }
  // 须在 S.events(p) 之后登记，确保 loadedmetadata 在 player.ts 定位到记住位置之后执行。
  function posterEvents(p: MediaPlayer): void {
    const s = posters.get(p),
      { el } = p;
    if (!s) return;
    const done = (): void => {
      s.fresh = false;
      showPoster(s);
    };
    // 挂源后恢复记住位置触发的 seeking 不算用户主动定位，不收起 poster。
    let resumed = false;
    el.addEventListener('loadedmetadata', () => (resumed = el.seeking));
    el.addEventListener('seeking', () => {
      if (resumed) resumed = false;
      else done();
    });
    el.addEventListener('play', done);
    el.addEventListener('emptied', () => {
      if (p.state !== 'idle' || s.fresh) return;
      s.fresh = true;
      showPoster(s);
      if (!s.shown) fetchPoster(p, s);
    });
  }
  ctx.on('thumbs', (keys) => {
    for (const p of S.all()) {
      const s = posters.get(p);
      if (s?.fresh && ctx.frames.touches(p.book, p.page, keys)) fetchPoster(p, s);
    }
  });
  function shell(p: MediaPlayer): void {
    const s = make('div', 'mv-shell'),
      { bar, fill, knob } = S.makeBar(() => p),
      clockEl = S.makeTime(() => p, 'mv-time');
    const play = button('play', t('mvPlay'), () => S.press(p, 'page'), 'mv-play');
    const more = button('more', t('mvMore'), () => {}, 'mv-more'),
      pop = make('div', 'mv-pop');
    pop.dataset.nodrag = '';
    more.hidden = true;
    const moreH = morePop(more, pop);
    Object.assign(p, { shell: s, bar, fill, knob, timeEl: clockEl.box, clockEl, play, more, pop, moreH });
    s.append(play, bar, clockEl.box, more, pop);
    layoutControls(p);
  }
  function extraButton(p: MediaPlayer, c: PlayerControl): HTMLButtonElement {
    let b = p.extra.get(c);
    if (!b) {
      const nb: HTMLButtonElement = button(c.icon, t(c.label), () => c.click?.(p, api, nb), 'mv-x');
      b = nb;
      b.dataset.control = c.id;
      p.extra.set(c, b);
    }
    return b;
  }
  function secondary(p: MediaPlayer): Array<{ node: HTMLButtonElement; w: number; order: number }> {
    const list: Array<{ node: HTMLButtonElement; w: number; order: number }> = [];
    for (const c of controls)
      if (c.card !== false && (!c.kinds || c.kinds.includes(p.kind))) {
        const b = extraButton(p, c);
        if (c.secondary === false) continue;
        list.push({ node: b, w: BTN, order: c.order ?? 50 });
      }
    return list.sort((a, b) => a.order - b.order);
  }
  function primaryExtra(p: MediaPlayer): HTMLButtonElement[] {
    return controls
      .filter((c) => c.secondary === false && c.card !== false && (!c.kinds || c.kinds.includes(p.kind)))
      .map((c) => p.extra.get(c))
      .filter((b): b is HTMLButtonElement => !!b);
  }
  function layoutControls(p: MediaPlayer): void {
    if (!p.shell) return;
    const sec = secondary(p),
      W = p.shell.clientWidth,
      extra = primaryExtra(p);
    const fixed = PAD + BTN + p.timeEl!.offsetWidth + BTN + extra.length * BTN + BAR_MIN + GAP * (4 + extra.length);
    const need = fixed + sec.reduce((n, x) => n + x.w + GAP, 0),
      narrow = W > 0 && W < need;
    p.more!.before(...extra);
    if (narrow) {
      p.pop!.append(...sec.map((x) => x.node));
      p.more!.hidden = false;
    } else {
      p.more!.before(...sec.map((x) => x.node));
      p.more!.hidden = true;
      p.moreH!.hide();
    }
    p.narrow = narrow;
    p.shell.classList.toggle('narrow', narrow);
    renderControls(p);
  }
  const fitter = new ResizeObserver((entries) => {
    for (const e of entries) {
      const p = players.get(e.target.closest('.page') as Element);
      if (p) layoutControls(p);
    }
  });
  // 按总时长位数预留宽度，避免播放中数字跳动推动其他控件。
  function sizeTime(p: MediaPlayer): void {
    if (p.clockEl?.size(api.duration(p))) layoutControls(p);
  }
  function progress(p: MediaPlayer, at?: number): void {
    if (p.bar) p.clockEl!.text.textContent = S.paintBar(p, p, at);
  }
  function renderControls(p: MediaPlayer): void {
    for (const [c, b] of p.extra) {
      const s = c.state?.(p, api, b) ?? {};
      b.disabled = !!s.disabled;
      if (s.pressed != null) b.setAttribute('aria-pressed', String(!!s.pressed));
      if (s.icon) setIcon(b, s.icon);
      setLabel(b, t(s.label ?? c.label));
    }
  }
  function render(p: MediaPlayer): void {
    const on = !p.el.paused && p.state === 'ready';
    if (p.play) {
      setIcon(p.play, on ? 'pause' : 'play');
      setLabel(p.play, t(on ? 'mvPause' : 'mvPlay'));
    }
    p.node.classList.toggle('playing', on);
    p.wave?.kick();
    p.clockEl?.sync(p);
    renderControls(p);
    progress(p);
  }
  function decorate(p: MediaPlayer): void {
    for (const fn of decorators)
      try {
        fn(p);
      } catch (e) {
        console.warn(e);
      }
    progress(p);
  }
  function refreshAll(): void {
    for (const p of S.all()) {
      renderControls(p);
      decorate(p);
    }
    ctx.emit('media', 'controls');
  }
  ctx.on('lang', () => {
    for (const p of S.all()) {
      if (p.bar) {
        p.bar.setAttribute('aria-label', t('mvSeek'));
        setLabel(p.more!, t('mvMore'));
        p.clockEl!.labels();
      }
      render(p);
    }
  });
  Object.assign(S, {
    button,
    build,
    layoutControls,
    fitter,
    sizeTime,
    progress,
    render,
    decorate,
    refreshAll,
  });
}
