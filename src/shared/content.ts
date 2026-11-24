import { z } from 'zod';
import { displayLength, hasForbiddenCharacters, normaliseForComparison } from './text';

export const DIFFICULTIES = ['easy', 'medium', 'hard', 'hardest'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];
export const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard', hardest: 'Hardest' };
export const DEFAULT_DIFFICULTY_SEQUENCE: Difficulty[] = ['easy', 'easy', 'medium', 'hard', 'hardest'];

export const ANSWER_MAX_CHARS = 60;
/** Above this, two lines may not fit on the smallest supported display. Warning, not error. */
export const ANSWER_WARN_CHARS = 42;
export const WARMUP_MAX_CHARS = 32;

export const QuestionDraftSchema = z.object({
  internalTitle: z.string().trim().min(1).max(120),
  songTitle: z.string().trim().max(120),
  artist: z.string().trim().max(120),
  genre: z.string().trim().max(60),
  tags: z.array(z.string().trim().min(1).max(40)).max(20),
  difficulty: z.enum(DIFFICULTIES),
  audioAssetId: z.string().uuid().nullable(),
  listeningStartMs: z.number().int().min(0).nullable(),
  cutMs: z.number().int().min(0).nullable(),
  revealEndMs: z.number().int().min(0).nullable(),
  answers: z.tuple([z.string().max(200), z.string().max(200), z.string().max(200)]),
  /** Index 0..2 of the correct answer in `answers`, or null if not chosen yet. */
  correctIndex: z.number().int().min(0).max(2).nullable(),
  approvalNotes: z.string().max(2000),
  rightsNotes: z.string().max(2000),
  /** Raw SubRip text, or null when the song has no captions. */
  captionsSrt: z.string().max(262144).nullable(),
  /** Positive shifts captions later, to line a file up with the audio. */
  captionsOffsetMs: z.number().int().min(-600000).max(600000),
  /** Original file name, shown in the editor so the operator knows what is loaded. */
  captionsName: z.string().max(200).nullable(),
});
export type QuestionDraft = z.infer<typeof QuestionDraftSchema>;

export const EMPTY_DRAFT: QuestionDraft = {
  internalTitle: '',
  songTitle: '',
  artist: '',
  genre: '',
  tags: [],
  difficulty: 'easy',
  audioAssetId: null,
  listeningStartMs: null,
  cutMs: null,
  revealEndMs: null,
  answers: ['', '', ''],
  correctIndex: null,
  approvalNotes: '',
  rightsNotes: '',
  captionsSrt: null,
  captionsOffsetMs: 0,
  captionsName: null,
};

export interface ValidationIssue {
  field: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface AudioFacts {
  exists: boolean;
  readable: boolean;
  durationMs: number | null;
}

export function validateTiming(t: { listeningStartMs: number | null; cutMs: number | null; revealEndMs: number | null }, durationMs: number | null): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (field: string, message: string) => issues.push({ field, message, severity: 'error' });
  if (t.listeningStartMs === null) err('listeningStartMs', 'Set the listening start.');
  if (t.cutMs === null) err('cutMs', 'Set the cut point.');
  if (t.revealEndMs === null) err('revealEndMs', 'Set the reveal end.');
  if (issues.length) return issues;
  const s = t.listeningStartMs as number, c = t.cutMs as number, r = t.revealEndMs as number;
  if (s < 0) err('listeningStartMs', 'Listening start must be 0 or later.');
  if (!(s < c)) err('cutMs', 'Cut point must be after the listening start.');
  if (!(c < r)) err('revealEndMs', 'Reveal end must be after the cut point.');
  if (durationMs !== null && r > durationMs) err('revealEndMs', `Reveal end is beyond the audio length (${(durationMs / 1000).toFixed(2)}s).`);
  if (c - s < 1000) issues.push({ field: 'cutMs', message: 'Listening section is under 1 second.', severity: 'warning' });
  if (r - c < 500) issues.push({ field: 'revealEndMs', message: 'Reveal section is under 0.5 seconds.', severity: 'warning' });
  return issues;
}

export function validateAnswers(answers: readonly string[], correctIndex: number | null): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const seen = new Map<string, number>();
  answers.forEach((raw, i) => {
    const field = `answers.${i}`;
    const text = raw.trim();
    if (!text) return issues.push({ field, message: `Answer ${'ABC'[i]} is blank.`, severity: 'error' });
    if (hasForbiddenCharacters(text.replace(/[ \t]/g, ''))) issues.push({ field, message: 'Contains control characters.', severity: 'error' });
    const len = displayLength(text);
    if (len > ANSWER_MAX_CHARS) issues.push({ field, message: `Too long (${len}/${ANSWER_MAX_CHARS}).`, severity: 'error' });
    else if (len > ANSWER_WARN_CHARS) issues.push({ field, message: 'May not fit on two lines on small screens.', severity: 'warning' });
    const norm = normaliseForComparison(text);
    const dup = seen.get(norm);
    if (dup !== undefined) issues.push({ field, message: `Duplicates answer ${'ABC'[dup]}.`, severity: 'error' });
    else seen.set(norm, i);
    return undefined;
  });
  if (correctIndex === null) issues.push({ field: 'correctIndex', message: 'Choose the correct answer.', severity: 'error' });
  return issues;
}

/** Full publish check. Publishing fails when any error-severity issue is present. */
export function validateQuestionForPublish(draft: QuestionDraft, audio: AudioFacts | null): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (field: string, message: string) => issues.push({ field, message, severity: 'error' });
  if (!draft.internalTitle.trim()) err('internalTitle', 'Internal title is required.');
  if (!draft.songTitle.trim()) err('songTitle', 'Song title is required.');
  if (!draft.artist.trim()) err('artist', 'Artist is required.');
  if (!draft.audioAssetId || !audio) err('audioAssetId', 'Audio is missing.');
  else if (!audio.exists) err('audioAssetId', 'Audio file is missing from managed storage.');
  else if (!audio.readable || audio.durationMs === null) err('audioAssetId', 'Audio file is unreadable.');
  issues.push(...validateTiming(draft, audio?.durationMs ?? null));
  issues.push(...validateAnswers(draft.answers, draft.correctIndex));
  return issues;
}

export const RevealMetadataSchema = z.enum(['hide', 'show']);
export const PackRoundDraftSchema = z.object({
  questionVersionId: z.string().uuid().nullable(),
  warmupText: z.string().trim().max(WARMUP_MAX_CHARS),
  difficulty: z.enum(DIFFICULTIES),
  revealMetadata: RevealMetadataSchema,
});
export type PackRoundDraft = z.infer<typeof PackRoundDraftSchema>;

export interface PackQuestionFacts {
  id: string;
  status: 'draft' | 'published' | 'archived';
  difficulty: Difficulty;
  songId: string;
  label: string;
  publishIssues: ValidationIssue[];
}

export function validatePack(rounds: readonly PackRoundDraft[], expectedRounds: number, lookup: (id: string) => PackQuestionFacts | undefined): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (field: string, message: string) => issues.push({ field, message, severity: 'error' });
  if (rounds.length !== expectedRounds) err('rounds', `Pack has ${rounds.length} rounds but sessions are set to ${expectedRounds} songs.`);
  const songsUsed = new Map<string, number>();
  rounds.forEach((r, i) => {
    const f = `rounds.${i}`;
    if (!r.questionVersionId) return err(f, `Round ${i + 1} has no song.`);
    const q = lookup(r.questionVersionId);
    if (!q) return err(f, `Round ${i + 1} references a missing question.`);
    if (q.status !== 'published') err(f, `Round ${i + 1}: "${q.label}" is not a published version.`);
    if (q.publishIssues.some((x) => x.severity === 'error')) err(f, `Round ${i + 1}: "${q.label}" has invalid content or missing media.`);
    if (q.difficulty !== r.difficulty) issues.push({ field: f, message: `Round ${i + 1}: song difficulty (${q.difficulty}) differs from slot (${r.difficulty}).`, severity: 'warning' });
    const prev = songsUsed.get(q.songId);
    if (prev !== undefined) err(f, `Round ${i + 1} repeats the song used in round ${prev + 1}.`);
    else songsUsed.set(q.songId, i);
    return undefined;
  });
  return issues;
}

export const hasErrors = (issues: readonly ValidationIssue[]) => issues.some((i) => i.severity === 'error');
