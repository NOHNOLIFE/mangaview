// 失联书目与卷的恢复流程（仅接回已有记录，不新增书）。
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
  async function pickRoot(): Promise<DirRef | null> {
    if (!ctx.host.files.canPickHandles) {
      sayKey('needFsa');
      return null;
    }
    const picked = await ctx.host.files.pickFolder({ id: 'mv-restore' });
    return picked && 'handles' in picked ? ((picked.handles[0] as DirRef | undefined) ?? null) : null;
  } // id 记住上次恢复目录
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
      packs = lostPacks(),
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
    // 若压缩包源找回后已不缺源，则不再走文件夹匹配。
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
    // 顺带接回同一目录下其他书的完全匹配，避免重复挑选。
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
    let ok = false; // 卡住的句柄无法授权，直接改走重新定位；无句柄的合并作品不默认绑到第一卷
    for (const x of [...((b as { roots?: DirRef[] }).roots || []).filter((r: DirRef) => !isStuck(r)), h])
      if ((await requestAccess(x)) === 'granted') ok = true;
    if (ok && curBook() === b) reloadView();
  };
  ctx.actions.locate = () => {
    const cur = curBook();
    return cur && (ctx.host.files.canPickHandles ? restoreOne(cur) : pick('folder', cur));
  };
  $('restoreAllBtn').onclick = safe(() => restoreBatch());
  S.restoreOne = restoreOne;
  S.restoreBatch = restoreBatch;
}
