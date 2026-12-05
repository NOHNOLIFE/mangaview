// 外挂字幕解析、缓存、逐帧渲染与选择菜单。
import type { Book } from '../types/model.ts';
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, PlayerControl } from './types.ts';
import { withTimeout } from '../core/async.ts';
import { extend } from '../core/lang.ts';
import { fileOf, defaultSub } from '../core/model.ts';
import { subsOf } from '../core/sidecars.ts';
import { decodeSubs, parseSubs, cuesAt } from '../core/subtitles.ts';
import type { Cue } from '../core/subtitles.ts';
import { upsertByPage } from './position.ts';
import { sublist } from './sublist.ts';
import { menuKeys } from '../ui/hoverpop.ts';
import { say } from '../ui/dom.ts';

interface VideoFrameElement extends HTMLMediaElement {
  requestVideoFrameCallback?(cb: () => void): number;
  cancelVideoFrameCallback?(id: number): void;
}
type PopoverWithSource = HTMLElement & {
  showPopover(options?: { source?: HTMLElement }): void;
};
interface SubCacheEntry {
  stamp: string;
  cues: Cue[];
}
interface SubState {
  box: HTMLDivElement;
  cue: HTMLDivElement;
  file: string | null;
  cues: Cue[] | null;
  loading: boolean;
  token: number;
  frame: number;
  sig: string;
}

extend({
  mvSubs: ['Subtitles', '字幕', '字幕', '자막'],
  mvSubsNone: ['No subtitles', '没有字幕', '字幕なし', '자막 없음'],
  mvSubsOff: ['Off', '关闭', 'オフ', '끄기'],
  mvSubsUnreadable: [
    "Can't read the subtitle file",
    '无法读取字幕文件',
    '字幕ファイルを読み込めません',
    '자막 파일을 읽을 수 없습니다',
  ],
});
const CACHE = 32,
  READ = 20000;

export function install(ctx: Ctx): void {
  const { t, make, icon, get, put } = ctx;
  let on = get('subs') !== false;
  const cache = new Map<string, SubCacheEntry>(),
    state = new WeakMap<MediaPlayer, SubState>(),
    failed = new Set<string>(),
    list = sublist(ctx);
  function chosen(p: MediaPlayer): string | null {
    const list = subsOf(p.page);
    if (!list.length) return null;
    const e = p.book.subPick.find((x) => x?.page === p.page.name);
    return e && list.includes(e.f) ? e.f : defaultSub(fileOf(p.page), list);
  }
  function choose(p: MediaPlayer, file: string): void {
    const book = p.book,
      next = upsertByPage(book.subPick, new Set(book.pages.map((x) => x.name)), p.page.name, { f: file });
    if (next) {
      book.subPick = next;
      ctx.persist(book);
    }
    for (const q of ctx.player.list()) if (q.book === book && q.page === p.page) show(q);
  }
  function setup(p: MediaPlayer): SubState | null {
    let s = state.get(p);
    if (s) return s;
    const box = p.subs;
    if (!box) return null;
    const cue = make('div', 'mv-cue');
    cue.hidden = true;
    box.append(cue);
    s = { box, cue, file: null, cues: null, loading: false, token: 0, frame: 0, sig: subsOf(p.page).join('\n') };
    state.set(p, s);
    const el = p.el,
      tick = () => draw(p);
    for (const type of ['timeupdate', 'seeking', 'seeked', 'ratechange', 'pause', 'ended'])
      el.addEventListener(type, tick);
    el.addEventListener('play', () => {
      tick();
      frames(p);
    });
    el.addEventListener('emptied', () => {
      list.drop(p);
      stopFrames(p);
      s.token++;
      s.loading = false;
      s.cues = null;
      s.file = null;
      draw(p);
    });
    return s;
  }
  // 仅在有字幕可显示时挂 requestVideoFrameCallback，无字幕视频不逐帧回调主线程。
  function frames(p: MediaPlayer): void {
    const s = state.get(p),
      el = p.el as VideoFrameElement;
    if (!s || !s.cues?.length || !el.requestVideoFrameCallback || s.frame) return;
    const req = el.requestVideoFrameCallback.bind(el);
    const step = () => {
      s.frame = 0;
      draw(p);
      if (!el.paused && !el.ended && s.cues?.length) s.frame = req(step);
    };
    s.frame = req(step);
  }
  function stopFrames(p: MediaPlayer): void {
    const s = state.get(p);
    if (s?.frame) (p.el as VideoFrameElement).cancelVideoFrameCallback?.(s.frame);
    if (s) s.frame = 0;
  }
  function draw(p: MediaPlayer): void {
    const s = state.get(p);
    if (!s) return;
    const text =
      on && s.cues && p.state === 'ready'
        ? cuesAt(s.cues, p.el.currentTime)
            .map((c) => c.text)
            .join('\n')
        : '';
    if (s.cue.textContent !== text) s.cue.textContent = text;
    s.cue.hidden = !text;
  }
  async function show(p: MediaPlayer): Promise<void> {
    const s = setup(p);
    if (!s) return;
    p.node.classList.toggle('mv-nosubs', !(on && chosen(p)));
    const file = on && p.state === 'ready' ? chosen(p) : null;
    if (!file) {
      list.drop(p);
      s.cues = null;
      s.file = null;
      draw(p);
      return;
    }
    if (s.file === file && (s.cues || s.loading)) return draw(p);
    list.drop(p);
    s.file = file;
    s.cues = null;
    draw(p);
    const token = ++s.token,
      key = p.book.id + '\n' + p.page.name + '\n' + file;
    s.loading = true;
    try {
      const f = await ctx.resolver.openText(p.book, p.page, { kind: 'sub', file });
      if (!f) throw new DOMException('', 'NotFoundError');
      const stamp = f.stamp;
      let hit = cache.get(key);
      if (hit?.stamp !== stamp) {
        const text = decodeSubs(await withTimeout(f.bytes(), READ), ctx.lang, ctx.host.system.languages());
        hit = { stamp, cues: parseSubs(text, file) };
      }
      cache.delete(key);
      cache.set(key, hit);
      while (cache.size > CACHE) {
        const first = cache.keys().next().value;
        if (first === undefined) break;
        cache.delete(first);
      }
      if (token !== s.token) return;
      s.cues = hit.cues;
    } catch (e: unknown) {
      if (token !== s.token) return;
      const old = cache.get(key); // 暂时读不到时回退上次缓存
      s.cues = old?.cues ?? [];
      if (!old && !failed.has(key)) {
        failed.add(key);
        say(t('mvSubsUnreadable'));
      }
      const errName = (e as { name?: string } | null)?.name ?? '';
      if (!['NotFoundError', 'NotAllowedError', 'NotReadableError', 'TimeoutError', 'SecurityError'].includes(errName))
        console.warn(e);
    } finally {
      if (token === s.token) s.loading = false;
    }
    draw(p);
    if (!p.el.paused) frames(p);
  }
  ctx.player.decorate((p) => {
    setup(p);
    show(p);
  });
  const using = (p: MediaPlayer): Cue[] | null => {
    const s = state.get(p);
    return on && p.state === 'ready' && s?.cues?.length ? s.cues : null;
  };
  ctx.media.subs = {
    cues: using,
    open: (p, cue) => {
      const cues = using(p);
      return !!cues && list.open(p, cues, cue);
    },
  };

  const menu = make('div', 'menu-pop mv-subs-pop');
  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  menu.dataset.nodrag = '';
  document.body.append(menu);
  let owner: { p: MediaPlayer; b: HTMLButtonElement } | null = null,
    downOpen: HTMLButtonElement | null = null;
  menu.addEventListener('toggle', (e) => {
    const isOpen = (e as Event & { newState?: string }).newState === 'open';
    owner?.b.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) menu.querySelector<HTMLElement>('[aria-checked=true]')?.focus({ preventScroll: true });
    else owner = null;
  });
  menuKeys(menu, 'button');
  // 记录按下时菜单是否已为当前按钮打开，避免再点同一按钮先收起又立刻重开。
  document.addEventListener(
    'pointerdown',
    (e) => {
      const target = e.target instanceof Element ? e.target : null;
      downOpen =
        menu.matches(':popover-open') && owner && target?.closest('[data-control="subs"]') === owner.b ? owner.b : null;
    },
    true,
  );
  function item(label: string, checked: boolean, act: () => void): HTMLButtonElement {
    const b = make('button', 'sp-item');
    b.setAttribute('role', 'menuitemradio');
    b.setAttribute('aria-checked', String(checked));
    b.append(icon('check'), make('span', '', label));
    b.onclick = () => {
      const btn = owner?.b;
      menu.hidePopover();
      btn?.focus({ preventScroll: true });
      act();
    };
    return b;
  }
  function openMenu(p: MediaPlayer, btn: HTMLButtonElement): void {
    const cur = chosen(p);
    owner = { p, b: btn };
    menu.replaceChildren(
      item(t('mvSubsOff'), !on, () => setOn(false)),
      ...subsOf(p.page).map((f) =>
        item(f, on && f === cur, () => {
          if (f !== cur) choose(p, f);
          setOn(true);
        }),
      ),
    );
    const r = btn.getBoundingClientRect();
    Object.assign(menu.style, {
      left: Math.max(4, Math.min(r.left, innerWidth - 4 - Math.min(416, innerWidth - 8))) + 'px',
      top: 'auto',
      right: 'auto',
      bottom: Math.max(4, innerHeight - r.top + 6) + 'px',
    });
    try {
      (menu as PopoverWithSource).showPopover({ source: btn });
    } catch {
      menu.showPopover();
    }
  }
  function setOn(v: boolean): void {
    v = !!v;
    if (v === on) return;
    on = v;
    put('subs', on);
    apply();
  }
  function apply(): void {
    for (const p of ctx.player.list()) show(p);
    ctx.player.refresh();
  }
  ctx.prefs.runtime('subs', true);
  const control: PlayerControl = {
    id: 'subs',
    icon: 'subtitles',
    label: 'mvSubs',
    order: 20,
    card: false,
    click(p: MediaPlayer, _api, b) {
      const list = subsOf(p.page);
      if (!list.length || !b) return;
      if (list.length === 1) return setOn(!on);
      if (owner?.b === b && menu.matches(':popover-open')) return menu.hidePopover();
      if (downOpen === b) return;
      openMenu(p, b);
    },
    state(p, _api, b) {
      const n = subsOf(p.page).length;
      if (b && n > 1) b.setAttribute('aria-haspopup', 'menu');
      else b?.removeAttribute('aria-haspopup');
      return { disabled: !n, pressed: !!n && on, label: n ? 'mvSubs' : 'mvSubsNone' };
    },
  };
  ctx.player.add(control);
  const again = (book?: Book, picked = false): void => {
    let any = false;
    for (const p of ctx.player.list()) {
      const s = state.get(p),
        sig = subsOf(p.page).join('\n');
      if (!s || (book && p.book !== book) || (s.sig === sig && !picked)) continue;
      s.sig = sig;
      show(p);
      any = true;
    }
    if (any) ctx.player.refresh();
  };
  ctx.on('books', () => again());
  ctx.on('synced', (book, keys) => {
    if (keys.includes('subPick') || keys.includes('pages')) again(book, keys.includes('subPick'));
  });
}
