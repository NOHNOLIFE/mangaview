// 合并进度条里「段」上的纯规则（media/merge.ts 调用，tests/core/mergerules.test.mjs 覆盖）：段由 core/stitch.ts 拼出，
// {spans: [{index, a, b}], alone}，index 是生效列表里的项序号，span 的 a、b 是该项里的时间（秒）。
// 段上的一个 span：index 是生效列表里的项序号，a、b 是该项里的时间（秒）。
export interface Span {
  index: number;
  a: number;
  b: number;
}
export interface Segment {
  spans: Span[];
  alone?: boolean;
}
export const UP = 1, // 与前一项在同一个段里
  DOWN = 2; // 与后一项在同一个段里

// 每项与相邻项的连接：Map(项序号 → UP | DOWN 的位或)。段内相邻的两个 span 属于不同的项时才算连着。
export function linksOf(segs: Segment[]): Map<number, number> {
  const links = new Map<number, number>();
  for (const seg of segs)
    for (let j = 1; j < seg.spans.length; j++) {
      const x = seg.spans[j - 1].index,
        y = seg.spans[j].index;
      if (x === y) continue;
      links.set(x, (links.get(x) ?? 0) | DOWN);
      links.set(y, (links.get(y) ?? 0) | UP);
    }
  return links;
}
// 连接位 → 'up' | 'down' | 'both' | null（播放列表左侧的细线）。
export const joinName = (bits: number): 'up' | 'down' | 'both' | null =>
  bits === (UP | DOWN) ? 'both' : bits === DOWN ? 'down' : bits === UP ? 'up' : null;

// 段 seg 里第 k 项之后的那个 span（wrap 为真时最后一项之后回到第一个）：{index, a, same}（same：就是第 k 项自己，段里同一项的相邻 span），没有为 null。
export function nextSpan(
  seg: Segment | null | undefined,
  k: number,
  wrap = false,
): { index: number; a: number; same: boolean } | null {
  if (!seg || seg.alone) return null;
  const j = seg.spans.findLastIndex((s) => s.index === k);
  if (j < 0) return null;
  const s = j < seg.spans.length - 1 ? seg.spans[j + 1] : wrap ? seg.spans[0] : null;
  return s && { index: s.index, a: s.a, same: s.index === k };
}

// 强制切分 + 单文件循环：本段在第 k 项中间结束（切点）、播到切点时回到哪里：段的第一个 span，否则 null。
// own 为第 k 项自己的时间轴终点（没有为 Infinity）；t 为当前时间，prev 为上一次核对时的时间（隔太久的是用户定位，不算播到切点）；near：离切点多少秒内算到。
export function cutBack(
  seg: Segment | null | undefined,
  k: number,
  own: number,
  t: number,
  prev: number,
  near: number,
): Span | null {
  if (!seg || seg.alone) return null;
  const last = seg.spans.at(-1);
  if (!last) return null; // 段里至少有一个 span，这里只为类型收窄
  return last.index === k && last.b < own - 0.01 && t >= last.b - near && t - prev < 2 ? seg.spans[0] : null;
}
