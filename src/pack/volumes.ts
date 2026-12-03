// 分卷识别（纯函数，只看文件名，不打开文件）：从一批文件名里认出各个压缩包与它们的分卷组，按卷序排列，列出缺的卷。
// - 单卷：X.zip / X.cbz；
// - 按字节切的分卷：X.zip.001、X.zip.002…（7-Zip 等「分卷压缩」，拼接即原包）；
// - ZIP 跨卷包：X.z01、X.z02…、X.zip（.zip 是最后一卷，带中央目录）。
// 以后的 X.7z.001…、X.partN.rar 也在这里加。只能从已有卷号的间隙与跨卷包缺 .zip 推断缺卷；最后一卷之后还缺的看不出来，
// 打开时由文件尾记录发现（ZIP 跨卷包的卷数在 .zip 里，spanMissing 按它列出缺的 .zNN；按字节切的缺尾卷则找不到文件尾记录，只能提示「可能缺卷或已损坏」）。
export type VolumeKind = 'single' | 'split' | 'span';
export interface PackVolumes {
  /** 包的名称（包指纹与提示用）：单卷为文件名，按字节切的为去掉卷号的名字（X.zip），跨卷包为 .zip 那一卷的名字。 */
  name: string;
  /** 书名：name 去掉 .zip / .cbz。 */
  title: string;
  kind: VolumeKind;
  /** 现有的卷（原样的文件名），按卷序。 */
  parts: string[];
  /** 缺的卷（按命名规则推出的文件名）。 */
  missing: string[];
}

const SINGLE = /^(.+)\.(zip|cbz)$/i;
const SPLIT = /^(.+\.(?:zip|cbz))\.(\d{3,})$/i;
const SPAN = /^(.+)\.z(\d{2,})$/i;
/** 是不是压缩包（或它的一卷）：按扩展名。 */
export const isPackName = (name: string): boolean => SINGLE.test(name) || SPLIT.test(name) || SPAN.test(name);
/** 书名：去掉卷号与 .zip / .cbz。 */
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

/** ZIP 跨卷包：.zip（name）的文件尾记录说共有 count 卷时，present（现有的卷名）里缺的 .z01…（不分大小写）。 */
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
