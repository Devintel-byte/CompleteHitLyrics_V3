import { displayLength, hasForbiddenCharacters } from './text';

export type NicknameResult = { ok: true; value: string } | { ok: false; reason: 'blank' | 'too_long' | 'invalid_characters' };

/** Trim, collapse internal whitespace, reject blank names and control characters, enforce the displayed length. */
export function validateNickname(raw: string, maxLength: number): NicknameResult {
  if (typeof raw !== 'string') return { ok: false, reason: 'blank' };
  const normalised = raw.normalize('NFC');
  if (hasForbiddenCharacters(normalised.replace(/[ \t]/g, ''))) return { ok: false, reason: 'invalid_characters' };
  const value = normalised.trim().replace(/\s+/g, ' ');
  if (value.length === 0) return { ok: false, reason: 'blank' };
  if (displayLength(value) > maxLength) return { ok: false, reason: 'too_long' };
  return { ok: true, value };
}

export const NICKNAME_ERRORS: Record<'blank' | 'too_long' | 'invalid_characters', string> = {
  blank: 'Enter a name',
  too_long: 'Name is too long',
  invalid_characters: 'Letters, numbers and symbols only',
};
