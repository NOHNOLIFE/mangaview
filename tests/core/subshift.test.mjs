// 外挂字幕随切片平移（core/subshift.ts）：各格式的平移、跨界截断、窗口外删除，原格式与原编码写回（样式、文件头、换行、GBK / UTF-16 字节原样保留）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { shiftSubFile, shiftSubText, subFormat } from '../../src/core/subshift.ts';

const cut = (start, end = null) => ({ start, end });

test('format from the file name', () => {
  assert.equal(subFormat('0001 ep.zh.SRT'), 'srt');
  assert.equal(subFormat('a.ass'), 'ass');
  assert.equal(subFormat('a.lrc'), 'lrc');
  assert.equal(subFormat('a.sub'), null);
  assert.equal(subFormat('srt'), null);
});

test('SRT: shift, clip at both ends, drop outside, renumber; extra text on the timing line stays', () => {
  const src = [
    '1',
    '00:00:01,000 --> 00:00:03,000',
    'before',
    '',
    '2',
    '00:00:09,500 --> 00:00:11,000 X1:10 X2:20',
    'across the cut',
    '<i>styled</i>',
    '',
    '3',
    '00:01:02,250 --> 00:01:04,000',
    'inside',
    '',
    '4',
    '00:01:09,000 --> 00:01:12,000',
    'across the end',
    '',
    '5',
    '00:01:20,000 --> 00:01:21,000',
    'after',
    '',
  ].join('\n');
  assert.equal(
    shiftSubText(src, 'srt', cut(10, 70)),
    [
      '1',
      '00:00:00,000 --> 00:00:01,000 X1:10 X2:20',
      'across the cut',
      '<i>styled</i>',
      '',
      '2',
      '00:00:52,250 --> 00:00:54,000',
      'inside',
      '',
      '3',
      '00:00:59,000 --> 00:01:00,000',
      'across the end',
      '',
      '', // 块后的空行随块保留；删掉的块连同其后的空行去掉
    ].join('\n'),
  );
});

test('SRT: CRLF line ends and hours over 99 minutes; no end keeps everything after the cut', () => {
  const src = '1\r\n01:40:00,000 --> 01:40:02,500\r\nlate\r\n\r\n';
  assert.equal(shiftSubText(src, 'srt', cut(3600)), '1\r\n00:40:00,000 --> 00:40:02,500\r\nlate\r\n\r\n');
});

test('VTT: header, NOTE and STYLE blocks stay; cue ids and settings stay; hours only where they were; inline times shift', () => {
  const src = [
    'WEBVTT - title',
    '',
    'NOTE kept 00:00:01.000 --> nothing',
    '',
    'STYLE',
    '::cue { color: red }',
    '',
    'intro',
    '00:01.000 --> 00:02.000',
    'gone',
    '',
    'a',
    '00:04.000 --> 00:07.000 align:start line:0',
    '<00:04.500>one <00:06.000>two',
    '',
    '01:00:01.000 --> 01:00:02.000',
    'hour',
    '',
  ].join('\n');
  assert.equal(
    shiftSubText(src, 'vtt', cut(5)),
    [
      'WEBVTT - title',
      '',
      'NOTE kept 00:00:01.000 --> nothing',
      '',
      'STYLE',
      '::cue { color: red }',
      '',
      'a',
      '00:00.000 --> 00:02.000 align:start line:0',
      '<00:00.000>one <00:01.000>two',
      '',
      '00:59:56.000 --> 00:59:57.000',
      'hour',
      '',
    ].join('\n'),
  );
});

test('ASS / SSA: only Dialogue start / end change, by the Format line; header, styles, Comment lines and commas in text stay', () => {
  const head = [
    '[Script Info]',
    'Title: x',
    'PlayResX: 1920',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize',
    'Style: Default,Arial,20',
    '',
    '[Events]',
  ];
  const src = [
    ...head,
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Comment: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,note',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,gone',
    'Dialogue: 0,0:00:09.50,0:00:12.25,Default,,0,0,0,,{\\pos(10,20)}a, b, c',
    'Dialogue: 1,0:01:00.00,0:01:30.00,Default,,0,0,0,,long',
    'Dialogue: 0,0:02:00.00,0:02:01.00,Default,,0,0,0,,late',
  ];
  assert.equal(
    shiftSubText(src.join('\r\n'), 'ass', cut(10, 80)),
    [
      ...head,
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Comment: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,note',
      'Dialogue: 0,0:00:00.00,0:00:02.25,Default,,0,0,0,,{\\pos(10,20)}a, b, c',
      'Dialogue: 1,0:00:50.00,0:01:10.00,Default,,0,0,0,,long',
      '', // 删掉的最后一行连同它自己的换行一起去掉，前一行的换行仍在
    ].join('\r\n'),
  );
  // SSA：Marked 在前；Format 换了顺序时按 Format 找 Start / End。
  const ssa = [
    '[Events]',
    'Format: Marked, End, Start, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: Marked=0,0:00:20.00,0:00:15.00,D,,0,0,0,,x',
  ];
  assert.equal(
    shiftSubText(ssa.join('\n'), 'ssa', cut(10)),
    ['[Events]', ssa[1], 'Dialogue: Marked=0,0:00:10.00,0:00:05.00,D,,0,0,0,,x'].join('\n'),
  );
});

test('LRC: the line showing at the cut moves to 0, earlier ones go, lines at or after the end go; metadata and word times', () => {
  const src = [
    '[ti:Song]',
    '[ar:Someone]',
    '[00:01.00]first',
    '[00:04.50]showing at the cut',
    '[00:06.00][01:30.00]twice <00:06.50>word',
    '[00:20.000]three digits',
    '[00:30.00]at the end',
    '',
  ].join('\n');
  assert.equal(
    shiftSubText(src, 'lrc', cut(5, 30)),
    [
      '[ti:Song]',
      '[ar:Someone]',
      '[00:00.00]showing at the cut',
      '[00:01.00]twice <00:01.50>word',
      '[00:15.000]three digits',
      '',
    ].join('\n'),
  );
  // [offset:+1000]：显示时间早一秒，判断窗口按显示时间，写回的仍是原写法的时间。
  assert.equal(
    shiftSubText('[offset:+1000]\n[00:05.50]a\n[00:07.00]b\n', 'lrc', cut(5)),
    '[offset:+1000]\n[00:01.00]a\n[00:02.00]b\n',
  );
});

test('files: GBK and Shift_JIS bytes stay as they are, UTF-16 BOM keeps its byte order, UTF-8 BOM stays, other formats are left alone', () => {
  // 「中文」GBK = D6 D0 CE C4；「テスト」Shift_JIS = 83 65 83 58 83 67
  const gbk = Uint8Array.from([
    ...Buffer.from('1\n00:00:05,000 --> 00:00:06,000\n'),
    0xd6,
    0xd0,
    0xce,
    0xc4,
    ...Buffer.from('\n'),
  ]);
  assert.deepEqual(
    [...shiftSubFile(gbk, 'a.srt', cut(2))],
    [...Buffer.from('1\n00:00:03,000 --> 00:00:04,000\n'), 0xd6, 0xd0, 0xce, 0xc4, ...Buffer.from('\n')],
  );
  const sjis = Uint8Array.from([...Buffer.from('[00:03.00]'), 0x83, 0x65, 0x83, 0x58, 0x83, 0x67]);
  assert.deepEqual(
    [...shiftSubFile(sjis, 'a.lrc', cut(1))],
    [...Buffer.from('[00:02.00]'), 0x83, 0x65, 0x83, 0x58, 0x83, 0x67],
  );
  const text = '1\n00:00:05,000 --> 00:00:06,000\n中文\n';
  for (const le of [true, false]) {
    const enc = (s) => {
      const b = Buffer.alloc(2 + s.length * 2);
      b.writeUInt16BE(le ? 0xfffe : 0xfeff, 0);
      for (let i = 0; i < s.length; i++)
        le ? b.writeUInt16LE(s.charCodeAt(i), 2 + i * 2) : b.writeUInt16BE(s.charCodeAt(i), 2 + i * 2);
      return new Uint8Array(b);
    };
    assert.deepEqual(
      [...shiftSubFile(enc(text), 'a.srt', cut(5))],
      [...enc('1\n00:00:00,000 --> 00:00:01,000\n中文\n')],
    );
  }
  const bom = Uint8Array.from([
    0xef,
    0xbb,
    0xbf,
    ...Buffer.from('WEBVTT\n\n00:10.000 --> 00:11.000\n'),
    0xe4,
    0xb8,
    0xad,
  ]);
  assert.deepEqual(
    [...shiftSubFile(bom, 'a.vtt', cut(10))],
    [0xef, 0xbb, 0xbf, ...Buffer.from('WEBVTT\n\n00:00.000 --> 00:01.000\n'), 0xe4, 0xb8, 0xad],
  );
  assert.equal(shiftSubFile(gbk, 'a.sub', cut(2)), null);
});
