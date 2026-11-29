// 书卡片上的操作按钮。卡片上固定五个位置：置顶（sort.mjs 的 S.toTop）、编辑标签（源文件夹找不到时为「恢复」）、移到书库 / 书架、
// 评分（rating.mjs）、更多（⋯）；已失效的书：置顶、恢复、（空位）、评分、更多。按钮位置不随状态移动；卡片窄时五个按钮一起等量收窄。
// 含视频、音频的书（未失效、浏览器支持画中画时）另有「影音文件添加到画中画播放列表」：在这一行按钮下方、靠右（不挤占固定位置），
// 点击把整本书的视频、音频追加到播放列表（ctx.media.queue.addBook：不替换、不播放），提示追加了几项（都已在列表里时也提示）。
// 「更多」菜单（书架里共用一个弹出层 #cardMenu，经 ui/hoverpop.mjs 的 sharedPop：悬停、键盘聚焦或点击即在按钮上方弹出，移开稍等收起；
// 弹出时按书生成菜单项）：重命名、设置封面、复制书名、删除（危险色，排最后，ctx.remove 先确认）；源找不到时编辑标签也在菜单里（排最前）；
// 已失效的书只有重命名、设置封面、删除。在「更多」上按回车 / 空格 / ↓ 时焦点进入菜单；菜单里方向键、Home / End、回车操作，
// Esc 关闭后焦点回到「更多」（不因此再弹出）。
import { extend } from '../core/lang.mjs';
import { $ } from './util.mjs';
import { kindsOf } from './criteria.mjs';
import { sharedPop } from '../ui/hoverpop.mjs';
import { install as rating } from './rating.mjs';

extend({
  cardMore: ['More', '更多', 'その他', '더 보기'],
  qAddBook: [
    'Add the video and audio files to the picture-in-picture play list',
    '影音文件添加到画中画播放列表',
    '動画・音声ファイルをピクチャーインピクチャーの再生リストに追加',
    '동영상·오디오 파일을 PIP 재생 목록에 추가',
  ],
  qAdded: [
    'Added {n} files to the play list',
    '已将 {n} 个文件添加到播放列表',
    '{n} 個のファイルを再生リストに追加しました',
    '파일 {n}개를 재생 목록에 추가했습니다',
  ],
  qAddedNone: [
    'All of them are already in the play list',
    '这本书的文件都已在播放列表里',
    'すべて再生リストに入っています',
    '모두 이미 재생 목록에 있습니다',
  ],
  qAddedNoneN: [
    'All of them are already in the play list',
    '这些书的文件都已在播放列表里',
    'すべて再生リストに入っています',
    '모두 이미 재생 목록에 있습니다',
  ],
});
export function install(ctx, S) {
  const { books, t, iconButton, make, icon, safe, shelf } = ctx;
  const menu = $('cardMenu');
  let menuFor = null; // 菜单所属的书 id
  // 按钮闭包里的书按 id 现取：别的窗口同步过来的记录可能换了对象。
  const live = (b) => books.get(b.id) ?? b;
  const bookOf = (btn) => books.get(btn.closest('.book')?.dataset.id);
  function items(b, ex, lost) {
    const list = [];
    const add = (name, label, fn, danger) => list.push({ name, label, fn, danger });
    if (lost && !ex) add('tag', t('editTags'), () => S.editTags(live(b)));
    add('pencil', t('rename'), () => S.editName(live(b)));
    add('cover', t('coverSet'), () => ctx.pickCover?.(live(b)));
    if (!ex) add('copy', t('titleCopy'), () => ctx.copy(ctx.title(live(b))));
    add('trash', t('remove'), () => ctx.remove(live(b)), true);
    return list;
  }
  function fillMenu(b) {
    const ex = ctx.expired(b),
      lost = ex ? 0 : ctx.lostSources(b);
    menuFor = b.id;
    menu.setAttribute('aria-label', t('cardMore'));
    menu.replaceChildren(
      ...items(b, ex, lost).map(({ name, label, fn, danger }) => {
        const it = make('button', 'cm-item' + (danger ? ' danger' : ''));
        it.type = 'button';
        it.setAttribute('role', 'menuitem');
        it.tabIndex = -1;
        it.append(icon(name), make('span', '', label));
        it.onclick = safe(() => {
          close(true);
          return fn();
        });
        return it;
      }),
    );
  }
  const pop = sharedPop(menu, {
    fill(btn) {
      const b = bookOf(btn);
      if (b) fillMenu(b);
    },
    after(btn) {
      S.closeRate?.();
      for (const el of S.nodes.values()) el.classList.toggle('menu-open', el.dataset.id === menuFor);
      btn.setAttribute('aria-expanded', 'true');
    },
  });
  const close = (refocus) => pop.hide(refocus);
  const intoMenu = () => menu.querySelector('[role=menuitem]')?.focus({ preventScroll: true });
  menu.addEventListener('beforetoggle', (e) => {
    if (e.newState === 'open') return;
    for (const el of S.nodes.values()) el.classList.remove('menu-open');
    for (const x of document.querySelectorAll('#books .more[aria-expanded=true]'))
      x.setAttribute('aria-expanded', 'false');
  });
  // 焦点留在已关闭的菜单里（或落到页面上）时回到「更多」。
  menu.addEventListener('toggle', () => {
    if (menu.matches(':popover-open')) return;
    if (menu.contains(document.activeElement) || document.activeElement === document.body) close(true);
  });
  menu.addEventListener('keydown', (e) => {
    const list = [...menu.querySelectorAll('[role=menuitem]')],
      i = list.indexOf(document.activeElement),
      n = list.length;
    if (!n) return;
    const j = {
      ArrowDown: (i + 1) % n,
      ArrowUp: (i - 1 + n) % n,
      Home: 0,
      End: n - 1,
    }[e.key];
    if (j == null) return;
    e.preventDefault();
    e.stopPropagation();
    list[j].focus();
  });
  // Esc 只关闭菜单并回到「更多」，不关闭书架（先于书架里其他弹出层的 Esc 处理）。
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !shelf.open || !pop.open()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close(true);
    },
    true,
  );
  // 卡片滚动、书架关闭时菜单随之关闭（菜单固定定位，不跟着卡片移动）。
  $('books').addEventListener('scroll', () => close(false), { passive: true });
  shelf.addEventListener('close', () => close(false));
  rating(ctx, S);
  // 「添加到播放列表」：含视频、音频、未失效，且浏览器支持画中画（播放列表在画中画窗口里）。
  const queueable = (b, ex) => !ex && !!ctx.pip?.supported && ['video', 'audio'].some((k) => kindsOf(b).has(k));
  // 卡片上的按钮与批量操作菜单（bulk.mjs）共用：按给出的顺序逐本追加，提示一共追加了几项。
  function addToQueue(list) {
    let n = 0;
    for (const b of list) n += ctx.media?.queue?.addBook(live(b)) ?? 0;
    ctx.notice(null, n ? ctx.fmt('qAdded', { n }) : t(list.length > 1 ? 'qAddedNoneN' : 'qAddedNone'));
  }
  // ex：过期书；lost：找不到的源（卷）数。
  S.cardActions = (b, ex, lost) => {
    const tools = make('div', 'actions');
    const first =
      ex || lost
        ? iconButton('link', t('restore'), () => S.restoreOne(live(b)))
        : iconButton('tag', t('editTags'), () => S.editTags(live(b)));
    let second;
    if (ex) {
      second = make('span', 'slot'); // 空位：其余按钮的位置与其他状态相同
      second.setAttribute('aria-hidden', 'true');
    } else
      second =
        b.place === 'library'
          ? iconButton('library', t('toShelf'), () => S.move([live(b)], 'shelf'))
          : iconButton('archive', t('toLibrary'), () => S.move([live(b)], 'library'));
    const more = iconButton('more', t('cardMore'), () => {}, 'more');
    pop.attach(more);
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-controls', 'cardMenu');
    // 键盘打开（回车 / 空格的 click 没有指针位置，detail 为 0）或 ↓：焦点进入菜单；鼠标点击只弹出。
    more.addEventListener('click', (e) => {
      if (e.detail === 0 && pop.owner() === more) intoMenu();
    });
    more.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown') return;
      e.preventDefault();
      pop.show(more);
      intoMenu();
    });
    tools.append(
      iconButton('to-top', t('moveTop'), () => S.toTop([live(b)]), 'to-top'),
      first,
      second,
      S.rateButton(b),
      more,
    );
    if (queueable(b, ex)) tools.append(iconButton('list-plus', t('qAddBook'), () => addToQueue([b]), 'queue-add'));
    return tools;
  };
  // 按钮的状态：变了才重建卡片上的按钮（card.mjs），其余增量更新不动按钮，打开的菜单不受影响。
  S.queueable = queueable;
  S.addToQueue = addToQueue;
  S.menuFor = () => (pop.open() ? menuFor : null);
  S.closeMenu = () => close(false);
  S.actionKey = (b, ex, lost) => [ex ? 'x' : lost ? 'l' : 'ok', b.place, ctx.lang, queueable(b, ex)].join('|');
}
