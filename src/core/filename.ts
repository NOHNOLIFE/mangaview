import type { HostPlatform } from '../types/platform.ts';

export type NameRules = 'windows' | 'mac' | 'linux';
/** UTF-16 码元数上限（给路径留余量），截断时不拆开代理对。 */
export const NAME_MAX = 200;

/** 判定不了系统时用最严的 windows 规则。 */
export function rulesFor(platform: HostPlatform | null | undefined): NameRules {
  if (platform === 'mac') return 'mac';
  if (platform === 'linux' || platform === 'chromeos' || platform === 'android') return 'linux';
  return 'windows';
}

const WIDE: Record<string, string> = {
  '\\': '＼',
  '/': '／',
  ':': '：',
  '*': '＊',
  '?': '？',
  '"': '＂',
  '<': '＜',
  '>': '＞',
  '|': '｜',
};
const BAD: Record<NameRules, string> = {
  windows: '\\/:*?"<>|',
  mac: '/:',
  linux: '/',
};
// 控制字符跨端均难处理，一律删除
const isControl = (c: string): boolean => {
  const n = c.codePointAt(0) ?? 0;
  return n < 0x20 || n === 0x7f;
};
// windows 保留名只看第一个点之前的部分
const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function mapChar(c: string, rules: NameRules): string | null {
  if (isControl(c)) return null;
  return BAD[rules].includes(c) ? WIDE[c] : c;
}

/** 保持 liveFix(a + b) === liveFix(a) + liveFix(b)，供输入框同步计算新光标位置。 */
export function liveFix(text: string, rules: NameRules): string {
  let out = '';
  for (const c of text) out += mapChar(c, rules) ?? '';
  return out;
}

export type NameMark = [start: number, end: number];
export interface FixedName {
  name: string;
  ok: boolean;
  marks: NameMark[];
}
interface Seg {
  s: string;
  changed: boolean;
}
const text = (segs: readonly Seg[]): string => segs.map((x) => x.s).join('');
function truncate(segs: Seg[]): Seg[] {
  let n = 0,
    i = 0;
  for (; i < segs.length; i++) {
    if (n + segs[i].s.length > NAME_MAX) break;
    n += segs[i].s.length;
  }
  return segs.slice(0, i);
}

export function fixName(name: string, rules: NameRules): FixedName {
  const src = name.trim();
  let segs: Seg[] = [];
  for (const c of src) {
    const m = mapChar(c, rules);
    if (m != null) segs.push({ s: m, changed: m !== c });
  }
  segs = truncate(segs);
  for (let round = 0; round < 2; round++) {
    if (rules === 'windows') {
      while (segs.length && /[. ]/.test(segs[segs.length - 1].s)) segs.pop();
      const t = text(segs),
        dot = t.indexOf('.'),
        base = dot < 0 ? t : t.slice(0, dot);
      if (RESERVED.test(base)) segs.splice([...base].length, 0, { s: '_', changed: true });
    }
    const t = text(segs);
    if (!t || t === '.' || t === '..') segs.push({ s: '_', changed: true });
    if (text(segs).length <= NAME_MAX) break;
    segs = truncate(segs); // 补「_」可能使长度再次超限，须再截并重检末尾
  }
  const out = text(segs),
    marks: NameMark[] = [];
  let at = 0;
  for (const x of segs) {
    if (x.changed) {
      const last = marks[marks.length - 1];
      if (last && last[1] === at) last[1] += x.s.length;
      else marks.push([at, at + x.s.length]);
    }
    at += x.s.length;
  }
  return { name: out, ok: out === src, marks };
}

export function checkName(name: string, rules: NameRules): { name: string; ok: boolean } {
  const r = fixName(name, rules);
  return { name: name.trim(), ok: r.ok };
}

export function uniqueName(name: string, taken: (n: string) => boolean, ext = ''): string {
  if (!taken(name + ext)) return name + ext;
  for (let i = 2; ; i++) {
    const n = name + ' (' + i + ')' + ext;
    if (!taken(n)) return n;
  }
}
