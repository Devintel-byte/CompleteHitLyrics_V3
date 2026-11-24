/** Text helpers shared by nickname validation, answer validation and CSV export. */

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** Counts user-perceived characters (grapheme clusters), so emoji and accents count once. */
export function displayLength(text: string): number {
  if (!segmenter) return Array.from(text).length;
  let count = 0;
  for (const _ of segmenter.segment(text)) count++;
  return count;
}

export function truncateDisplay(text: string, max: number): string {
  if (!segmenter) return Array.from(text).slice(0, max).join('');
  const out: string[] = [];
  for (const s of segmenter.segment(text)) {
    if (out.length >= max) break;
    out.push(s.segment);
  }
  return out.join('');
}

/** Control, format (incl. bidi overrides / zero-width), private-use, surrogate and unassigned code points. */
const FORBIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}]/u;

export function hasForbiddenCharacters(text: string): boolean {
  return FORBIDDEN.test(text);
}

/** Normalisation used to detect duplicate answer options. */
export function normaliseForComparison(text: string): string {
  return text
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Prevents spreadsheet formula interpretation of exported values (CSV injection). */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(rows: readonly (readonly unknown[])[]): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
