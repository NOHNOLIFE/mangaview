// 恢复：找不到文件夹的书和卷的恢复流程（全部恢复、单本恢复）。只接回已有记录，不新增书；配对规则见 pairing.ts，怎么恢复的决定见 restoreplan.ts，确认对话框见 restoredialog.ts。
// 虚拟书没有文件夹可恢复（restoreOne 只说明原因）。压缩包源按包指纹在所选文件夹里找回（pairing.ts packsBack），批量与单本恢复都一并接回所有失效的压缩包源。
import type { Ctx } from '../types/ctx.ts';
import type { Book, DirRef, FileRef, Page, Source } from '../types/model.ts';
import type { ShelfState } from './state.ts';
import { isLoose, mergeKeys, down, sourceOf } from '../core/sources.ts';
import { isStuck, requestAccess } from '../core/handles.ts';
import { grade, assign } from '../core/match.ts';
import { t, fmt } from '../core/locale.ts';
import { emit } from '../core/events.ts';
import { books } from '../core/books.ts';
import { expired, looseLost } from '../core/status.ts';
import { $ as byId, safe, say, sayKey } from '../ui/dom.ts';
import type { RestoreSlot } from './pairing.ts';
import { candidates, prepare, slotsOf, allSlots, pairs, apply, installSizes, packsBack, lostPacks } from './pairing.ts';
import { planRestore } from './restoreplan.ts';
import { relink, relinkAll, rebuild } from './relink.ts';
import { relocate, pick } from './pick.ts';
import { current, unavailablePage, reloadView } from '../reader/session.ts';
import { staleCount } from '../reader/shell.ts';
import { openRestore } from './restoredialog.ts';
import { extend } from '../core/lang.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => byId(id) as T;
const curBook = () => current as Book | null;
const unavailable = () => unavailablePage as Page | null;

extend({
  reviewTitle: ['Confirm matches', '确认匹配结果', '一致の確認', '일치 항목 확인'],
  restoreSelected: ['Restore selected', '恢复所选', '選択を復元', '선택 항목 복원'],
  forceRestore: ['Restore anyway', '强制恢复', '強制的に復元', '강제로 복원'],
  forceMergedHint: [
    "None of this book's folders were recognised in the selected folder. Restore anyway to rebuild the book from it: volumes at the same relative paths keep their bookmarks and progress.",
    '所选文件夹中没有认出这本书的任何一卷。强制恢复将按所选文件夹重建这本书：相对路径相同的卷保留书签和进度。',
    '選んだフォルダーにこの本の巻が見つかりません。強制的に復元すると、このフォルダーから本を作り直します。相対パスが同じ巻はしおりと進捗を引き継ぎます。',
    '선택한 폴더에서 이 책의 권을 하나도 찾지 못했습니다. 강제로 복원하면 이 폴더로 책을 다시 구성하며, 상대 경로가 같은 권은 책갈피와 진행 상황을 유지합니다.',
  ],
  forceVolume: ['Link to this volume anyway', '强制接到这一卷', 'この巻として強制的に復元', '이 권으로 강제 연결'],
  forceVolumeHint: [
    "The selected folder wasn't recognised as the missing volume. Link it anyway to use it for that volume only; the book's other volumes are left as they are.",
    '所选文件夹没有被认出是缺失的那一卷。强制接上后，它只作为这一卷使用，这本书的其他卷保持不变。',
    '選んだフォルダーは見つからない巻として認識されませんでした。強制的に関連付けると、この巻としてのみ使われ、ほかの巻はそのまま残ります。',
    '선택한 폴더가 없어진 권으로 인식되지 않았습니다. 강제로 연결하면 이 권으로만 사용되며 책의 다른 권은 그대로 유지됩니다.',
  ],
  forceHint: [
    "The folder doesn't fully match this record. Restore anyway to keep its tags, bookmarks and progress.",
    '所选文件夹与原记录不完全一致。强制恢复后，标签、书签和进度会关联到这个文件夹。',
    '選んだフォルダーは記録と完全には一致しません。強制的に復元すると、タグ・しおり・進捗がこのフォルダーに引き継がれます。',
    '선택한 폴더가 기록과 완전히 일치하지 않습니다. 강제로 복원하면 태그, 책갈피, 진행 상황이 이 폴더로 연결됩니다.',
  ],
  reviewHint: [
    'These folders probably match, but the name or cover differs. Tick the ones to restore.',
    '这些文件夹可能对应原来的书，但名称或封面不一致。请勾选要恢复的项。',
    '名前または表紙が異なりますが、対応する可能性のあるフォルダーです。復元するものを選んでください。',
    '이름이나 표지가 다르지만 일치할 가능성이 있는 폴더입니다. 복원할 항목을 선택하세요.',
  ],
  noMatch: [
    'No matching folder found',
    '没有找到匹配的文件夹',
    '一致するフォルダーが見つかりません',
    '일치하는 폴더를 찾지 못했습니다',
  ],
  restoredN: ['{n} restored', '已恢复 {n} 本', '{n} 冊を復元', '{n}권 복원'],
  pendingN: ['{n} need confirmation', '{n} 本待确认', '{n} 冊は確認が必要', '{n}권 확인 필요'],
  unmatchedN: ['{n} still missing', '{n} 本仍未找到', '{n} 冊は見つかりません', '{n}권 여전히 없음'],
  packRestoreBroken: [
    "Damaged archive couldn't be restored: {names}",
    '压缩包已损坏，无法恢复：{names}',
    '壊れているため復元できませんでした：{names}',
    '손상된 압축 파일은 복원할 수 없습니다: {names}',
  ],
  needFsa: [
    "This browser can't reconnect folders. Use the latest Chrome or Edge.",
    '当前浏览器无法重新关联文件夹，请使用最新版 Chrome 或 Edge。',
    'このブラウザーではフォルダーを再接続できません。最新の Chrome か Edge を使ってください。',
    '이 브라우저에서는 폴더를 다시 연결할 수 없습니다. 최신 Chrome 또는 Edge를 사용하세요.',
  ],
});

export function install(ctx: Ctx, S: ShelfState): void {
  const draw = (reason?: string) => S.draw(reason);
  installSizes(ctx);
  // ---- 恢复：以源（文件夹）为单位。待恢复的“槽”是过期书的每个源，以及其他书中暂时找不到的卷；
  // 单文件夹书按整本书的名称和封面摘要匹配，合并作品按每一卷的名称和封面摘要匹配。用户选的文件夹作为源，可同时恢复所有引用它的书。
  // 先按文件夹名找，再比对封面摘要；改过名的文件夹用“页数相近 + 封面文件大小相同”筛出后再算摘要。
  async function pickRoot(): Promise<DirRef | null> {
    if (!ctx.host.files.canPickHandles) {
      sayKey('needFsa');
      return null;
    }
    const picked = await ctx.host.files.pickFolder({ id: 'mv-restore' });
    return picked && 'handles' in picked ? ((picked.handles[0] as DirRef | undefined) ?? null) : null;
  } // id：选择框开在上次恢复时选的位置；取消为 null
  const brokenText = (broken: readonly string[]): string => {
    const uniq = [...new Set(broken)];
    if (!uniq.length) return '';
    const list =
      uniq.slice(0, 5).join(t('packImportSep')) +
      (uniq.length > 5 ? fmt('packImportMore', { n: uniq.length - 5 }) : '');
    return fmt('packRestoreBroken', { names: list });
  };
  function summary(done: number, pending: number, left: number, broken: readonly string[] = []): void {
    const parts: string[] = [];
    if (done) parts.push(fmt('restoredN', { n: done }));
    if (pending) parts.push(fmt('pendingN', { n: pending }));
    if (left) parts.push(fmt('unmatchedN', { n: left }));
    const bad = brokenText(broken);
    if (bad) parts.push(bad);
    say(parts.join(' · ') || t('noMatch'), bad ? 8000 : undefined);
  }
  const stillExpired = (slots: readonly Pick<RestoreSlot, 'book'>[]): number =>
    [...new Set(slots.map((x) => x.book))].filter((b) => books.has(b.id) && expired(b)).length;
  async function restoreBatch() {
    const dir = await pickRoot();
    if (!dir) return;
    const slots = allSlots(),
      packs = lostPacks(), // 失效的压缩包源（按包指纹找回）：恢复后仍过期的一并计入「仍未找到」
      broken: string[] = [];
    say(fmt('scanningN', { n: 0 }), 120000);
    const cands = await candidates(dir, (n) => {
      if (n % 25 === 0) say(fmt('scanningN', { n }), 120000);
    });
    const matched = assign(await pairs(slots, cands)),
      sure = matched.filter((p) => p.level === 2),
      maybe = matched.filter((p) => p.level === 1);
    const done = (await apply(sure)) + (await looseBack(dir)) + (await packsBack(dir, broken)).size;
    draw();
    emit('books');
    if (!maybe.length) return summary(done, 0, stillExpired([...slots, ...packs]), broken);
    openRestore(ctx, {
      title: t('reviewTitle'),
      hint: t('reviewHint'),
      go: t('restoreSelected'),
      rows: maybe,
      checks: true,
      async onGo(chosen) {
        const more = await apply(chosen);
        draw();
        summary(done + more, 0, stillExpired([...slots, ...packs]), broken);
      },
    });
    summary(done, new Set(maybe.map((p) => p.book)).size, 0, broken);
  }
  // 恢复只接回已有的记录，不新增书：所选文件夹里对不上任何记录的文件夹一律忽略。散图图集按相对目录 + 文件名逐页找回。
  async function looseBack(dir: DirRef): Promise<number> {
    const lb = [...books.values()].find(looseLost);
    return lb && (await relocate(lb, dir, true)) ? 1 : 0;
  }
  async function restoreOne(b: Book): Promise<void> {
    if (ctx.virtual.is(b)) return sayKey('virtualGone'); // 虚拟书没有文件夹，原书恢复后内容自己回来
    const dir = await pickRoot();
    if (!dir) return;
    if (isLoose(b)) {
      const n = (await relocate(b, dir, true)) ? 1 : 0,
        more = await apply(assign(await pairs(allSlots(), await candidates(dir))).filter((p) => p.level === 2));
      draw();
      emit('books');
      if (n + more) summary(n + more, 0, 0);
      else sayKey('noMatch');
      return;
    }
    // 压缩包源：按包指纹找回（连同其他书失效的压缩包源）；这本书因此不再缺源就不必再按文件夹匹配。
    const broken: string[] = [],
      packed = await packsBack(dir, broken);
    if (packed.has(b) && !b.sources.some((s: Source) => down(b, s))) {
      await apply(assign(await pairs(allSlots(), await candidates(dir))).filter((p) => p.level === 2));
      await looseBack(dir);
      draw();
      emit('books');
      return summary(1, 0, 0, broken);
    }
    const cands = await candidates(dir);
    let mine = slotsOf(b);
    if (!mine.length) mine = slotsOf(b, null, true);
    const others = allSlots().filter((x) => x.book !== b),
      merged = !!mine[0]?.merged;
    // 比较（读候选的封面摘要、媒体大小）只在有候选、有槽时做；怎么恢复由 planRestore 决定，这里只执行。
    let graded, matched;
    if (cands.length && mine.length) {
      if (merged) matched = assign(await pairs(mine, cands));
      else {
        graded = [];
        for (const c of cands) {
          await prepare(c, b);
          graded.push({ book: b, source: mine[0].source, merged: false, cand: c, ...grade(b, c) });
        }
      }
    }
    const plan = planRestore({
      book: b,
      dir,
      cands,
      mine,
      graded,
      matched,
      expired: expired(b),
      lost: b.sources.filter((s: Source) => down(b, s)),
    });
    if (plan.kind === 'none') {
      const bad = brokenText(broken);
      if (bad) return say(bad, 8000);
      return sayKey(plan.note);
    }
    // 同一个文件夹也可能是其他过期书或缺失的卷：完全匹配的一并接回。
    const extra = async () => {
      await apply(assign(await pairs(others, cands)).filter((p) => p.level === 2));
      await looseBack(dir);
      emit('books');
    };
    const finish = async () => {
      await extra();
      draw();
      summary(1, 0, 0);
    };
    if (plan.kind === 'sure') {
      await relink(b, plan.best.cand, plan.best.source);
      return finish();
    }
    if (plan.kind === 'force')
      // 没有完全匹配时都要确认：可能匹配的直接确认，都不匹配时强制恢复到所选文件夹本身（或唯一的子文件夹）。
      return openRestore(ctx, {
        title: t('restoreTitle'),
        hint: t('forceHint'),
        go: t(plan.best.level ? 'restore' : 'forceRestore'),
        rows: [plan.best],
        async onGo() {
          await relink(b, plan.best.cand, plan.best.source);
          await finish();
        },
      });
    // 合并作品：逐卷匹配；完全匹配的直接接回，可能匹配的勾选确认。一卷都对不上时：整本过期才可以按所选文件夹重建（相对路径相同的卷保留书签和进度）；
    // 只缺一卷时可以把所选文件夹强制接到这一卷，其他卷不动；缺多卷时不猜，提示没有匹配。
    if (plan.kind === 'forceMerged')
      return openRestore(ctx, {
        title: t('restoreTitle'),
        hint: t('forceMergedHint'),
        go: t('forceRestore'),
        rows: [plan.row],
        async onGo() {
          await rebuild(b, mergeKeys(cands));
          await finish();
        },
      });
    if (plan.kind === 'forceVolume')
      return openRestore(ctx, {
        title: t('restoreTitle'),
        hint: t('forceVolumeHint'),
        go: t('forceVolume'),
        rows: [plan.row],
        async onGo() {
          await relinkAll(b, [{ cand: plan.cand, source: plan.source }]);
          await finish();
        },
      });
    await apply(plan.sure);
    await extra();
    draw();
    if (!plan.maybe.length) return summary(1, 0, 0);
    openRestore(ctx, {
      title: t('reviewTitle'),
      hint: t('reviewHint'),
      go: t('restoreSelected'),
      rows: plan.maybe,
      checks: true,
      async onGo(chosen) {
        await apply(chosen);
        draw();
        summary(1, 0, 0);
      },
    });
  }
  // 找不到文件夹的提示条上的两个按钮：重新授权（合并作品先向用户当初选的文件夹请求授权，一次即可覆盖其下各卷）与重新指定文件夹。
  ctx.actions.allow = async () => {
    if (staleCount()) return restoreBatch();
    const b = curBook();
    if (!b) return;
    const page = unavailable();
    const src = page ? sourceOf(b, page) : undefined;
    const h: (DirRef | FileRef) | undefined =
      src?.dir ||
      src?.file?.[0] ||
      b.sources.find((s: Source) => s.dir)?.dir ||
      b.sources.find((s: Source) => s.file?.length)?.file?.[0] ||
      page?.handle;
    if (!h || isStuck(h)) return ctx.actions.locate();
    let ok = false; // 卡住的句柄授权也没用，直接重新指定文件夹 // 合并作品没有任何句柄时按卷匹配，不默认绑到第一卷
    for (const x of [...((b as { roots?: DirRef[] }).roots || []).filter((r: DirRef) => !isStuck(r)), h])
      if ((await requestAccess(x)) === 'granted') ok = true;
    if (ok && curBook() === b) reloadView();
  };
  // 散图图集也选文件夹：按相对目录 + 文件名找回各页。
  ctx.actions.locate = () => {
    const cur = curBook();
    return cur && (ctx.host.files.canPickHandles ? restoreOne(cur) : pick('folder', cur));
  };
  $('restoreAllBtn').onclick = safe(() => restoreBatch());
  S.restoreOne = restoreOne;
  S.restoreBatch = restoreBatch;
}
