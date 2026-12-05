// 单本恢复的策略决策（纯逻辑，无 UI/磁盘 I/O）。
import type { Book, DirRef, Source } from '../types/model.ts';
import type { GradeCand } from '../core/match.ts';
import { norm, grade } from '../core/match.ts';
import type { Candidate, MatchPair, RestoreSlot } from './pairing.ts';

export interface RestoreCandView {
  title: string | null;
  dir?: DirRef;
  names: readonly string[];
  path?: string;
  cover?: Candidate;
}
export interface RestoreRow {
  book: Book;
  source?: Source;
  merged?: boolean;
  cand: RestoreCandView;
  same: boolean;
  cover: boolean | null;
  media?: number | null;
  level?: 0 | 1 | 2;
  score?: number;
  box?: HTMLInputElement;
}
export type RestorePlan =
  | { kind: 'none'; note: 'noImages' | 'noMatch' }
  | { kind: 'sure'; best: MatchPair }
  | { kind: 'force'; best: MatchPair }
  | { kind: 'volumes'; sure: MatchPair[]; maybe: MatchPair[] }
  | { kind: 'forceMerged'; row: RestoreRow }
  | { kind: 'forceVolume'; cand: Candidate; source: Source; row: MatchPair };

export interface PlanRestoreInput {
  book: Book;
  dir: DirRef;
  cands: readonly Candidate[];
  mine: readonly RestoreSlot[];
  graded?: readonly MatchPair[];
  matched?: readonly MatchPair[];
  expired?: boolean;
  lost?: readonly Source[];
}

export function planRestore({
  book,
  dir,
  cands,
  mine,
  graded = [],
  matched = [],
  expired = false,
  lost = [],
}: PlanRestoreInput): RestorePlan {
  if (!cands.length) return { kind: 'none', note: 'noImages' };
  if (!mine.length) return { kind: 'none', note: 'noMatch' };
  if (!mine[0].merged) {
    const ps = [...graded].sort((p, q) => q.score - p.score),
      best = ps[0]?.level ? ps[0] : (ps.find((p) => p.cand.dir === dir) ?? (ps.length === 1 ? ps[0] : null));
    if (!best) return { kind: 'none', note: 'noMatch' };
    return { kind: best.level === 2 ? 'sure' : 'force', best };
  }
  if (matched.length)
    return {
      kind: 'volumes',
      sure: matched.filter((p) => p.level === 2),
      maybe: matched.filter((p) => p.level === 1),
    };
  if (expired) {
    const cand: RestoreCandView = {
      title: dir.name,
      dir,
      names: cands.flatMap((c) => c.names),
      path: dir.name,
      cover: cands[0],
    };
    return { kind: 'forceMerged', row: { book, cand, same: norm(dir.name) === norm(book.title), cover: null } };
  }
  const cand = cands.find((c) => c.dir === dir) ?? (cands.length === 1 ? cands[0] : null),
    x = lost.length === 1 && mine.find((x) => x.source === lost[0]);
  if (!cand || !x) return { kind: 'none', note: 'noMatch' };
  return {
    kind: 'forceVolume',
    cand,
    source: x.source,
    row: { book, source: x.source, merged: true, cand, ...grade(x.t, cand as GradeCand) },
  };
}
