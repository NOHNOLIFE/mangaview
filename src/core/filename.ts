// 导出名与书名的合法性：按系统的规则（windows / mac / linux）判定与改写文件名，纯函数（提案 {HiBako_H}/pwa/docs/proposals/book-export.zh-CN.md §3.1）。
// 导出书籍（判定全部导出名、改写表与高亮、重名加「 (2)」）与重命名书的输入框（随输入把不允许的字符换全角）共用这里的规则。
// 规则按 SystemHost.platform() 选（rulesFor）；判定不了系统时用 windows 规则（最严）。不碰 DOM、不读盘。
import type { HostPlatform } from '../types/platform.ts';

/** 文件名的规则集。 */
export type NameRules = 'windows' | 'mac' | 'linux';
/** 名字的上限（UTF-16 码元数，给路径留余量）：超过算过长，改写时截断（不截断代理对）。 */
export const NAME_MAX = 200;

/** 系统 → 规则：ChromeOS、Android 按 linux；其余（含 'unknown'）按 windows（兼容规则）。 */
export function rulesFor(platform: HostPlatform | null | undefined): NameRules {
  if (platform === 'mac') return 'mac';
  if (platform === 'linux' || platform === 'chromeos' || platform === 'android') return 'linux';
  return 'windows';
}

/** 不允许的字符 → 对应的全角字符。 */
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
/** 各规则不允许的字符（控制字符另算，各规则都删掉）。 */
const BAD: Record<NameRules, string> = {
  windows: '\\/:*?"<>|',
  mac: '/:',
  linux: '/',
};
// 控制字符（C0 与 DEL）：linux 只禁空字符，但文件名里的控制字符在哪里都难以处理，一律删掉。
const isControl = (c: string): boolean => {
  const n = c.codePointAt(0) ?? 0;
  return n < 0x20 || n === 0x7f;
};
// windows 的保留名：只看第一个点之前的部分（带扩展名也算），不分大小写。
const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** 逐字符：不允许的换全角，控制字符删掉（null），其余原样。换全角前后都是一个 UTF-16 码元。 */
function mapChar(c: string, rules: NameRules): string | null {
  if (isControl(c)) return null;
  return BAD[rules].includes(c) ? WIDE[c] : c;
}

/** 重命名输入框用：只把不允许的字符换全角、删控制字符；不去空白、不截断、不处理末尾的点与保留名（输入中途的状态）。
 * 逐字符映射，所以 liveFix(a + b) === liveFix(a) + liveFix(b)：输入框的新光标位置 = liveFix(光标前的文字).length。 */
export function liveFix(text: string, rules: NameRules): string {
  let out = '';
  for (const c of text) out += mapChar(c, rules) ?? '';
  return out;
}

/** 改写后名字里被改动的字符区间 [开始, 结束)（UTF-16 下标）：界面高亮用。删掉的字符不在结果里，没有区间。 */
export type NameMark = [start: number, end: number];
export interface FixedName {
  /** 改写后的名字（已去首尾空白）。 */
  name: string;
  /** 原名（去首尾空白后）本来就合法：name 与它相同。 */
  ok: boolean;
  marks: NameMark[];
}
interface Seg {
  s: string;
  changed: boolean;
}
const text = (segs: readonly Seg[]): string => segs.map((x) => x.s).join('');
// 截到 NAME_MAX 个码元以内：按码点逐个累计，不拆开代理对。
function truncate(segs: Seg[]): Seg[] {
  let n = 0,
    i = 0;
  for (; i < segs.length; i++) {
    if (n + segs[i].s.length > NAME_MAX) break;
    n += segs[i].s.length;
  }
  return segs.slice(0, i);
}

/**
 * 导出用：把名字改写成当前规则下合法的。先去首尾空白，再：不允许的字符换全角、控制字符删掉、过长截到 NAME_MAX；
 * windows 下末尾的点（及随之露出的空格）删掉、保留名（CON、PRN、AUX、NUL、COM1–9、LPT1–9，带扩展名也算）在保留部分后加「_」；
 * 改写后为空（或为 . / ..）时补「_」。结果再判定一次一定合法（checkName(fixName(x).name).ok 为真）。
 */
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
    segs = truncate(segs); // 加的「_」让名字超长了：再截一次、再查一遍末尾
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

/** 判定：先去首尾空白，再看在当前规则下是否合法（即 fixName 不需要改动）。 */
export function checkName(name: string, rules: NameRules): { name: string; ok: boolean } {
  const r = fixName(name, rules);
  return { name: name.trim(), ok: r.ok };
}

/**
 * 去重：taken(候选全名) 为真时依次试「name (2)」「name (3)」…（序号加在扩展名之前），返回第一个没被占用的全名（含 ext）。
 * 比较是否占用（如 windows 下不分大小写）由 taken 自己决定。
 */
export function uniqueName(name: string, taken: (n: string) => boolean, ext = ''): string {
  if (!taken(name + ext)) return name + ext;
  for (let i = 2; ; i++) {
    const n = name + ' (' + i + ')' + ext;
    if (!taken(n)) return n;
  }
}
