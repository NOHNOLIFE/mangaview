// 后台播放停放（#mv-park）与当前曲目画面位置调度（页内 / 外部容器），优先 moveBefore 保活播放。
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
  function choose(_p: MediaPlayer | null, page: boolean): void {
    stage.where = !page && !S.full && stage.out ? 'out' : 'page';
  }

  // 两端均在文档中时优先 moveBefore 以保持播放不断，同任务内回退 insertBefore 亦不会暂停。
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
  function home(p: MediaPlayer, withEl: boolean): void {
    if (p.kind === 'video') {
      move(p.subs!, p.node, p.big);
      if (withEl) move(p.el, p.node, p.subs);
    } else {
      if (p.card) move(p.subs!, p.card, p.shell);
      if (withEl) move(p.el, p.node, p.big);
    }
  }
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
  function host(p: MediaPlayer, node: PageNode): void {
    const old = p.node;
    for (const c of old.classList) if (c !== 'mv-focus') node.classList.add(c);
    node.replaceChildren(...old.childNodes);
    if (p.lifted) {
      p.lifted = false;
      old.remove();
    }
    p.node = node;
    players.set(node, p);
    node._dispose = () => letGo(p);
    seat(p);
    if (p.art) ctx.coverBg(p.art, artBook(p.book, p.page)); // 停放期间封面可能已更换（'cover' 事件只更新在文档中的节点）
    S.render(p);
  }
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
  function letGo(p: MediaPlayer): void {
    if (p === S.track && p.state !== 'failed') unhost(p);
    else S.dispose(p);
  }
  function unpark(p: MediaPlayer): void {
    if (p.el.parentNode === park) p.el.remove();
    p.screen?.remove();
  }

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

  // 全屏时临时挂入阅读区，取下时先回停放处确保同任务内不断播。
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
