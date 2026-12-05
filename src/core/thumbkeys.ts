export type KeepKind = 'cover' | 'custom' | 'bm' | 'vt';

export function keepKind(key: string): KeepKind | null {
  const i = key.indexOf(':');
  if (i <= 0) return null;
  const rest = key.slice(i + 1);
  if (rest === 'cover' || rest === 'custom') return rest;
  if (rest.startsWith('bm:') && rest.length > 3) return 'bm';
  if (rest.startsWith('vt:') && rest.length > 3) return 'vt';
  return null;
}

export const isKeepsake = (key: string): boolean => keepKind(key) !== null;

export function keepBook(key: string): string | null {
  const i = key.indexOf(':');
  return i > 0 ? key.slice(0, i) : null;
}
