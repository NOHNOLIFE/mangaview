// 恢复一本书时「怎么恢复」的决定（纯逻辑，不碰界面与磁盘，可在 Node 里测试）；执行与对话框见 restore.ts，配对与比较见 pairing.ts。
// 调用方先按槽的类型备好比较结果：单文件夹书给 graded（所选文件夹里每个候选与这本书的 grade 结果），合并作品给 matched（assign 后的配对）。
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

// 返回 { kind, ... }：
// none：没有可恢复的，note 是提示文案的 key；
// sure：单文件夹书有完全匹配的候选，直接接回（best）；
// force：单文件夹书没有完全匹配：best.level 为 1 时是「可能匹配」，为 0 时以所选文件夹本身（或唯一的子文件夹）强制恢复，都要确认；
// volumes：合并作品逐卷匹配，sure 直接接回、maybe 勾选确认；
// forceMerged：整本过期且一卷都对不上：按所选文件夹重建（row 供对话框显示）；
// forceVolume：只缺一卷且对不上：把所选文件夹强制接到这一卷（row、cand、source）。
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
