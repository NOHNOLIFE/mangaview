export type VolumeKind = 'single' | 'split' | 'span';
export interface PackVolumes {
  name: string;
  title: string;
  kind: VolumeKind;
  parts: string[];
  missing: string[];
}

const SINGLE = /^(.+)\.(zip|cbz)$/i;
const SPLIT = /^(.+\.(?:zip|cbz))\.(\d{3,})$/i;
const SPAN = /^(.+)\.z(\d{2,})$/i;
export const isPackName = (name: string): boolean => SINGLE.test(name) || SPLIT.test(name) || SPAN.test(name);
export const packTitle = (name: string): string => name.replace(/\.\d{3,}$/, '').replace(/\.(zip|cbz)$/i, '');

interface Numbered {
  first: number;
  base: string;
  nums: Map<number, string>;
  width: number;
}
const gaps = (g: Numbered, name: (n: number) => string): string[] => {
  const max = Math.max(...g.nums.keys()),
    out: string[] = [];
  for (let i = 1; i <= max; i++) if (!g.nums.has(i)) out.push(name(i));
  return out;
};
const pad = (n: number, w: number): string => String(n).padStart(w, '0');
const ordered = (g: Numbered): string[] => [...g.nums].sort((a, b) => a[0] - b[0]).map((x) => x[1]);

export function spanMissing(name: string, present: readonly string[], count: number): string[] {
  const stem = name.replace(/\.(zip|cbz)$/i, ''),
    have = new Set(present.map((n) => n.toLowerCase())),
    out: string[] = [];
  for (let i = 1; i < count; i++) {
    const n = stem + '.z' + pad(i, 2);
    if (!have.has(n.toLowerCase())) out.push(n);
  }
  return out;
}
export function packVolumes(names: readonly string[]): PackVolumes[] {
  const split = new Map<string, Numbered>(),
    span = new Map<string, Numbered>(),
    zips = new Map<string, { first: number; name: string; stem: string }>();
  const add = (
    map: Map<string, Numbered>,
    key: string,
    i: number,
    base: string,
    n: number,
    w: number,
    name: string,
  ): void => {
    let g = map.get(key);
    if (!g) map.set(key, (g = { first: i, base, nums: new Map(), width: w }));
    if (!g.nums.has(n)) g.nums.set(n, name);
  };
  names.forEach((name, i) => {
    let m = SPLIT.exec(name);
    if (m) return add(split, m[1].toLowerCase(), i, m[1], +m[2], m[2].length, name);
    m = SPAN.exec(name);
    if (m) return add(span, m[1].toLowerCase(), i, m[1], +m[2], m[2].length, name);
    m = SINGLE.exec(name);
    if (m && !zips.has(m[1].toLowerCase())) zips.set(m[1].toLowerCase(), { first: i, name, stem: m[1] });
  });
  const out: Array<PackVolumes & { first: number }> = [];
  for (const g of split.values())
    out.push({
      first: g.first,
      name: g.base,
      title: packTitle(g.base),
      kind: 'split',
      parts: ordered(g),
      missing: gaps(g, (n) => g.base + '.' + pad(n, g.width)),
    });
  for (const [key, g] of span) {
    const zip = zips.get(key);
    zips.delete(key);
    const name = zip?.name ?? g.base + '.zip';
    out.push({
      first: Math.min(g.first, zip?.first ?? Infinity),
      name,
      title: packTitle(name),
      kind: 'span',
      parts: zip ? [...ordered(g), zip.name] : ordered(g),
      missing: [...gaps(g, (n) => g.base + '.z' + pad(n, g.width)), ...(zip ? [] : [name])],
    });
  }
  for (const z of zips.values())
    out.push({ first: z.first, name: z.name, title: packTitle(z.name), kind: 'single', parts: [z.name], missing: [] });
  return out.sort((a, b) => a.first - b.first).map(({ first: _, ...v }) => v);
}
