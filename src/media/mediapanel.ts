// 文件行悬停/聚焦播放键或时间弹出的媒体功能面板（寄存在 #controlbar 内）。
import type { Page } from '../types/model.ts';
import type { PlayScope } from '../types/prefs.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPanelTrigger } from '../core/mediapanel.ts';
import type { PlayerControlState, ReadFocus } from './types.ts';
import { extend } from '../core/lang.ts';
import { panelBox, headIcon, disabledOf, PANEL_H } from '../core/mediapanel.ts';
import { make, icon, setIcon, setLabel, keepFocus } from '../ui/dom.ts';
import { locateName, fitLines } from '../ui/names.ts';
import { isAv } from '../core/model.ts';
import { sharedPop } from '../ui/hoverpop.ts';
import { cycle } from '../ui/cycle.ts';
import { SCOPES } from '../core/playlist.ts';
import { slider, wheelOn, arrows, volumeModel } from '../reader/controlbar-dial.ts';
import { markKit } from './trackbar.ts';
import { mergeButton } from './deckmerge.ts';
import { SCOPE_ICON, SCOPE_LABEL, rateDial } from './deckview.ts';

export interface MediaPanel {
  pop: HTMLElement;
  attach(el: HTMLElement, trigger: MediaPanelTrigger): void;
  show(el: HTMLElement): void;
  hide(): void;
  open(): boolean;
  sync(force?: boolean): void;
}

extend({
  mpPanel: ['Media controls', '媒体功能', 'メディア操作', '미디어 기능'],
  mpRate: ['Playback speed', '播放速率', '再生速度', '재생 속도'],
  cbMediaPrev: ['Previous media', '上一个媒体', '前のメディア', '이전 미디어'],
  cbMediaNext: ['Next media', '下一个媒体', '次のメディア', '다음 미디어'],
});

// make() 第三参在未类型化的 ui/dom.ts 里被推成必填，此处提供强类型包装。
const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string): HTMLElementTagNameMap[K] =>
  make(tag, cls, undefined) as HTMLElementTagNameMap[K];

export function mediaPanel(ctx: Ctx, { host }: { host: HTMLElement }): MediaPanel {
  const { t } = ctx;
  const M = () => ctx.media,
    Q = () => ctx.media.queue;
  const file = (): ReadFocus | null => {
    const tg = M()?.target?.() ?? null;
    return tg && isAv(tg.kind) ? tg : null;
  };

  const pop = mk('div', 'mp');
  pop.setAttribute('role', 'group');
  pop.dataset.nodrag = '';
  const btn = (
    id: string,
    name: string,
    label: string,
    action: (e: MouseEvent) => unknown,
    cls = '',
  ): HTMLButtonElement => {
    const b: HTMLButtonElement = keepFocus(ctx.iconButton(name, t(label), action, 'mp-btn ' + cls));
    b.dataset.id = 'mp-' + id; // 面板寄存在 #controlbar 内，加 mp- 前缀避免与总控栏 data-id 冲突
    b.dataset.label = label;
    return b;
  };
  const press = (b: Element, on: unknown) => b.setAttribute('aria-pressed', String(!!on));
  const after = () => later();

  const head = mk('div', 'mp-head'),
    nameBtn = mk('button', 'mp-name') as HTMLButtonElement,
    fullBtn = btn('full', 'full-enter', 'mvFull', () => {
      const p = file()?.player;
      if (p) M().fullscreen(p);
      after();
    });
  nameBtn.type = 'button';
  nameBtn.dataset.nodrag = '';
  head.append(nameBtn, fullBtn);

  const main = mk('div', 'mp-main'),
    steps = mk('div', 'mp-group mp-steps'),
    prev = btn('prev', 'skip-back', 'cbMediaPrev', () => M()?.step(-1)),
    next = btn('next', 'skip-forward', 'cbMediaNext', () => M()?.step(1)),
    deckBtn = btn(
      'deck',
      'deck',
      'deckPanel',
      () => {
        const tg = M().target();
        if (tg) ctx.deck.entry(tg);
        after();
      },
      'mp-deck',
    );
  steps.append(prev, next, deckBtn);
  const vm = volumeModel(ctx),
    vs = slider({ slider: vm.slider, presets: [] }),
    mute = btn('mute', 'volume', 'cbMute', vm.toggleMute),
    volLine = mk('div', 'mp-group mp-vol');
  vs.range.dataset.id = 'mp-volume';
  volLine.append(mute, vs.range);
  wheelOn(volLine, vm.nudge);
  arrows(mute, vm.nudge);
  const sepOf = () => {
    const s = mk('span', 'mp-sep');
    s.setAttribute('aria-hidden', 'true');
    return s;
  };
  main.append(volLine, sepOf(), steps);

  const foot = mk('div', 'mp-foot'),
    marks = mk('div', 'mp-group mp-marks'),
    modes = mk('div', 'mp-group mp-modes');
  const kit = markKit(ctx, {
    button: (id: string, name: string, label: string, action: (e: MouseEvent) => unknown) =>
      btn(id, name, label, action),
    file,
    after,
  });
  const coverBtn = btn('cover', 'cover', 'coverHere', () => {
    ctx.actions.setCover?.(file()?.player ?? undefined);
    after();
  });
  coverBtn.dataset.slot = 'cover';
  const artBtn = btn('vart', 'video-art', 'videoArtHere', () => {
    ctx.actions.setVideoArt?.(file()?.player ?? undefined);
    after();
  });
  artBtn.dataset.slot = 'vart';
  marks.append(kit.buttons.bookmark, kit.buttons.section, coverBtn, artBtn);
  const scope = cycle({
    id: 'mp-scope',
    states: SCOPES.map((s) => ({ value: s, icon: SCOPE_ICON[s] })),
    get: () => Q().scope,
    set: (s: PlayScope) => Q().setScope(s),
    label: (s: PlayScope) => t(SCOPE_LABEL[s]),
    cls: 'icon-btn mp-btn',
  });
  keepFocus(scope.button);
  const rate = rateDial(ctx, { id: 'mp-rate', cls: 'cb-rate mp-rate' });
  pop.append(rate.pop);
  const merge = mergeButton(ctx, { root: pop, watch: false, cls: 'mp-btn' });
  merge.button.dataset.id = 'mp-merge';
  const subs = btn('subs', 'subtitles', 'mvSubs', () => {
    const p = file()?.player;
    if (p) subsControl()?.click?.(p, ctx.player.api, subs);
    sync();
  });
  subs.dataset.control = 'subs'; // 字幕菜单按 [data-control="subs"] 判断是否点击同一按钮
  delete subs.dataset.label;
  modes.append(rate.button, scope.button, merge.button, subs);
  foot.append(marks, sepOf(), modes);
  pop.append(head, main, foot);
  // 阻止滑杆点击冒泡到总控栏，保留焦点以便方向键继续调节。
  pop.addEventListener('click', (e) => {
    if (e.target instanceof Element && e.target.closest('input')) e.stopPropagation();
  });
  host.append(pop);
  const subsControl = () => ctx.player.controls().find((x) => x.id === 'subs');

  const where = new WeakMap<HTMLElement, MediaPanelTrigger>();
  const subsMenuOpen = () => !!document.querySelector('.mv-subs-pop:popover-open');
  const shared = sharedPop(pop, {
    hold: subsMenuOpen,
    fill(trigger: HTMLElement) {
      const bar = host.closest('#controlbar') ?? host,
        r = bar.getBoundingClientRect(),
        box = panelBox({ trigger: where.get(trigger) ?? 'play', bar: r, vw: innerWidth });
      pop.style.width = box.width + 'px';
      pop.style.height = PANEL_H + 'px';
      sync(true);
    },
    after(trigger: HTMLElement) {
      const bar = host.closest('#controlbar') ?? host,
        box = panelBox({ trigger: where.get(trigger) ?? 'play', bar: bar.getBoundingClientRect(), vw: innerWidth });
      pop.style.left = box.left + 'px';
      fitName();
    },
  });
  // 字幕菜单在面板 DOM 之外，收起后复查指针与焦点决定面板是否收起。
  document.addEventListener(
    'toggle',
    (e) => {
      if (
        (e as Event & { newState?: string }).newState === 'closed' &&
        e.target instanceof Element &&
        e.target.matches('.mv-subs-pop')
      )
        setTimeout(() => shared.check?.());
    },
    true,
  );
  function attach(el: HTMLElement, trigger: MediaPanelTrigger): void {
    where.set(el, trigger);
    shared.attach(el);
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' || !shared.open()) return;
      const first = [...pop.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].find((b) => b.offsetParent); // 排除面板内折叠弹层里的隐藏按钮
      if (!first) return;
      e.preventDefault();
      e.stopPropagation();
      first.focus();
    });
  }
  const open = (): boolean => shared.open();
  function hide(): void {
    shared.hide(false);
    for (const x of [rate, scope, merge]) x.hide();
  }

  let shown: Page | null = null;
  function fitName(): void {
    const n = nameBtn.firstChild;
    if (n) fitLines(n as HTMLElement);
  }
  function sync(force = false): void {
    if (!force && !open()) return;
    const f = file();
    if (!f) return hide();
    const p = f.player,
      failed = p?.state === 'failed';
    if (f.page !== shown || force) {
      locateName(f, M().follow, { lines: 2, lead: icon(headIcon(f.kind)), button: nameBtn });
      shown = f.page;
      if (open()) fitName();
    }
    const look = ctx.deck.look(f);
    press(deckBtn, look.pressed);
    setLabel(deckBtn, t(look.label));
    const off = disabledOf({
      kind: f.kind,
      failed,
      canPrev: !!M().canStep(-1),
      canNext: !!M().canStep(1),
      canCover: !!ctx.canSetCover?.(p ?? undefined),
    });
    const isFull = !!M().isFull?.(p);
    fullBtn.disabled = off.has('full');
    press(fullBtn, isFull);
    setIcon(fullBtn, isFull ? 'full-exit' : 'full-enter');
    setLabel(fullBtn, t(isFull ? 'mvExitFull' : 'mvFull'));
    prev.disabled = off.has('prev');
    next.disabled = off.has('next');
    vs.sync(t('cbVolume'));
    setIcon(mute, M().volIcon());
    press(mute, M().muted);
    setLabel(mute, t(M().muted ? 'cbUnmute' : 'cbMute'));
    rate.sync();
    kit.states();
    const origin: HTMLButtonElement = kit.buttons.origin;
    if (origin.hidden !== !origin.isConnected) origin.hidden ? origin.remove() : marks.append(origin);
    coverBtn.disabled = off.has('cover');
    setLabel(coverBtn, t('coverHere'));
    artBtn.disabled = f.kind !== 'video' || failed || !ctx.canSetVideoArt?.(p ?? undefined);
    setLabel(artBtn, t('videoArtHere'));
    scope.sync();
    merge.refresh();
    const ctl = subsControl(),
      s: PlayerControlState = p && ctl?.state ? (ctl.state(p, ctx.player.api, subs) ?? {}) : { disabled: true };
    if (!p) subs.removeAttribute('aria-haspopup');
    subs.disabled = !!s.disabled || failed;
    press(subs, !s.disabled && s.pressed);
    setLabel(subs, t(s.label ?? 'mvSubs'));
    pop.setAttribute('aria-label', t('mpPanel'));
  }
  let frame = 0;
  function later(): void {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        sync();
      });
  }
  ctx.on('media', (key) => key !== 'time' && key !== 'display' && sync());
  for (const key of ['transport', 'queue', 'marks', 'range', 'fold', 'select'] as const) ctx.on(key, () => sync());
  ctx.on('lang', () => {
    if (!open()) return;
    merge.refresh(true);
    sync(true);
  });
  return { pop, attach, show: (el) => shared.show(el), hide, open, sync };
}
