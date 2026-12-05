// 带 Shift 时 ';' / "'" 的 key 会变为 ':' / '"'，故同时判定 e.code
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
