import { describe, expect, it } from 'vitest';
import {
  CUE_MAX_CHARS, buildSongCaptions, clipCues, cueAt, formatTimestamp, parseSrt, shiftCues, stripCueMarkup, toSrt, validateCaptions,
} from '@shared/srt';

const SRT = `1
00:00:01,000 --> 00:00:02,500
I remember when we met

2
00:00:02,600 --> 00:00:04,000
down by the harbour lights

3
00:00:04,100 --> 00:00:05,900
and you promised that you'd

4
00:00:06,000 --> 00:00:08,000
STAY WITH ME FOREVER
`;

describe('parseSrt', () => {
  it('reads a well-formed file', () => {
    const { cues, warnings } = parseSrt(SRT);
    expect(warnings).toEqual([]);
    expect(cues).toHaveLength(4);
    expect(cues[0]).toEqual({ startMs: 1000, endMs: 2500, text: 'I remember when we met' });
    expect(cues[3]!.text).toBe('STAY WITH ME FOREVER');
  });

  it('tolerates a BOM, CRLF, dotted milliseconds and missing sequence numbers', () => {
    const { cues, warnings } = parseSrt('﻿00:00:01.000 --> 00:00:02,000\r\nhello\r\n');
    expect(warnings).toEqual([]);
    expect(cues).toEqual([{ startMs: 1000, endMs: 2000, text: 'hello' }]);
  });

  it('strips markup without touching the words', () => {
    expect(stripCueMarkup('<i>down</i> by the {\\an8}lights')).toBe('down by the lights');
    expect(parseSrt('1\n00:00:00,000 --> 00:00:01,000\n<b>bold</b> words\n').cues[0]!.text).toBe('bold words');
  });

  it('keeps multi-line cues as separate lines', () => {
    expect(parseSrt('1\n00:00:00,000 --> 00:00:01,000\nfirst\nsecond\n').cues[0]!.text).toBe('first\nsecond');
  });

  it('trims overlapping cues so only one caption shows at a time', () => {
    const { cues, warnings } = parseSrt('1\n00:00:00,000 --> 00:00:05,000\na\n\n2\n00:00:02,000 --> 00:00:06,000\nb\n');
    expect(cues[0]!.endMs).toBe(2000);
    expect(warnings.join(' ')).toMatch(/overlapping/);
  });

  it('sorts out-of-order cues', () => {
    const { cues } = parseSrt('1\n00:00:05,000 --> 00:00:06,000\nsecond\n\n2\n00:00:01,000 --> 00:00:02,000\nfirst\n');
    expect(cues.map((c) => c.text)).toEqual(['first', 'second']);
  });

  it('skips unusable blocks and says so instead of throwing', () => {
    const { cues, warnings } = parseSrt('1\nnot a timestamp\nbody\n\n2\n00:00:09,000 --> 00:00:08,000\nbackwards\n\n3\n00:00:01,000 --> 00:00:02,000\nkeep me\n');
    expect(cues.map((c) => c.text)).toEqual(['keep me']);
    expect(warnings.length).toBeGreaterThan(0);
  });

  it('reports an empty file rather than returning nothing silently', () => {
    expect(parseSrt('   ').warnings).toEqual(['The file is empty.']);
    expect(parseSrt('   ').cues).toEqual([]);
  });

  it('round-trips through toSrt', () => {
    expect(parseSrt(toSrt(parseSrt(SRT).cues)).cues).toEqual(parseSrt(SRT).cues);
  });
});

describe('formatTimestamp', () => {
  it('formats SubRip timestamps', () => {
    expect(formatTimestamp(0)).toBe('00:00:00,000');
    expect(formatTimestamp(3_661_250)).toBe('01:01:01,250');
  });
});

describe('shiftCues and clipCues', () => {
  it('shifts cues and drops anything pushed before zero', () => {
    const cues = [{ startMs: 500, endMs: 1500, text: 'a' }, { startMs: 4000, endMs: 5000, text: 'b' }];
    expect(shiftCues(cues, -1000)).toEqual([{ startMs: 0, endMs: 500, text: 'a' }, { startMs: 3000, endMs: 4000, text: 'b' }]);
    expect(shiftCues(cues, -2000)).toEqual([{ startMs: 2000, endMs: 3000, text: 'b' }]);
  });

  it('trims cues to the requested window', () => {
    const cues = [{ startMs: 0, endMs: 4000, text: 'a' }];
    expect(clipCues(cues, 1000, 3000)).toEqual([{ startMs: 1000, endMs: 3000, text: 'a' }]);
    expect(clipCues(cues, 5000, 6000)).toEqual([]);
    expect(clipCues(cues, 2000, 1000)).toEqual([]);
  });
});

describe('buildSongCaptions', () => {
  const timing = { listeningStartMs: 1000, cutMs: 6000, revealEndMs: 8000 };

  it('never lets text at or past the cut reach the listening window', () => {
    const { listening, reveal } = buildSongCaptions(parseSrt(SRT).cues, timing);
    expect(listening.map((c) => c.text)).toEqual([
      'I remember when we met',
      'down by the harbour lights',
      "and you promised that you'd",
    ]);
    expect(JSON.stringify(listening)).not.toContain('FOREVER');
    expect(reveal.map((c) => c.text)).toEqual(['STAY WITH ME FOREVER']);
  });

  it('rebases each window so zero is when audio starts on that screen', () => {
    const { listening, reveal } = buildSongCaptions(parseSrt(SRT).cues, timing);
    expect(listening[0]!.startMs).toBe(0); // 1000ms cue at a 1000ms listening start
    expect(reveal[0]!.startMs).toBe(0); // 6000ms cue at a 6000ms cut
  });

  it('clamps a cue that straddles the cut instead of letting it run on', () => {
    const straddling = [{ startMs: 5000, endMs: 7000, text: 'half heard half not' }];
    const { listening, reveal } = buildSongCaptions(straddling, timing);
    expect(listening).toEqual([{ startMs: 4000, endMs: 5000, text: 'half heard half not' }]);
    expect(reveal).toEqual([{ startMs: 0, endMs: 1000, text: 'half heard half not' }]);
  });

  it('applies the sync offset before splitting', () => {
    const late = buildSongCaptions(parseSrt(SRT).cues, { ...timing, offsetMs: 1000 });
    // Everything moves a second later, so the line before the answer now straddles the cut: its tail
    // shows on the reveal screen, and the answer follows it. The clamp still holds.
    expect(late.reveal.map((c) => c.text)).toEqual(["and you promised that you'd", 'STAY WITH ME FOREVER']);
    expect(late.reveal[1]!.startMs).toBe(1000);
    expect(JSON.stringify(late.listening)).not.toContain('FOREVER');
  });

  it('returns empty windows for an empty cue list', () => {
    expect(buildSongCaptions([], timing)).toEqual({ listening: [], reveal: [] });
  });
});

describe('cueAt', () => {
  const cues = [{ startMs: 0, endMs: 1000, text: 'a' }, { startMs: 2000, endMs: 3000, text: 'b' }];

  it('finds the cue covering a moment, and nothing in the gaps', () => {
    expect(cueAt(cues, 0)?.text).toBe('a');
    expect(cueAt(cues, 999)?.text).toBe('a');
    expect(cueAt(cues, 1000)).toBeNull(); // end is exclusive
    expect(cueAt(cues, 1500)).toBeNull();
    expect(cueAt(cues, 2500)?.text).toBe('b');
    expect(cueAt(cues, 3000)).toBeNull();
  });
});

describe('validateCaptions', () => {
  const timing = { listeningStartMs: 1000, cutMs: 6000, revealEndMs: 8000 };

  it('accepts captions that land inside the listening section', () => {
    const { errors, warnings } = validateCaptions(parseSrt(SRT).cues, timing, 14000);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('errors on an empty cue list', () => {
    expect(validateCaptions([], timing, 14000).errors).toHaveLength(1);
  });

  it('warns when nothing falls inside the listening section', () => {
    const late = [{ startMs: 20000, endMs: 21000, text: 'way after' }];
    const { warnings } = validateCaptions(late, timing, 14000);
    expect(warnings.join(' ')).toMatch(/No captions fall inside the listening section/);
    expect(warnings.join(' ')).toMatch(/after the audio ends/);
  });

  it('warns about a cue too long to fit on screen', () => {
    const long = [{ startMs: 1500, endMs: 2500, text: 'x'.repeat(CUE_MAX_CHARS + 1) }];
    expect(validateCaptions(long, timing, 14000).warnings.join(' ')).toMatch(/may not fit on screen/);
  });
});
