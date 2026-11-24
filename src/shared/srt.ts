/**
 * SubRip (.srt) captions for the listening section.
 *
 * The important rule lives here: a caption must never show text the player has not heard yet. The cut
 * point is exactly where the missing lyric starts, so anything at or past the cut is the answer. Cues
 * are therefore clamped to the cut for the LISTENING screen, and the cut-to-reveal text is kept
 * separately for the REVEAL screen, where the lyric is already public.
 */

export interface Cue {
  /** Milliseconds, absolute positions in the audio file (the same clock as the timing markers). */
  startMs: number;
  endMs: number;
  text: string;
}

export interface SrtParseResult {
  cues: Cue[];
  /** Human-readable problems. Parsing is forgiving: bad blocks are skipped and reported. */
  warnings: string[];
}

const TIME = /(\d{1,3}):([0-5]?\d):([0-5]?\d)[,.](\d{1,3})/;
const ARROW = /-{1,2}>/;

function toMs(h: string, m: string, s: string, ms: string): number {
  return Number(h) * 3600000 + Number(m) * 60000 + Number(s) * 1000 + Number(ms.padEnd(3, '0'));
}

/** Strips the markup SubRip allows (and the HTML some tools emit) without touching the words. */
export function stripCueMarkup(text: string): string {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/\{\\?[^}]*\}/g, '')
    .replace(/\r/g, '')
    // Stripping control characters is this function's purpose, so the literal range is intended.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim();
}

/**
 * Parses SubRip text. Accepts the common deviations: missing sequence numbers, `.` instead of `,`
 * for milliseconds, CRLF, a BOM, and blank lines inside a cue.
 */
export function parseSrt(input: string): SrtParseResult {
  const warnings: string[] = [];
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return { cues: [], warnings: ['The file is empty.'] };

  const cues: Cue[] = [];
  // Split on blank lines, then look for the timing line inside each block.
  const blocks = text.split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;
    const timeIndex = lines.findIndex((l) => ARROW.test(l) && TIME.test(l));
    if (timeIndex === -1) {
      // A block with no timing line at all is usually a stray header; mention it once.
      if (cues.length === 0 && warnings.length === 0) warnings.push('Skipped a block with no timing line. Is this really a .srt file?');
      continue;
    }
    const [left, right] = lines[timeIndex]!.split(ARROW);
    const a = TIME.exec(left ?? '');
    const b = TIME.exec(right ?? '');
    if (!a || !b) {
      warnings.push(`Skipped a cue with an unreadable timestamp: "${lines[timeIndex]!.trim().slice(0, 40)}".`);
      continue;
    }
    const startMs = toMs(a[1]!, a[2]!, a[3]!, a[4]!);
    const endMs = toMs(b[1]!, b[2]!, b[3]!, b[4]!);
    const body = stripCueMarkup(lines.slice(timeIndex + 1).join('\n'));
    if (!body) continue;
    if (endMs <= startMs) {
      warnings.push(`Skipped a cue that ends before it starts (at ${formatTimestamp(startMs)}).`);
      continue;
    }
    cues.push({ startMs, endMs, text: body });
  }

  cues.sort((x, y) => x.startMs - y.startMs);

  // Overlaps are legal SubRip but look broken on one caption line, so trim them back.
  let fixedOverlaps = 0;
  for (let i = 1; i < cues.length; i++) {
    const prev = cues[i - 1]!;
    const cur = cues[i]!;
    if (prev.endMs > cur.startMs) {
      prev.endMs = cur.startMs;
      fixedOverlaps++;
    }
  }
  if (fixedOverlaps > 0) warnings.push(`Shortened ${fixedOverlaps} overlapping cue(s) so only one caption shows at a time.`);
  if (cues.length === 0 && warnings.length === 0) warnings.push('No usable cues were found.');
  return { cues: cues.filter((c) => c.endMs > c.startMs), warnings };
}

export function formatTimestamp(ms: number): string {
  const sign = ms < 0 ? '-' : '';
  const t = Math.abs(Math.round(ms));
  const h = Math.floor(t / 3600000);
  const m = Math.floor((t % 3600000) / 60000);
  const s = Math.floor((t % 60000) / 1000);
  const msec = t % 1000;
  return `${sign}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(msec).padStart(3, '0')}`;
}

export function toSrt(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${formatTimestamp(c.startMs)} --> ${formatTimestamp(c.endMs)}\n${c.text}`).join('\n\n') + '\n';
}

/** Shifts every cue by `offsetMs`, dropping anything pushed before zero. */
export function shiftCues(cues: Cue[], offsetMs: number): Cue[] {
  return cues
    .map((c) => ({ ...c, startMs: c.startMs + offsetMs, endMs: c.endMs + offsetMs }))
    .filter((c) => c.endMs > 0)
    .map((c) => ({ ...c, startMs: Math.max(0, c.startMs) }));
}

/** Keeps only what overlaps [fromMs, toMs) and trims the edges to that window. */
export function clipCues(cues: Cue[], fromMs: number, toMs: number): Cue[] {
  if (toMs <= fromMs) return [];
  const out: Cue[] = [];
  for (const c of cues) {
    const startMs = Math.max(c.startMs, fromMs);
    const endMs = Math.min(c.endMs, toMs);
    if (endMs > startMs) out.push({ startMs, endMs, text: c.text });
  }
  return out;
}

export interface SongCaptions {
  /** Cues for the LISTENING screen, already clamped so nothing at or past the cut can render. */
  listening: Cue[];
  /** Cues between the cut and the reveal end: the missing lyric. Only used on the REVEAL screen. */
  reveal: Cue[];
}

export interface CaptionTiming {
  listeningStartMs: number;
  cutMs: number;
  revealEndMs: number;
  /** Positive moves captions later. Applied before any clipping. */
  offsetMs?: number;
}

/**
 * Splits parsed cues into the two windows the player needs, with positions rebased so 0 is the moment
 * audio starts on each screen. The listening set can never contain anything from the cut onwards.
 */
export function buildSongCaptions(cues: Cue[], t: CaptionTiming): SongCaptions {
  const shifted = t.offsetMs ? shiftCues(cues, t.offsetMs) : cues;
  const rebase = (list: Cue[], zero: number): Cue[] =>
    list.map((c) => ({ startMs: Math.max(0, c.startMs - zero), endMs: c.endMs - zero, text: c.text })).filter((c) => c.endMs > 0);
  return {
    listening: rebase(clipCues(shifted, t.listeningStartMs, t.cutMs), t.listeningStartMs),
    reveal: rebase(clipCues(shifted, t.cutMs, t.revealEndMs), t.cutMs),
  };
}

/** The cue to show at `elapsedMs` on a screen, or null for a gap. Cues are assumed sorted. */
export function cueAt(cues: Cue[], elapsedMs: number): Cue | null {
  for (const c of cues) {
    if (elapsedMs < c.startMs) return null;
    if (elapsedMs < c.endMs) return c;
  }
  return null;
}

export const SRT_MAX_BYTES = 256 * 1024;
export const SRT_MAX_CUES = 2000;
export const CUE_MAX_CHARS = 220;

/** Checks a caption file against a song's timing. Errors block saving; warnings do not. */
export function validateCaptions(
  cues: Cue[],
  t: { listeningStartMs: number | null; cutMs: number | null; revealEndMs: number | null },
  audioDurationMs: number | null,
): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (cues.length === 0) errors.push('No caption cues were found in the file.');
  if (cues.length > SRT_MAX_CUES) errors.push(`Too many cues (${cues.length}). The limit is ${SRT_MAX_CUES}.`);
  for (const c of cues) {
    if (c.text.length > CUE_MAX_CHARS) {
      warnings.push(`A cue at ${formatTimestamp(c.startMs)} is ${c.text.length} characters and may not fit on screen.`);
      break;
    }
  }
  const last = cues[cues.length - 1];
  if (last && audioDurationMs !== null && last.startMs > audioDurationMs) {
    warnings.push('Captions start after the audio ends. Check the sync offset.');
  }
  if (t.listeningStartMs !== null && t.cutMs !== null) {
    const inWindow = clipCues(cues, t.listeningStartMs, t.cutMs);
    if (inWindow.length === 0) {
      warnings.push('No captions fall inside the listening section, so nothing will show during play. Adjust the sync offset or the timing markers.');
    }
  }
  return { errors, warnings };
}
