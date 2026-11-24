import { afterEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { writeFileSync, existsSync, unlinkSync, readdirSync } from 'node:fs';
import { EMPTY_DRAFT, type QuestionDraft } from '../../src/shared/content';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { makeEnv, playSession, seededEnv, SAMPLE_DIR, type TestEnv } from '../helpers/services';

let env: TestEnv;
afterEach(() => env?.cleanup());

async function validDraft(e: TestEnv, title = 'Song X'): Promise<QuestionDraft> {
  const asset = await e.s.media.importFile(join(SAMPLE_DIR, 'fx-06.wav'), 'audio');
  return { ...EMPTY_DRAFT, internalTitle: title, songTitle: title, artist: 'Someone', audioAssetId: asset.id, listeningStartMs: 0, cutMs: 4000, revealEndMs: 7000, answers: ['one', 'two', 'three'], correctIndex: 1 };
}

describe('media import', () => {
  it('copies audio into managed storage, probes duration and deduplicates by checksum', async () => {
    env = makeEnv();
    const a = await env.s.media.importFile(join(SAMPLE_DIR, 'fx-01.wav'), 'audio');
    const b = await env.s.media.importFile(join(SAMPLE_DIR, 'fx-01.wav'), 'audio');
    expect(a.id).toBe(b.id);
    expect(a.duration_ms).toBeGreaterThan(12000);
    expect(existsSync(join(env.s.ctx.paths.audioDir, a.stored_name))).toBe(true);
  });

  it('rejects unsupported and disguised files', async () => {
    env = makeEnv();
    const fake = join(env.root, 'song.mp3');
    writeFileSync(fake, 'this is not audio at all, just text pretending');
    await expect(env.s.media.importFile(fake, 'audio')).rejects.toThrow(/Unsupported/);
    await expect(env.s.media.importFile(join(SAMPLE_DIR, 'notes.txt'), 'audio')).rejects.toThrow(/Unsupported/);
  });
});

describe('question publishing and versioning', () => {
  it('blocks publishing invalid content', async () => {
    env = makeEnv();
    const draft = await validDraft(env);
    const cases: [Partial<QuestionDraft>, RegExp][] = [
      [{ audioAssetId: null }, /Audio is missing/],
      [{ cutMs: 0 }, /after the listening start/],
      [{ revealEndMs: 3000 }, /after the cut point/],
      [{ revealEndMs: 999999 }, /beyond the audio length/],
      [{ answers: ['one', '', 'three'] }, /blank/],
      [{ answers: ['One!', 'one', 'three'] }, /Duplicates/],
      [{ correctIndex: null }, /correct answer/],
      [{ artist: '' }, /Artist is required/],
    ];
    for (const [patch, pattern] of cases) {
      const v = env.s.content.createSong({ ...draft, ...patch });
      let message = '';
      try { env.s.content.publish(v.id); } catch (e) { message = [(e as Error).message, ...((e as { details?: string[] }).details ?? [])].join(' '); }
      expect(message, JSON.stringify(patch)).toMatch(pattern);
    }
  });

  it('blocks publishing when the managed audio file has gone missing', async () => {
    env = makeEnv();
    const draft = await validDraft(env);
    const v = env.s.content.createSong(draft);
    const asset = env.s.media.get(draft.audioAssetId!)!;
    unlinkSync(join(env.s.ctx.paths.audioDir, asset.stored_name));
    expect(() => env.s.content.publish(v.id)).toThrow(/cannot be published/);
  });

  it('keeps published versions immutable and edits create a new draft', async () => {
    env = makeEnv();
    const v1 = env.s.content.publish(env.s.content.createSong(await validDraft(env)).id);
    expect(() => env.s.content.saveDraft(v1.id, { ...v1.draft, artist: 'Changed' })).toThrow(/cannot be edited/);
    expect(() => env.s.ctx.db.prepare("UPDATE answer_options SET text = 'hack' WHERE question_version_id = ?").run(v1.id)).toThrow(/immutable/);
    expect(() => env.s.ctx.db.prepare("UPDATE question_versions SET artist = 'hack' WHERE id = ?").run(v1.id)).toThrow(/immutable/);
    const v2 = env.s.content.newDraftFrom(v1.id);
    expect(v2.version).toBe(2);
    const saved = env.s.content.saveDraft(v2.id, { ...v2.draft, answers: ['uno', 'dos', 'tres'] });
    env.s.content.publish(saved.id);
    const song = env.s.content.getSong(v1.songId);
    expect(song.versions.map((v) => [v.version, v.status])).toEqual([[2, 'published'], [1, 'archived']]);
    expect(song.versions[1]!.draft.answers).toEqual(['one', 'two', 'three']);
  });

  it('preserves historical session results after content is edited and archived', async () => {
    env = await seededEnv();
    const { plan, summary } = playSession(env.s, 'History', 'ccccc');
    const qvId = plan.rounds[0]!.questionVersionId;
    const before = env.s.sessions.detail(plan.sessionId);
    const draft = env.s.content.newDraftFrom(qvId);
    env.s.content.saveDraft(draft.id, { ...draft.draft, answers: ['totally', 'different', 'answers'] });
    env.s.content.publish(draft.id);
    env.s.content.archiveSong(draft.songId);
    const after = env.s.sessions.detail(plan.sessionId);
    expect(after.rounds[0]!.options).toEqual(before.rounds[0]!.options);
    expect(after.finalScore).toBe(summary.finalScore);
  });
});

describe('packs', () => {
  it('validates packs: length must match session setting, no missing or repeated songs', async () => {
    env = await seededEnv();
    const pv = env.s.content.createPack('Test pack');
    expect(pv.rounds).toHaveLength(5);
    expect(() => env.s.content.publishPack(pv.id)).toThrow(/cannot be published/);
    const q = env.s.content.publishedQuestions();
    const same = pv.rounds.map((r) => ({ ...r, questionVersionId: q[0]!.id }));
    const saved = env.s.content.savePackDraft(pv.id, same);
    expect(saved.issues.some((i) => /repeats/.test(i.message))).toBe(true);
    const short = env.s.content.savePackDraft(pv.id, pv.rounds.slice(0, 3).map((r, i) => ({ ...r, questionVersionId: q[i]!.id })));
    expect(short.issues.some((i) => /3 rounds/.test(i.message))).toBe(true);
  });

  it('refuses to change session length without a matching pack (live pack becomes not ready)', async () => {
    env = await seededEnv();
    env.s.settings.save({ ...DEFAULT_SETTINGS, gameplay: { ...DEFAULT_SETTINGS.gameplay, songsPerSession: 4 } });
    const r = env.s.content.readiness();
    expect(r.ready).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/5 rounds but sessions are set to 4/);
  });

  it('cleans up only genuinely unreferenced media', async () => {
    env = await seededEnv();
    const extra = await env.s.media.importFile(join(SAMPLE_DIR, 'fx-06.wav'), 'audio');
    // fx-06 is already referenced by a seeded song, so nothing should be removed
    const dry = env.s.media.cleanupUnreferenced(true);
    expect(dry.assets).toHaveLength(0);
    expect(extra.id).toBeTruthy();
    writeFileSync(join(env.s.ctx.paths.audioDir, 'stray.wav'), 'x');
    const run = env.s.media.cleanupUnreferenced(false);
    expect(run.strayFiles).toEqual(['stray.wav']);
    expect(readdirSync(env.s.ctx.paths.audioDir)).toHaveLength(6);
  });
});
