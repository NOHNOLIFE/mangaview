// 媒体画面的同一套交互：页内视频（含全屏）、音频卡片与播放器面板的内容区都经这里的登记（ctx.media.surface）接入，表现与逻辑相同：
// - 单击（没有拖动）= 播放 / 暂停这块画面的播放器；
// - 按住横向拖动 = 快进 / 快退：经全局拖动滚动（ui/dragscroll.ts sideways）接入，方向判定与换算见 core/scrub.ts，
//   判定为横向后不滚动、不触发点击、没有惯性；拖动中提示浮层显示方向图标与落点时间（按整秒变化），松手才定位（拖动中不读盘），Esc 取消。
//   在进度条画出来的那条时间轴上拖（合并进度条时跨文件），到两端即停。
//   偏移的规则（起步 ±2 秒、距离阈值）见 core/scrub.ts。
//   只对当前曲目（选中的媒体）、时长已知的生效；其他媒体上同样接手这个手势但什么也不做（横向拖动不定位、不算点击），竖向照常；
//   字幕文字上也一样（有字幕的音频卡片也能拖动快进时间）；
// - 按住右键横向拖动 = 松手时按方向跳到上一条 / 下一条字幕的开始时间：命中范围与左键的快进 / 快退完全相同（同一套登记），只对当前曲目生效
//   （像滑动屏幕：向左拖下一条、向右拖上一条，与快进 / 快退的方向相反；一次拖动只跳一条，规则见 core/subtitles.ts cueDir、cueStep），
//   拖动中提示要跳到哪里（没有字幕时提示缺少字幕，到头时提示没有上一条 / 下一条），Esc 取消。右键竖向拖动什么也不做；
//   判定为横向后松手不再弹出右键的其他动作（书签面板），由 ui/dragscroll.ts 拦下这次 contextmenu；没有拖动的右键照常；
// - 字幕文字（.mv-cue，只有它在字幕容器里接收指针）上，当前曲目有字幕时：单击 = 打开字幕列表（subtitles.ts 的
//   ctx.media.subs.open，sublist.ts）。不是当前曲目的媒体上的字幕与画面的其他地方一样；
// - 提示显示在这块画面所在处（登记时给出的浮层，hud.ts）。
// 各处的差异只作为登记的参数：surface(根元素, opts) → 注销函数。按下 / 点击归包含它的最近一个登记：
//   player(元素)：元素所在画面的播放器，不属于任何画面为 null（必填）；
//   seek(按下事件, 播放器)：按在这里能否横向定位（命中区域），默认能；
//   play(元素, 播放器)：单击这里是否播放 / 暂停，默认是（不是时点击仍算这块画面的，不再往外分派）；
//   width(播放器)：换算按哪个元素的宽度，默认根元素；
//   scroll(播放器)：竖向拖动是否照常滚动，默认否（什么也不做）；
//   hud(播放器)：提示浮层，默认阅读界面的（S.hud）；
//   press(播放器)：单击的动作，默认后台播放 / 暂停（driver.ts press）；
//   tap：为真时自己监听根元素上的点按（ui/dragscroll.ts tap）；
//   否则由外层分派：ctx.media.tap(元素) 处理点击并返回它是否属于画面（正文的点按先问这里，不是才翻屏，reader/nav.ts）。
// 正文（#reader）的登记在这里：视频是整个画面，音频是卡片的字幕区（容器不接收指针，按矩形判断）可定位；卡片上单击等同它自己的播放键
// （不是当前曲目时，字幕文字上也一样），控件（壳）上不动作；带 data-nodrag 的元素、播不了的不接手；
// 竖向拖动滚动正文，全屏的视频除外（什么也不做，不滚动背后的正文）；提示在阅读区（全屏时在全屏的播放器里）。
// 播放器面板的登记在 deckview.ts：当前曲目，整个内容区（按钮除外），竖向拖动不滚动，提示在面板自己的浮层里。
import type { Ctx } from '../types/ctx.ts';
import type { MediaHud, MediaPlayer, MediaState, MediaSurfaceOptions } from './types.ts';
import { extend } from '../core/lang.ts';
import { clock } from '../core/model.ts';
import { offset } from '../core/scrub.ts';
import { length, has, toAxis, stepBy, atEdge } from '../core/timeline.ts';
import { cueDir, cueStep } from '../core/subtitles.ts';
import { sideways, tap } from '../ui/dragscroll.ts';

extend({
  mvCuePrev: ['Previous subtitle', '上一条字幕', '前の字幕', '이전 자막'],
  mvCueNext: ['Next subtitle', '下一条字幕', '次の字幕', '다음 자막'],
  mvCueNoPrev: ['No previous subtitle', '没有上一条字幕', '前の字幕はありません', '이전 자막 없음'],
  mvCueNoNext: ['No next subtitle', '没有下一条字幕', '次の字幕はありません', '다음 자막 없음'],
  mvCueMissPrev: [
    "No subtitles: can't go to the previous subtitle",
    '缺少字幕，无法跳到上一条字幕',
    '字幕がないため前の字幕へ移動できません',
    '자막이 없어 이전 자막으로 이동할 수 없음',
  ],
  mvCueMissNext: [
    "No subtitles: can't go to the next subtitle",
    '缺少字幕，无法跳到下一条字幕',
    '字幕がないため次の字幕へ移動できません',
    '자막이 없어 다음 자막으로 이동할 수 없음',
  ],
});

interface ResolvedSurfaceOptions {
  player(el: Element): MediaPlayer | null;
  seek(e: PointerEvent, p: MediaPlayer): boolean;
  play(el: Element, p: MediaPlayer): boolean;
  width(p: MediaPlayer): Element;
  scroll(p: MediaPlayer): boolean;
  hud(p: MediaPlayer): MediaHud;
  press(p: MediaPlayer): void;
  tap?: boolean;
}
interface SidewaysSession {
  el: Element;
  fixed: boolean;
  move(dx: number, dy?: number): void;
  end(): void;
  cancel(): void;
}

export function install(ctx: Ctx, S: MediaState): void {
  const { api } = S,
    { t } = ctx;
  const areas = new Map<Element, ResolvedSurfaceOptions>(); // 根元素 → 参数
  const elOf = (t: EventTarget | null | undefined): Element | null =>
    t instanceof Element ? t : t instanceof Node ? t.parentElement : null;
  const areaOf = (t: Element | null): Element | null => {
    for (let el: Element | null = t; el; el = el.parentElement) if (areas.has(el)) return el;
    return null;
  };
  function surface(root: Element, o: MediaSurfaceOptions): () => void {
    const opts: ResolvedSurfaceOptions = {
      seek: () => true,
      play: () => true,
      width: () => root,
      scroll: () => false,
      hud: () => S.hud,
      press: (p) => S.press(p, 'page'),
      ...o,
    };
    areas.set(root, opts);
    const untap = o.tap ? (tap(root as HTMLElement, (_e: MouseEvent, down: PointerEvent) => click(down.target))) : null;
    return () => {
      if (areas.get(root) === opts) areas.delete(root);
      untap?.();
    };
  }
  // 当前曲目上、有字幕时被按到的字幕文字（没有为 null）。
  const cueAt = (el: Element, p: MediaPlayer): Element | null =>
    p === S.track && ctx.media.subs.cues(p) ? (el.closest('.mv-cue') ?? null) : null;
  // 点击：属于某块画面时按它的规则播放 / 暂停（字幕文字上是打开字幕列表），返回 true。
  function click(target: EventTarget | null): boolean {
    const el = elOf(target),
      root = areaOf(el);
    if (!el || !root) return false;
    const o = areas.get(root)!,
      p = o.player(el);
    if (!p) return false;
    if (p.state === 'failed') return true;
    const cue = cueAt(el, p);
    if (cue && ctx.media.subs.open(p, cue)) return true;
    if (o.play(el, p)) o.press(p);
    return true;
  }
  // 横向定位的会话：p 为当前曲目，el 为捕获指针、按其宽度换算的元素，hud 为提示浮层，fixed 为竖向拖动不滚动。
  function session(p: MediaPlayer, el: Element, hud: MediaHud, fixed: boolean): SidewaysSession {
    // 在进度条画出来的那条时间轴上拖（keys.ts axisOf：合并进度条时跨文件，到两端即停）。
    const tl = S.axisOf(p),
      L = length(tl),
      u0 = toAxis(tl, p.book, p.page, api.time(p)) ?? 0,
      width = el.getBoundingClientRect().width;
    let off: number | null = null,
      to = u0,
      shown = '';
    return {
      el,
      fixed,
      move(dx) {
        off = offset(dx, width, L, off);
        to = off ? stepBy(u0, off, L) : u0;
        const icon = off < 0 ? 'rewind' : 'fast-forward',
          text = clock(off > 0 && atEdge(to, 1, L) ? L : to);
        if (icon + text === shown) return; // 按整秒变化：同一秒内不重画
        shown = icon + text;
        hud.show(icon, text, null, 0);
      },
      end() {
        hud.hide(700);
        if (!off || to === u0) return;
        const now = S.track,
          cur = now && has(tl, now.book, now.page) ? now : S.all().includes(p) ? p : null;
        if (cur) S.axisGo(tl, to, cur);
      },
      cancel() {
        if (shown) hud.hide(0);
      },
    };
  }
  // 右键横向拖动的会话：方向随位移（cueDir：向左拖下一条、向右拖上一条，拖回另一侧即换方向），松手时按当时的播放位置跳到上一条 / 下一条的开始时间。
  // 当前曲目没有（或关着）字幕时只提示缺少字幕。
  function cueSession(p: MediaPlayer, el: Element, hud: MediaHud, fixed: boolean): SidewaysSession {
    let dir = 0;
    const cuesOf = () => ctx.media.subs.cues(p) ?? null;
    const goal = (): number | null => {
      const cues = cuesOf(),
        i = cues ? cueStep(cues, api.time(p), dir) : -1;
      return cues && i >= 0 ? cues[i].start : null;
    };
    return {
      el,
      fixed,
      move(dx) {
        const d = cueDir(dx, dir);
        if (d === dir) return;
        dir = d;
        const to = goal(),
          text = !cuesOf()
            ? t(d < 0 ? 'mvCueMissPrev' : 'mvCueMissNext')
            : to == null
              ? t(d < 0 ? 'mvCueNoPrev' : 'mvCueNoNext')
              : t(d < 0 ? 'mvCuePrev' : 'mvCueNext') + ' → ' + clock(to);
        hud.show(d < 0 ? 'rewind' : 'fast-forward', text, null, 0);
      },
      end() {
        hud.hide(700);
        const to = dir ? goal() : null;
        if (to != null && S.all().includes(p)) S.seek(p, to);
      },
      cancel() {
        if (dir) hud.hide(0);
      },
    };
  }
  sideways({
    grab(e: PointerEvent): SidewaysSession | null {
      const t = elOf(e.target),
        root = areaOf(t);
      if (!t || !root) return null;
      const o = areas.get(root)!,
        p = o.player(t);
      if (!p || p.state === 'failed' || !o.seek(e, p)) return null;
      const el = o.width(p),
        fixed = !o.scroll(p),
        idle: SidewaysSession = { el, fixed, move() {}, end() {}, cancel() {} };
      // 右键：当前曲目上跳字幕；其他媒体上横向拖动什么也不做（不弹右键菜单的动作），竖向本来就不滚动。
      if (e.button === 2) return p === S.track ? cueSession(p, el, o.hud(p), fixed) : idle;
      // 左键：不是当前曲目（或时长未知）时横向拖动什么也不做。
      if (p !== S.track || !api.duration(p)) return idle;
      return session(p, el, o.hud(p), fixed);
    },
  });

  // ---- 正文里的媒体页
  const inside = (r: DOMRect, e: PointerEvent): boolean =>
    e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  surface(ctx.main, {
    player: (t) => S.playerOf(t.closest('.page.media')),
    seek: (e, p) =>
      !elOf(e.target)?.closest('[data-nodrag]') && (p.kind !== 'audio' || inside(p.subs!.getBoundingClientRect(), e)),
    play: (t) => !t.closest('.mv-shell'),
    width: (p) => p.node,
    scroll: (p) => S.full !== p,
  });
  ctx.media.surface = surface;
  ctx.media.tap = click;
}
