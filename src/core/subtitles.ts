import { extOf } from './model.ts';
export interface Cue {
  start: number;
  end: number;
  text: string;
}
import { norm } from './match.ts';

// 无 BOM 时按语言顺序尝试常见东亚编码严格解码，全失败则回退宽松 UTF-8
const LEGACY: Record<string, string[]> = {
  zh: ['gb18030', 'big5', 'shift_jis', 'euc-kr'],
  ja: ['shift_jis', 'gb18030', 'big5', 'euc-kr'],
  ko: ['euc-kr', 'gb18030', 'big5', 'shift_jis'],
};
export function encodings(lang = 'en', locales: readonly string[] = []): string[] {
  const list = [...(LEGACY[lang] ?? LEGACY.zh)];
  if (lang === 'zh' && locales.some((l) => /^zh-(tw|hk|mo|hant)/i.test(l))) {
    list.splice(list.indexOf('big5'), 1);
    list.unshift('big5');
  }
  return ['utf-8', ...list];
}
export function decodeSubs(buf: ArrayBuffer | Uint8Array, lang?: string, locales?: readonly string[]): string {
  const a = buf instanceof Uint8Array ? buf : new Uint8Array(buf),
    dec = (enc: string, from = 0, fatal = false): string => new TextDecoder(enc, { fatal }).decode(a.subarray(from));
  if (a[0] === 0xef && a[1] === 0xbb && a[2] === 0xbf) return dec('utf-8', 3);
  if (a[0] === 0xff && a[1] === 0xfe) return dec('utf-16le', 2);
  if (a[0] === 0xfe && a[1] === 0xff) return dec('utf-16be', 2);
  for (const enc of encodings(lang, locales))
    try {
      return dec(enc, 0, true);
    } catch {}
  return dec('utf-8');
}

export function clockOf(s: string | null | undefined): number {
  const m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d+))?\s*$/.exec(s ?? '');
  if (!m) return NaN;
  return (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3] + (m[4] ? +('0.' + m[4]) : 0);
}
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lrm: '',
  rlm: '',
};
const entities = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all: string, k: string) => {
    if (k[0] === '#') {
      const n = k[1] === 'x' || k[1] === 'X' ? parseInt(k.slice(2), 16) : +k.slice(1);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[k.toLowerCase()] ?? all;
  });
const lines = (s: string): string =>
  s
    .split('\n')
    .map((x) => x.replace(/[ \t\xa0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
const markup = (s: string): string =>
  lines(
    entities(
      s
        .replace(/<rt[^>]*>[\s\S]*?<\/rt>/gi, '')
        .replace(/<[^>]*>/g, '')
        .replace(/\{\\[^}]*\}/g, ''),
    ),
  );

function parseCues(text: string): Cue[] {
  const out: Array<{ start: number; end: number; lines: string[] }> = [];
  let cur: { start: number; end: number; lines: string[] } | null = null,
    skip = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) {
      cur = null;
      skip = false;
      continue;
    }
    if (skip) continue;
    const arrow = line.indexOf('-->');
    if (arrow >= 0) {
      const start = clockOf(line.slice(0, arrow)),
        end = clockOf(
          line
            .slice(arrow + 3)
            .trim()
            .split(/\s+/)[0],
        );
      // 缺空行的 SRT 中时间行前紧邻的纯数字行是下一条序号，不计入上一条正文
      if (cur && /^\d+$/.test(cur.lines.at(-1) ?? '')) cur.lines.pop();
      cur = Number.isFinite(start) && Number.isFinite(end) ? { start, end, lines: [] } : null;
      if (cur) out.push(cur);
      else skip = true;
      continue;
    }
    if (cur) cur.lines.push(raw);
    else if (/^(WEBVTT|NOTE|STYLE|REGION)(\s|$)/.test(line)) skip = true;
  }
  return out.map(({ start, end, lines: l }) => ({ start, end, text: markup(l.join('\n')) }));
}

function assText(s: string): string {
  let out = '',
    drawing = false;
  for (const part of s.split(/(\{[^}]*\})/)) {
    if (part.startsWith('{') && part.endsWith('}')) {
      for (const m of part.matchAll(/\\p(\d+)/g)) drawing = +m[1] > 0;
      continue;
    }
    if (!drawing) out += part;
  }
  return lines(out.replace(/\\N/g, '\n').replace(/\\[nh]/g, ' '));
}
// 同一时间与文本的多层（如描边、阴影）去重只留一条
function parseAss(text: string): Cue[] {
  const out: Cue[] = [],
    seen = new Set<string>();
  let events = false,
    format = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      events = /^\[events\]$/i.test(line);
      continue;
    }
    if (!events) continue;
    const m = /^(format|dialogue)\s*:(.*)$/i.exec(line);
    if (!m) continue;
    if (m[1].toLowerCase() === 'format') {
      const f = m[2].split(',').map((x) => x.trim().toLowerCase());
      if (f.includes('start') && f.includes('end') && f.at(-1) === 'text') format = f;
      continue;
    }
    const v = m[2].split(','),
      n = format.length;
    if (v.length < n) continue;
    const fields = [...v.slice(0, n - 1), v.slice(n - 1).join(',')],
      at = (k: string): string => fields[format.indexOf(k)],
      start = clockOf(at('start')),
      end = clockOf(at('end')),
      t = assText(at('text'));
    const key = start + '|' + end + '|' + t;
    if (!Number.isFinite(start) || !Number.isFinite(end) || seen.has(key)) continue;
    seen.add(key);
    out.push({ start, end, text: t });
  }
  return out;
}

function parseLrc(text: string): Cue[] {
  const rows: Array<{ t: number; text: string }> = [];
  let offset = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim(),
      off = /^\[offset:\s*([+-]?\d+)\s*\]$/i.exec(line);
    if (off) {
      offset = +off[1] / 1000;
      continue;
    }
    const tags = /^(\[\d+:\d{1,2}(?:[.:]\d+)?\]\s*)+/.exec(line);
    if (!tags) continue;
    const words = lines(line.slice(tags[0].length).replace(/<\d+:\d{1,2}(?:[.:]\d+)?>/g, ''));
    for (const m of tags[0].matchAll(/\[(\d+):(\d{1,2})(?:[.:](\d+))?\]/g))
      rows.push({ t: +m[1] * 60 + +m[2] + (m[3] ? +('0.' + m[3]) : 0), text: words });
  }
  for (const r of rows) r.t = Math.max(0, r.t - offset);
  rows.sort((a, b) => a.t - b.t);
  const out: Cue[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].text) continue;
    let j = i + 1;
    while (j < rows.length && rows[j].t <= rows[i].t) j++;
    out.push({ start: rows[i].t, end: j < rows.length ? rows[j].t : Infinity, text: rows[i].text });
  }
  return out;
}

const PARSERS: Record<string, (text: string) => Cue[]> = {
  srt: parseCues,
  vtt: parseCues,
  ass: parseAss,
  ssa: parseAss,
  lrc: parseLrc,
};
export function parseSubs(text: string, name = ''): Cue[] {
  if (typeof text !== 'string') return [];
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n?/g, '\n');
  let fn = PARSERS[extOf(name)];
  if (!fn)
    fn = /^\s*\[script info\]/i.test(text)
      ? parseAss
      : /-->/.test(text)
        ? parseCues
        : /^\s*\[\d+:\d/m.test(text)
          ? parseLrc
          : () => [];
  return fn(text)
    .filter((c) => Number.isFinite(c.start) && c.start >= 0 && c.end > c.start && c.text)
    .sort((a, b) => a.start - b.start);
}

// reach[i] 缓存前 i 条的最晚结束时间，二分后往回扫不遗漏长跨度重叠字幕
const reachOf = new WeakMap<readonly Cue[], number[]>();
export function cuesAt(cues: readonly Cue[] | null | undefined, t: number): Cue[] {
  if (!cues?.length || !Number.isFinite(t)) return [];
  let reach = reachOf.get(cues);
  if (!reach) {
    reach = [];
    let r = -Infinity;
    for (const c of cues) reach.push((r = Math.max(r, c.end)));
    reachOf.set(cues, reach);
  }
  let lo = 0,
    hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].start <= t) lo = mid + 1;
    else hi = mid;
  }
  const out: Cue[] = [];
  for (let i = lo - 1; i >= 0 && reach[i] > t; i--) if (cues[i].end > t) out.push(cues[i]);
  return out.reverse();
}
function lastStarted(cues: readonly Cue[], t: number): number {
  let lo = 0,
    hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].start <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

export function cueIndex(cues: readonly Cue[] | null | undefined, t: number): number {
  if (!cues?.length) return -1;
  if (!Number.isFinite(t)) return 0;
  const shown = cuesAt(cues, t).at(-1);
  if (shown) return cues.lastIndexOf(shown);
  return Math.max(0, lastStarted(cues, t));
}

// 右键横向拖动类似滑动屏幕（向左拖为下一条），与画面快进方向（scrub.ts）相反
export const cueDir = (dx: number, prev = 0): number => (dx < 0 ? 1 : dx > 0 ? -1 : prev || 1);

// EPS 容差：跳到某条开始时间后播放位置可能略早一点
export const EPS = 0.05;
export function cueStep(cues: readonly Cue[] | null | undefined, t: number, dir: number): number {
  if (!cues?.length || !Number.isFinite(t)) return -1;
  const now = t + EPS,
    i = lastStarted(cues, now);
  if (dir > 0) return i + 1 < cues.length ? i + 1 : -1;
  if (i < 0) return -1;
  const shown = cuesAt(cues, now).at(-1);
  if (!shown) return i;
  const from = cues.lastIndexOf(shown);
  for (let k = from - 1; k >= 0; k--) if (cues[k].start < shown.start) return lastStarted(cues, cues[k].start);
  return -1;
}

export function findCues(cues: readonly Cue[] | null | undefined, query: string | null | undefined): number[] {
  const q = norm(query);
  const out: number[] = [],
    list = cues ?? [];
  for (let i = 0; i < list.length; i++) if (!q || norm(list[i].text).includes(q)) out.push(i);
  return out;
}
