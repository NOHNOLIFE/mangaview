// 播放器模式管理：接管 #deckLayer、应用窗口外框联动与跨重载/重启续接。
import { extend } from '../core/lang.ts';
import { pageKind } from '../core/model.ts';
import { prefix } from '../core/prefs.ts';
import { entry as decide, screenArea, deckRect, backRect, lastState, usableRect, restoreRect } from '../core/deck.ts';
import type { DeckLastState } from '../core/deck.ts';
import { isFrozen, storage } from '../core/store.ts';
import { install as viewer } from './deckview.ts';
import type { Ctx } from '../types/ctx.ts';
import type { LockHost, WindowHost } from '../types/platform.ts';
import type { WindowRect, WindowSize } from '../types/prefs.ts';
import type { DeckFile, DeckFrame, DeckLook, DeckViewHandle, MediaFileRef } from './types.ts';

extend({
  deckClose: ['Exit player mode', '退出播放器模式', 'プレーヤーモードを終了', '플레이어 모드 종료'],
});
const FRAME_KEY = 'deckWindow',
  MODE = prefix + 'deckMode',
  LAST = prefix + 'deckLast',
  WINDOW_LOCK = 'mangaview-window',
  SAVE_AFTER = 500,
  VEIL_MS = 240;

interface ModeRecord {
  before: WindowRect | null;
}

const area = (): WindowRect | null => screenArea(globalThis.screen);
// 自动化测试通过替换 ctx.deck.frame 接管窗口缩放（无头浏览器标签页里原生 can() 为假）。
const realFrame = ({ can, rect, apply }: WindowHost['frame']): DeckFrame => ({ can, rect, apply });
function recorded(): ModeRecord | null {
  try {
    return JSON.parse(storage().session.get(MODE) ?? 'null') as ModeRecord | null;
  } catch {
    return null;
  }
}
function record(v: ModeRecord | null): void {
  try {
    if (v) storage().session.set(MODE, JSON.stringify(v));
    else storage().session.remove(MODE);
  } catch {}
}
function remembered(): DeckLastState | null {
  try {
    return lastState(JSON.parse(storage().kv.get(LAST) ?? 'null'));
  } catch {
    return null;
  }
}
// 共享锁不释放，持有到窗口关闭或重载，以此判断是否为当前唯一窗口。
async function firstWindow(locks: LockHost | null): Promise<boolean> {
  if (!locks) return true;
  const held = await locks.holders(WINDOW_LOCK);
  void locks.request(WINDOW_LOCK, { mode: 'shared' }); // 不释放：持有到窗口关闭或重新载入
  return !held;
}
// window.open 会继承打开者的 sessionStorage，仅刷新或前进/后退才续接播放器模式。
const reloaded = (): boolean => {
  const nav = performance.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined;
  const t = nav?.type;
  return t === 'reload' || t === 'back_forward';
};
// 进入时不设为 inert 的顶层/辅助元素
const KEEP = 'dialog,script,svg.sprite,#notice,#mv-park,#win-drag,[popover]';

export function install(ctx: Ctx): void {
  const mount = viewer(ctx);
  const P: {
    view: DeckViewHandle | null;
    before: WindowRect | null;
    frame: WindowRect | null;
    focus: Element | null;
    inert: HTMLElement[];
    saving: number;
  } = { view: null, before: null, frame: null, focus: null, inert: [], saving: 0 };
  const layer = ctx.make('div');
  layer.id = 'deckLayer';
  layer.hidden = true;
  document.body.append(layer);
  ctx.prefs.add(FRAME_KEY);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)'),
    veil = ctx.make('div');
  veil.id = 'deckVeil';
  const Q = () => ctx.media.queue,
    stage = () => ctx.media.stage,
    frame = () => ctx.deck.frame;
  ctx.deck = {
    get on() {
      return !!P.view;
    },
    enter,
    exit,
    entry: act,
    look,
    play,
    mount,
    frame: realFrame(ctx.host.windows.frame),
  };

  function look(): DeckLook {
    const on = !!P.view;
    return { pressed: on, label: on ? 'deckClose' : 'deckPanel' };
  }
  function act(file?: DeckFile | null): void {
    const w = decide({ on: !!P.view, kind: file?.kind ?? null });
    if (w === 'exit') return exit();
    enter(w === 'play' ? (file ?? null) : null);
  }
  function startOn(file: MediaFileRef): void {
    const tr = Q().track();
    if (!tr || tr.book !== file.book || tr.page !== file.page) Q().play({ book: file.book, page: file.page });
    else if (!Q().playing()) Q().toggle();
  }
  function play(file?: MediaFileRef | null): void {
    const kind = file?.page && pageKind(file.page);
    if (!file || (kind !== 'video' && kind !== 'audio')) return;
    if (P.view) startOn(file);
    else enter(file);
  }

  function enter(file: DeckFile | null = null, resume = false, at: WindowRect | null = null): void {
    if (P.view) {
      if (file) startOn(file);
      return;
    }
    if (ctx.transport.running) ctx.transport.stop();
    const full = ctx.player.list().find((p) => ctx.media.isFull(p));
    if (full) ctx.media.fullscreen(full);
    ctx.flush();
    for (const el of document.querySelectorAll<HTMLElement>(':popover-open')) {
      try {
        el.hidePopover();
      } catch {}
    }
    P.focus = document.activeElement;
    const can = frame().can();
    if (resume) P.before = recorded()?.before ?? null;
    else {
      P.before = can ? frame().rect() : null;
      record({ before: P.before });
    }
    layer.hidden = false;
    P.inert = [...document.body.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== layer && !el.inert && !el.matches(KEEP),
    );
    for (const el of P.inert) el.inert = true;
    ctx.view.pause();
    P.view = mount(layer, { keys: window, resize: can });
    stage().take(P.view.screen);
    if (file) startOn(file);
    P.frame = at;
    const to = !can
      ? null
      : resume
        ? restoreRect(at, frame().rect(), area())
        : P.before
          ? deckRect(ctx.get(FRAME_KEY), P.before, area())
          : null;
    if (to) frame().apply(to);
    window.addEventListener('resize', onResize);
    if (!resume) {
      keepLast();
      transition();
    }
    changed();
  }

  function exit(): void {
    const view = P.view;
    if (!view) return;
    P.view = null;
    window.removeEventListener('resize', onResize);
    clearTimeout(P.saving);
    P.saving = 0;
    const before = P.before;
    P.before = P.frame = null;
    if (before && frame().can()) {
      const cur = frame().rect();
      keepSize(cur);
      const back = backRect(before, cur, area());
      if (back) frame().apply(back);
    }
    record(null);
    view.destroy();
    stage().drop();
    layer.hidden = true;
    for (const el of P.inert) el.inert = false;
    P.inert = [];
    ctx.view.resume();
    const back = P.focus;
    P.focus = null;
    if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus({ preventScroll: true });
    else ctx.main.focus({ preventScroll: true });
    keepLast();
    transition();
    changed();
  }

  // 清除、导入数据期间（isFrozen）禁止写入持久化记录。
  function keepLast(): void {
    if (isFrozen()) return;
    try {
      if (!P.view) {
        storage().kv.remove(LAST);
        return;
      }
      if (frame().can()) {
        const now = frame().rect();
        if (usableRect(now)) P.frame = now;
      }
      storage().kv.set(LAST, JSON.stringify({ before: P.before, frame: P.frame }));
    } catch {}
  }

  // 遮住窗口改尺寸期间的重排，停片刻后淡出。
  function transition(): void {
    for (const a of veil.getAnimations()) a.cancel();
    veil.remove();
    if (reduced.matches || ctx.host.windows.isHidden()) return;
    document.body.append(veil);
    const fade = veil.animate([{ opacity: 1 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], {
      duration: VEIL_MS,
      easing: 'ease-out',
    });
    fade.onfinish = () => veil.remove();
  }

  function onResize(): void {
    clearTimeout(P.saving);
    P.saving = setTimeout(save, SAVE_AFTER);
  }
  function save(): void {
    P.saving = 0;
    if (P.view && P.before && frame().can()) keepSize(frame().rect());
    keepLast();
  }
  function keepSize({ width, height }: WindowSize): void {
    ctx.put(FRAME_KEY, { width, height });
  }
  ctx.host.windows.onPageHide(() => (P.saving ? save() : keepLast()));

  function changed(): void {
    ctx.emit('media', 'deck');
    ctx.player.refresh();
  }
  ctx.on('media', (key) => {
    if (key === 'display') ctx.player.refresh();
  });

  const first = firstWindow(ctx.host.windows.locks),
    refreshed = reloaded() ? recorded() : null;
  if (!refreshed) record(null);
  (async () => {
    // 仅刷新或最后关闭的唯一窗口才恢复，避免多窗口副本误入播放器模式。
    const alone = await first,
      last = !refreshed && alone ? remembered() : null;
    if (!refreshed && !last) return;
    for (let i = 0; i < 200 && !ctx.started; i++) await new Promise<void>((r) => setTimeout(r, 50));
    if (!ctx.started || P.view) return;
    if (last) record({ before: last.before });
    enter(null, true, last?.frame ?? null);
  })();

  ctx.player.add({
    id: 'deck',
    icon: 'deck',
    label: 'deckPanel',
    order: 30,
    kinds: ['audio'],
    click: (p) => act(p),
    state: () => look(),
  });
  ctx.keys.push({
    down(e) {
      if (e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return false;
      e.preventDefault();
      if (!e.repeat) act(ctx.media.target());
      return true;
    },
  });
}
