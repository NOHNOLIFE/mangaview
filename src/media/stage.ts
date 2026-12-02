// 后台播放的停放与当前曲目的画面的显示位置（ctx.media.stage）。当前曲目的选择在 track.ts，阅读焦点在 readfocus.ts。
// - 后台播放：当前曲目的播放器脱离正文的虚拟列表存活。正文回收它所在的页时（view.ts release → letGo）不释放，而是把页的内容收进一个
//   不在文档里的节点（unhost），媒体元素移到主文档里隐藏的停放处（#mv-park），继续播放、保持源；该页再出现在正文里时（hooks.media → host）
//   把内容和媒体元素放回页里，不重新加载、不中断。其余播放器照旧：离开视窗卸载源，页被回收即释放（dispose）。
//   播放列表接续到不在正文里的文件（别的书里的、没滚到的）时，播放器不经正文直接建出来（shell.ts build(null, …)），同样停放。
//   不在正文里的播放器只能是当前曲目：换成别的当前曲目时，停放中的原曲目随即释放。
// - 显示位置（ctx.media.stage）：播放器模式开着，当前曲目的画面就在面板里（登记的容器）；关着就在页内（页不在正文里时停放）。
//   画面是媒体元素与字幕容器（p.el、p.subs）：移出时包进一个 div.mv-screen（另带 .video / .audio 类）放进容器，页内原位置不显示它们；收回时放回原处、移除 .mv-screen。
//   搬动都在同一任务内同步完成，优先用 moveBefore（保持播放状态）。
//   - stage.where() → 'page' | 'out'：当前曲目的画面现在在哪里（'out' 时在 stage.container 里）；
//   - stage.container：登记的容器（没有为 null）；
//   - stage.take(容器)：登记容器并把当前曲目的画面移进去（没有当前曲目时只登记，之后成为当前曲目的直接进去，换当前曲目也一样）；
//   - stage.drop()：画面收回页内并注销容器；
//   - stage.screen()：当前曲目在容器里的 .mv-screen，没有为 null。
//   位置变化（含换了当前曲目、画面换了一个 .mv-screen）时派发 ctx.emit('media', 'display')。
//   换当前曲目时 select(p, 原因, {stay: true})（播放列表里的切换、接续、移除）保持原来的位置；其余方式开始播放新的曲目时，登记着容器就进容器，
//   只有视频全屏（{page: true}）时在页内显示。
// - 视频全屏期间（S.full，fullscreen.ts）当前曲目不在正文里时（别的书里、没滚到的），lift(p) 把它的页节点临时挂到阅读区里
//   （铺满窗口显示），unlift(p) 取下（媒体元素先回停放处）；该页回到正文时 host 一并接手。playerOf(页节点) 找节点对应的播放器（含这种情况）。
import type { Ctx } from '../types/ctx.ts';
import type { MediaPlayer, MediaState, PageNode, StageWhere } from './types.ts';
import { artBook } from './art.ts';

interface MoveBeforeNode extends Node {
  moveBefore?(child: Node, before: Node | null): void;
}

export function install(ctx: Ctx, S: MediaState): void {
  const { main, make } = ctx,
    { players } = S;
  const park = make('div');
  park.id = 'mv-park';
  park.setAttribute('aria-hidden', 'true');
  document.body.append(park);
  const stage: { where: StageWhere; out: HTMLElement | null } = { where: 'page', out: null };
  const hosted = (p: MediaPlayer | null | undefined): boolean => !!p && players.get(p.node) === p;
  const changed = (): void => ctx.emit('media', 'display');
  // 换当前曲目 p 时画面放哪里：登记着容器（播放器模式）就在容器里，page 为 true（全屏）时在页内。
  function choose(_p: MediaPlayer | null, page: boolean): void {
    stage.where = !page && !S.full && stage.out ? 'out' : 'page';
  }

  // ---- 搬动：两头都在文档里时用 moveBefore（不重新加载、不中断），否则 insertBefore（同一任务内移回文档的媒体不会被暂停）。
  function move(child: Node, parent: Node, before: Node | null = null): void {
    if (child.parentNode === parent && child.nextSibling === before) return;
    const mb = (parent as MoveBeforeNode).moveBefore;
    if (mb && child.isConnected && parent.isConnected)
      try {
        mb.call(parent, child, before);
        return;
      } catch {
        // 退回普通插入
      }
    parent.insertBefore(child, before);
  }
  // 页内的原位置：视频的画面、字幕层在页节点里大播放键之前；音频的字幕区在卡片里壳之前，媒体元素在大播放键之前。
  function home(p: MediaPlayer, withEl: boolean): void {
    if (p.kind === 'video') {
      move(p.subs!, p.node, p.big);
      if (withEl) move(p.el, p.node, p.subs);
    } else {
      if (p.card) move(p.subs!, p.card, p.shell);
      if (withEl) move(p.el, p.node, p.big);
    }
  }
  // 按状态放好媒体元素与字幕容器：外部容器里（当前曲目且 where 为 'out'）、页里（在正文里）、停放处（不在正文里，字幕容器留在页的内容里）。
  function seat(p: MediaPlayer): void {
    const out = p === S.track && stage.where === 'out' && stage.out;
    if (out) {
      const scr = (p.screen ??= make('div', 'mv-screen ' + p.kind));
      if (scr.parentNode !== out) out.append(scr);
      move(p.el, scr);
      move(p.subs!, scr);
      p.node.classList.add('mv-out');
      return;
    }
    p.node.classList.remove('mv-out');
    if (hosted(p) || p.lifted) home(p, true);
    else {
      home(p, false);
      move(p.el, park);
    }
    p.screen?.remove();
  }
  // 停放中的播放器回到正文的页节点 node：页的内容、类名一起搬过去，媒体元素放回原处（或留在外部容器里）。
  function host(p: MediaPlayer, node: PageNode): void {
    const old = p.node;
    for (const c of old.classList) if (c !== 'mv-focus') node.classList.add(c);
    node.replaceChildren(...old.childNodes);
    if (p.lifted) {
      p.lifted = false;
      old.remove(); // 全屏时临时挂在阅读区里的节点（lift）
    }
    p.node = node;
    players.set(node, p);
    node._dispose = () => letGo(p);
    seat(p);
    if (p.art) ctx.coverBg(p.art, artBook(p.book, p.page)); // 停放期间封面可能换了（'cover' 事件只更新文档里的）
    S.render(p);
  }
  // 正文回收当前曲目的页：媒体元素先移到停放处（仍在文档里，不中断），页的内容收进不在文档里的节点。
  function unhost(p: MediaPlayer): void {
    if (S.full === p) S.leaveFull();
    const node = p.node,
      keep: PageNode = make('div');
    for (const c of node.classList) if (c !== 'mv-focus') keep.classList.add(c);
    players.delete(node);
    p.node = keep;
    p.visible = false;
    if (p.el.parentNode === node) move(p.el, park);
    keep.append(...node.childNodes);
  }
  // 正文回收一页（view.ts release 经 node._dispose）：当前曲目停放，其余释放。
  function letGo(p: MediaPlayer): void {
    if (p === S.track && p.state !== 'failed') unhost(p);
    else S.dispose(p);
  }
  // 释放播放器时：移除停放处、外部容器里的媒体元素与 .mv-screen。
  function unpark(p: MediaPlayer): void {
    if (p.el.parentNode === park) p.el.remove();
    p.screen?.remove();
  }

  // ---- 显示位置
  S.stage = {
    where: () => stage.where,
    get container() {
      return stage.out;
    },
    take(container) {
      if (!container) return;
      stage.out = container;
      stage.where = 'out';
      if (S.track) seat(S.track);
      changed();
    },
    drop() {
      const was = stage.where === 'out' || !!stage.out;
      stage.where = 'page';
      if (S.track) seat(S.track);
      stage.out = null;
      if (was) changed();
    },
    screen: () => (stage.where === 'out' && S.track?.screen?.parentNode === stage.out ? S.track.screen : null),
  };

  // ---- 全屏的当前曲目不在正文里：页节点临时挂到阅读区里（铺满窗口），取下时媒体元素先回停放处（同一任务内，不中断）。
  function lift(p: MediaPlayer | null): void {
    if (!p || hosted(p) || p.lifted) return;
    p.lifted = true;
    main.append(p.node);
    seat(p);
  }
  function unlift(p: MediaPlayer | null): void {
    if (!p?.lifted) return;
    p.lifted = false;
    seat(p);
    p.node.remove();
  }
  // 页节点对应的播放器：正文里的，或临时挂在阅读区里的当前曲目。
  const playerOf = (node: Element | null | undefined): MediaPlayer | null =>
    (node && (players.get(node) ?? (S.track?.node === node ? S.track : null))) || null;
  Object.assign(S, {
    hosted,
    host,
    lift,
    unlift,
    playerOf,
    letGo,
    unpark,
    seat,
    chooseStage: choose,
    stageChanged: changed,
  });
}
