import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServices, type Services } from '../../src/main/services';
import { silentLogger } from '../../src/main/services/logger';
import { EMPTY_DRAFT, DEFAULT_DIFFICULTY_SEQUENCE } from '../../src/shared/content';
import { FIXTURE_WAVS, fixtureAudioDir } from './fixture-audio';

/** Synthesised audio fixtures: the app itself ships no content. */
export const SAMPLE_DIR = fixtureAudioDir();

export interface TestEnv {
  s: Services;
  root: string;
  clock: { t: number; nowIso(): string; nowMs(): number };
  cleanup(): void;
}

export function makeEnv(root = mkdtempSync(join(tmpdir(), 'cth-test-'))): TestEnv {
  const clock = { t: Date.parse('2026-01-01T10:00:00.000Z'), nowIso() { return new Date(this.t).toISOString(); }, nowMs() { return this.t; } };
  const s = createServices({ dataRoot: root, appVersion: '1.0.0-test', logger: silentLogger, clock });
  return { s, root, clock, cleanup: () => { s.closeDb(); rmSync(root, { recursive: true, force: true }); } };
}

/**
 * An environment with a live five-round pack, built through the real services.
 *
 * Production ships with no content at all, so tests build their own: one published song per fixture
 * file (six), with the first five wired into the live pack. The sixth is published but unused, which
 * is what the media-cleanup test needs in order to prove referenced media is never swept.
 */
export async function seededEnv(): Promise<TestEnv> {
  const env = makeEnv();
  await seedTestContent(env.s);
  return env;
}

export async function seedTestContent(s: Services, count = FIXTURE_WAVS.length): Promise<string[]> {
  const versionIds: string[] = [];
  for (let r = 0; r < count; r++) {
    const asset = await s.media.importFile(join(SAMPLE_DIR, FIXTURE_WAVS[r]!), 'audio', 'system');
    const created = s.content.createSong({
      ...EMPTY_DRAFT,
      internalTitle: `Test Song ${r + 1}`, songTitle: `Test Song ${r + 1}`, artist: 'Test Artist', genre: 'Test',
      difficulty: DEFAULT_DIFFICULTY_SEQUENCE[r] ?? 'easy',
      audioAssetId: asset.id, listeningStartMs: 1000, cutMs: 8889, revealEndMs: 12089,
      answers: [`Right ${r + 1}`, `Wrong ${r + 1}a`, `Wrong ${r + 1}b`], correctIndex: 0,
    }, 'system');
    versionIds.push(s.content.publish(created.id, 'system').id);
  }
  const pv = s.content.createPack('Test Pack');
  s.content.savePackDraft(pv.id, pv.rounds.map((round, i) => ({ ...round, questionVersionId: versionIds[i] ?? null })));
  s.content.activatePack(s.content.publishPack(pv.id, 'system').id, 'system');
  return versionIds;
}

/** Plays a whole session with given choices: 'c' correct, 'w' wrong, 't' timeout. */
export function playSession(s: Services, nickname: string, script: string, elapsed = 1000) {
  const plan = s.sessions.create(nickname);
  const results = plan.rounds.map((round, i) => {
    const kind = script[i] ?? 'c';
    const correctId = correctOptionId(s, plan.sessionId, i);
    const wrongId = round.options.find((o) => o.id !== correctId)!.id;
    return s.sessions.submitAnswer({
      sessionId: plan.sessionId, roundIndex: i,
      selectedOptionId: kind === 't' ? null : kind === 'c' ? correctId : wrongId,
      elapsedMs: kind === 't' ? plan.settings.gameplay.answerMs : elapsed,
    });
  });
  const summary = s.sessions.complete(plan.sessionId);
  return { plan, results, summary };
}

export function correctOptionId(s: Services, sessionId: string, roundIndex: number): string {
  const row = s.ctx.db.prepare('SELECT plan_json FROM sessions WHERE id = ?').get(sessionId) as { plan_json: string };
  return (JSON.parse(row.plan_json) as { correctOptionId: string }[])[roundIndex]!.correctOptionId;
}
