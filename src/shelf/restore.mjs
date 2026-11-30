// 恢复：找不到文件夹的书和卷的恢复流程（全部恢复、单本恢复）。只接回已有记录，不新增书；配对规则见 pairing.mjs，怎么恢复的决定见 restoreplan.mjs，确认对话框见 restoredialog.mjs。
import { isLoose, mergeKeys, down, sourceOf } from '../core/sources.mjs';
import { isStuck } from '../core/handles.mjs';
import { grade, assign } from '../core/match.mjs';
import { t, fmt } from '../core/locale.mjs';
import { emit } from '../core/events.mjs';
import { books } from '../core/books.mjs';
import { expired, looseLost } from '../core/status.mjs';
import { $, safe, say, sayKey } from '../ui/dom.mjs';
import { candidates, prepare, slotsOf, allSlots, pairs, apply, installSizes } from './pairing.mjs';
import { planRestore } from './restoreplan.mjs';
import { relink, relinkAll, rebuild } from './relink.mjs';
import { relocate, pick } from './pick.mjs';
import { current, unavailablePage, reloadView } from '../reader/session.mjs';
import { staleCount } from '../reader/shell.mjs';
import { openRestore } from './restoredialog.mjs';

export function install(ctx, S) {
  const draw = (...a) => S.draw(...a);
  installSizes(ctx);
  // ---- 恢复：以源（文件夹）为单位。待恢复的“槽”是过期书的每个源，以及其他书中暂时找不到的卷；
  // 单文件夹书按整本书的名称和封面摘要匹配，合并作品按每一卷的名称和封面摘要匹配。用户选的文件夹作为源，可同时恢复所有引用它的书。
  // 先按文件夹名找，再比对封面摘要；改过名的文件夹用“页数相近 + 封面文件大小相同”筛出后再算摘要。
  async function pickRoot() {
    if (!window.showDirectoryPicker) {
      sayKey('needFsa');
      return null;
    }
    return showDirectoryPicker({ mode: 'read', id: 'mv-restore' });
  } // id：选择框开在上次恢复时选的位置
  function summary(done, pending, left) {
    const parts = [];
    if (done) parts.push(fmt('restoredN', { n: done }));
    if (pending) parts.push(fmt('pendingN', { n: pending }));
    if (left) parts.push(fmt('unmatchedN', { n: left }));
    say(parts.join(' · ') || t('noMatch'));
  }
  const stillExpired = (slots) =>
    [...new Set(slots.map((x) => x.book))].filter((b) => books.has(b.id) && expired(b)).length;
  async function restoreBatch() {
    const dir = await pickRoot();
    if (!dir) return;
    const slots = allSlots();
    say(fmt('scanningN', { n: 0 }), 120000);
    const cands = await candidates(dir, (n) => {
      if (n % 25 === 0) say(fmt('scanningN', { n }), 120000);
    });
    const matched = assign(await pairs(slots, cands)),
      sure = matched.filter((p) => p.level === 2),
      maybe = matched.filter((p) => p.level === 1);
    const done = (await apply(sure)) + (await looseBack(dir));
    draw();
    emit('books');
    if (!maybe.length) return summary(done, 0, stillExpired(slots));
    openRestore({
      title: t('reviewTitle'),
      hint: t('reviewHint'),
      go: t('restoreSelected'),
      rows: maybe,
      checks: true,
      async onGo(chosen) {
        const more = await apply(chosen);
        draw();
        summary(done + more, 0, stillExpired(slots));
      },
    });
    summary(done, new Set(maybe.map((p) => p.book)).size, 0);
  }
  // 恢复只接回已有的记录，不新增书：所选文件夹里对不上任何记录的文件夹一律忽略。散图图集按相对目录 + 文件名逐页找回。
  async function looseBack(dir) {
    const lb = [...books.values()].find(looseLost);
    return lb && (await relocate(lb, dir, true)) ? 1 : 0;
  }
  async function restoreOne(b) {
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
      lost: b.sources.filter((s) => down(b, s)),
    });
    if (plan.kind === 'none') return sayKey(plan.note);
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
      return openRestore({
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
      return openRestore({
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
      return openRestore({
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
    openRestore({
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
    const b = current;
    if (!b) return;
    const h =
      (unavailablePage && sourceOf(b, unavailablePage)?.dir) ||
      b.sources.find((s) => s.dir)?.dir ||
      unavailablePage?.handle;
    if (!h || isStuck(h)) return ctx.actions.locate();
    let ok = false; // 卡住的句柄授权也没用，直接重新指定文件夹 // 合并作品没有任何句柄时按卷匹配，不默认绑到第一卷
    for (const x of [...(b.roots || []).filter((r) => !isStuck(r)), h])
      if ((await x.requestPermission({ mode: 'read' }).catch(() => 'denied')) === 'granted') ok = true;
    if (ok && current === b) reloadView();
  };
  // 散图图集也选文件夹：按相对目录 + 文件名找回各页。
  ctx.actions.locate = () => current && (window.showDirectoryPicker ? restoreOne(current) : pick('folder', current));
  $('restoreAllBtn').onclick = safe(() => restoreBatch());
  S.restoreOne = restoreOne;
  S.restoreBatch = restoreBatch;
}
