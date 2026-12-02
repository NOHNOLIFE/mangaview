// 媒体的键位判定（纯函数，tests/core/mediakeys.test.mjs 覆盖）：阅读界面（media/keys.ts）与播放器面板（media/deckkeys.ts）共用。
// 音量 / 切换键：Q 或 ; （code Semicolon）为 -1，E 或 ' （code Quote）为 +1；不带 Shift 调音量，带 Shift 切上一个 / 下一个。
// 带 Shift 时 key 可能是 ':' 或 '"'，所以也认 code。e 只用 key 与 code；不是这组键返回 0。
export interface KeyLike {
  key: string;
  code?: string;
}

export function volumeKey(e: KeyLike): -1 | 0 | 1 {
  const k = e.key.toLowerCase();
  if (k === 'q' || k === ';' || e.code === 'Semicolon') return -1;
  if (k === 'e' || k === "'" || e.code === 'Quote') return 1;
  return 0;
}
