// 无 BOM 文件按单字节（latin1 式）处理以保留原编码与样式；UTF-16 需先解码再按原字节序写回
import type { Seconds } from '../types/model.ts';

export interface SubCut {
  start: Seconds;
  end: Seconds | null;
}
export type SubFormat = 'srt' | 'vtt' | 'ass' | 'ssa' | 'lrc';
const FORMATS: ReadonlySet<string> = new Set<SubFormat>(['srt', 'vtt', 'ass', 'ssa', 'lrc']);
export function subFormat(name: string): SubFormat | null {
  const m = /\.([^./\\]+)$/.exec(name),
    ext = m ? m[1].toLowerCase() : '';
  return FORMATS.has(ext) ? (ext as SubFormat) : null;
}

// 毫秒整数运算，避免 0.1 + 0.2 等浮点误差写入时间码
const ms = (t: number): number => Math.round(t * 1000);
const pad = (n: number, w: number): string => String(n).padStart(w, '0');
function split(tms: number, digits: number): { s: number; frac: string } {
  const unit = 10 ** (3 - digits),
    q = Math.round(tms / unit),
    per = 10 ** digits;
  return { s: Math.floor(q / per), frac: pad(q % per, digits) };
}
const fracOf = (digits: string): number => (+digits / 10 ** digits.length) * 1000;

const CUE_TIME = /(?:(\d+):)?(\d{1,2}):(\d{1,2})([,.])(\d{1,3})/;
const CUE_LINE = new RegExp('^(\\s*)(' + CUE_TIME.source + ')(\\s*-->\\s*)(' + CUE_TIME.source + ')(.*)$');
interface Stamp {
  t: number;
  hours: boolean;
  sep: string;
  digits: number;
}
function stampOf(m: RegExpExecArray | string[], at: number): Stamp {
  const h = m[at],
    digits = m[at + 4];
  return {
    t: ((h ? +h : 0) * 3600 + +m[at + 1] * 60 + +m[at + 2]) * 1000 + fracOf(digits),
    hours: h != null,
    sep: m[at + 3],
    digits: digits.length,
  };
}
function cueTime(tms: number, like: Stamp, srt: boolean): string {
  const { s, frac } = split(tms, like.digits),
    h = Math.floor(s / 3600),
    mm = Math.floor(s / 60) % 60,
    ss = s % 60;
  const head = srt || like.hours || h > 0 ? pad(h, 2) + ':' : '';
  return head + pad(mm, 2) + ':' + pad(ss, 2) + like.sep + frac;
}
// 保留原行尾换行符，删块时连同换行移除
const splitLines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const eol = (line: string): string => /\r?\n$/.exec(line)?.[0] ?? '';
const body = (line: string): string => line.slice(0, line.length - eol(line).length);
const blank = (line: string): boolean => !body(line).trim();

function shiftCues(text: string, cut: SubCut, srt: boolean): string {
  const lines = splitLines(text),
    out: string[] = [],
    lo = ms(cut.start),
    hi = cut.end == null ? Infinity : ms(cut.end);
  let i = 0,
    seq = 0;
  while (i < lines.length && blank(lines[i])) out.push(lines[i++]);
  while (i < lines.length) {
    const block: string[] = [];
    while (i < lines.length && !blank(lines[i])) block.push(lines[i++]);
    const gap: string[] = [];
    while (i < lines.length && blank(lines[i])) gap.push(lines[i++]);
    const at = block.findIndex((l) => CUE_LINE.test(body(l)));
    if (at < 0) {
      out.push(...block, ...gap);
      continue;
    }
    const m = CUE_LINE.exec(body(block[at]))!,
      a = stampOf(m, 3),
      b = stampOf(m, 10);
    if (b.t <= lo || a.t >= hi || b.t <= a.t) continue;
    const s = Math.max(a.t, lo) - lo,
      e = Math.min(b.t, hi) - lo;
    block[at] = m[1] + cueTime(s, a, srt) + m[8] + cueTime(e, b, srt) + m[15] + eol(block[at]);
    if (srt && at > 0 && /^\s*\d+\s*$/.test(body(block[at - 1]))) block[at - 1] = String(++seq) + eol(block[at - 1]);
    if (!srt)
      for (let k = at + 1; k < block.length; k++)
        block[k] = block[k].replace(new RegExp('<' + CUE_TIME.source + '>', 'g'), (...g: string[]) => {
          const x = stampOf(g, 1),
            t = Math.min(Math.max(x.t - lo, s), e);
          return '<' + cueTime(t, x, false) + '>';
        });
    out.push(...block, ...gap);
  }
  return out.join('');
}

const ASS_TIME = /^(\s*)(\d+):(\d{1,2}):(\d{1,2})([.:])(\d{1,3})(\s*)$/;
function assTime(tms: number, like: RegExpExecArray): string {
  const digits = like[6].length,
    { s, frac } = split(tms, digits);
  return (
    like[1] +
    Math.floor(s / 3600) +
    ':' +
    pad(Math.floor(s / 60) % 60, 2) +
    ':' +
    pad(s % 60, 2) +
    like[5] +
    frac +
    like[7]
  );
}
const assMs = (m: RegExpExecArray): number => (+m[2] * 3600 + +m[3] * 60 + +m[4]) * 1000 + fracOf(m[6]);

function shiftAss(text: string, cut: SubCut): string {
  const lo = ms(cut.start),
    hi = cut.end == null ? Infinity : ms(cut.end),
    out: string[] = [];
  let events = false,
    iStart = 1,
    iEnd = 2;
  for (const line of splitLines(text)) {
    const s = body(line).trim();
    if (/^\[.*\]$/.test(s)) {
      events = /^\[events\]$/i.test(s);
      out.push(line);
      continue;
    }
    if (events && /^format\s*:/i.test(s)) {
      const names = s
        .slice(s.indexOf(':') + 1)
        .split(',')
        .map((x) => x.trim().toLowerCase());
      if (names.includes('start') && names.includes('end'))
        [iStart, iEnd] = [names.indexOf('start'), names.indexOf('end')];
      out.push(line);
      continue;
    }
    const head = /^(\s*Dialogue\s*:)(.*)$/i.exec(body(line));
    if (!events || !head) {
      out.push(line);
      continue;
    }
    // 只拆到 End 字段，保留后续文本中的逗号
    const need = Math.max(iStart, iEnd) + 1,
      fields: string[] = [];
    let rest = head[2];
    while (fields.length < need) {
      const c = rest.indexOf(',');
      if (c < 0) break;
      fields.push(rest.slice(0, c));
      rest = rest.slice(c + 1);
    }
    const a = fields.length === need ? ASS_TIME.exec(fields[iStart]) : null,
      b = fields.length === need ? ASS_TIME.exec(fields[iEnd]) : null;
    if (!a || !b) {
      out.push(line);
      continue;
    }
    const ta = assMs(a),
      tb = assMs(b);
    if (tb <= lo || ta >= hi || tb <= ta) continue;
    fields[iStart] = assTime(Math.max(ta, lo) - lo, a);
    fields[iEnd] = assTime(Math.min(tb, hi) - lo, b);
    out.push(head[1] + fields.join(',') + ',' + rest + eol(line));
  }
  return out.join('');
}

const LRC_TAG = /\[(\d+):(\d{1,2})(?:([.:])(\d{1,3}))?\]/y;
const LRC_WORD = /<(\d+):(\d{1,2})(?:([.:])(\d{1,3}))?>/g;
interface LrcTag {
  t: number; // 原文时间戳（不含 offset）
  sep?: string;
  digits: number;
}
const lrcMs = (mm: string, ss: string, frac?: string): number => (+mm * 60 + +ss) * 1000 + (frac ? fracOf(frac) : 0);
function lrcTime(tms: number, like: LrcTag): string {
  const { s, frac } = split(tms, like.digits || 3);
  return pad(Math.floor(s / 60), 2) + ':' + pad(s % 60, 2) + (like.sep ? like.sep + frac : '');
}
function shiftLrc(text: string, cut: SubCut): string {
  const lines = splitLines(text),
    lo = ms(cut.start),
    hi = cut.end == null ? Infinity : ms(cut.end);
  let offset = 0; // 毫秒，正值整体提前
  for (const l of lines) {
    const off = /^\[offset:\s*([+-]?\d+)\s*\]$/i.exec(body(l).trim());
    if (off) offset = +off[1];
  }
  const eff = (t: number): number => Math.max(0, t - offset);
  const rows = lines.map((line) => {
    const tags: LrcTag[] = [];
    const s = body(line);
    LRC_TAG.lastIndex = 0;
    let m: RegExpExecArray | null,
      end = 0;
    while ((m = LRC_TAG.exec(s))) {
      tags.push({ t: lrcMs(m[1], m[2], m[4]), sep: m[3], digits: m[4]?.length ?? 0 });
      end = LRC_TAG.lastIndex;
    }
    return { line, tags, rest: s.slice(end) };
  });
  // LRC 无结束时间，切点处仍在显示的最后一句需保留并移到 0
  let lead = -1;
  for (const r of rows) for (const g of r.tags) if (eff(g.t) <= lo) lead = Math.max(lead, eff(g.t));
  const out: string[] = [];
  for (const r of rows) {
    if (!r.tags.length) {
      out.push(r.line);
      continue;
    }
    const kept = r.tags.filter((g) => {
      const e = eff(g.t);
      return e < hi && (e > lo || e === lead);
    });
    if (!kept.length) continue;
    const head = kept.map((g) => '[' + lrcTime(Math.max(0, Math.max(eff(g.t), lo) - lo + offset), g) + ']').join(''),
      rest = r.rest.replace(LRC_WORD, (_, mm: string, ss: string, sep?: string, frac?: string) => {
        const g: LrcTag = { t: lrcMs(mm, ss, frac), sep, digits: frac?.length ?? 0 };
        return '<' + lrcTime(Math.max(0, g.t - lo), g) + '>';
      });
    out.push(head + rest + eol(r.line));
  }
  return out.join('');
}

export function shiftSubText(text: string, fmt: SubFormat, cut: SubCut): string {
  if (fmt === 'srt' || fmt === 'vtt') return shiftCues(text, cut, fmt === 'srt');
  if (fmt === 'ass' || fmt === 'ssa') return shiftAss(text, cut);
  return shiftLrc(text, cut);
}

// 分段调用 fromCharCode，避免大数组触发参数数量上限
function bytesToText(a: Uint8Array): string {
  let s = '';
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
  return s;
}
function textToBytes(s: string): Uint8Array<ArrayBuffer> {
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}
function utf16(a: Uint8Array, le: boolean): string {
  return new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(a.subarray(2));
}
function toUtf16(s: string, le: boolean): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(2 + s.length * 2),
    v = new DataView(out.buffer);
  v.setUint16(0, 0xfeff, le);
  for (let i = 0; i < s.length; i++) v.setUint16(2 + i * 2, s.charCodeAt(i), le);
  return out;
}

export function shiftSubFile(bytes: Uint8Array, name: string, cut: SubCut): Uint8Array<ArrayBuffer> | null {
  const fmt = subFormat(name);
  if (!fmt) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return toUtf16(shiftSubText(utf16(bytes, true), fmt, cut), true);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return toUtf16(shiftSubText(utf16(bytes, false), fmt, cut), false);
  return textToBytes(shiftSubText(bytesToText(bytes), fmt, cut));
}
