import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { createServices } from '../../src/main/services';
import { silentLogger } from '../../src/main/services/logger';
import { DEFAULT_SETTINGS, type Settings } from '../../src/shared/settings';
import { EMPTY_DRAFT } from '../../src/shared/content';
import { FIXTURE_WAVS, fixtureAudioDir } from '../helpers/fixture-audio';

export const ROOT = resolve(__dirname, '../..');
/** Synthesised at run time: the app ships no bundled content. */
const SAMPLE = fixtureAudioDir();

/** Fast timings for automated runs; real-time verification on hardware uses defaults (see docs/TESTING.md). */
export const FAST: Settings = {
  ...DEFAULT_SETTINGS,
  gameplay: { ...DEFAULT_SETTINGS.gameplay, warmupMs: 500, answerMs: 3000, feedbackMs: 500, resultsResetMs: 5000, shuffleOptions: false },
  audio: { ...DEFAULT_SETTINGS.audio, musicVolume: 0, uiVolume: 0 },
};

/** Builds a data folder through the real services: 5 short published songs and a live pack. */
export async function prepareDataDir(opts: {
  settings?: Settings;
  answers?: (r: number) => [string, string, string];
  /** SubRip text per round, for the caption tests. */
  captions?: (r: number) => string | null;
  /** Song title and artist per round, for layout checks with long text. */
  reveal?: (r: number) => { songTitle: string; artist: string };
} = {}): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'cth-e2e-'));
  const s = createServices({ dataRoot: dir, appVersion: 'e2e', logger: silentLogger });
  const files = FIXTURE_WAVS;
  const ids: string[] = [];
  for (let r = 0; r < 5; r++) {
    const asset = await s.media.importFile(join(SAMPLE, files[r]!), 'audio');
    const v = s.content.createSong({
      ...EMPTY_DRAFT, internalTitle: `E2E Song ${r + 1}`, songTitle: opts.reveal?.(r).songTitle ?? `E2E Song ${r + 1}`, artist: opts.reveal?.(r).artist ?? 'Test Artist', difficulty: (['easy', 'easy', 'medium', 'hard', 'hardest'] as const)[r]!,
      audioAssetId: asset.id, listeningStartMs: 1000, cutMs: 1800, revealEndMs: 2300,
      answers: opts.answers?.(r) ?? [`Right ${r + 1}`, `Wrong ${r + 1}a`, `Wrong ${r + 1}b`], correctIndex: 0,
      captionsSrt: opts.captions?.(r) ?? null,
      captionsName: opts.captions?.(r) ? `round-${r + 1}.srt` : null,
    });
    ids.push(s.content.publish(v.id).id);
  }
  const pv = s.content.createPack('E2E Pack');
  s.content.savePackDraft(pv.id, pv.rounds.map((x, i) => ({ ...x, questionVersionId: ids[i]! })));
  s.content.activatePack(s.content.publishPack(pv.id).id);
  s.settings.save(opts.settings ?? FAST);
  s.closeDb();
  return dir;
}

// CTH_OPEN_ADMIN=0: the dev convenience of opening the dashboard at start-up would add a second
// window before the test asks for one, so these tests start with the game window alone.
export async function launch(dataDir: string): Promise<{ app: ElectronApplication; page: Page }> {
  const args = [ROOT, '--windowed'];
  if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox');
  const app = await electron.launch({ args, env: { ...process.env, CTH_DATA_DIR: dataDir, CTH_WINDOWED: '1', NODE_ENV: 'production', CTH_OPEN_ADMIN: '0' } });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid^="screen-"]');
  return { app, page };
}

export function db(dataDir: string): Database.Database {
  return new Database(join(dataDir, 'data', 'complete-the-hit.sqlite'), { readonly: true });
}

/**
 * Simulates a hard crash by killing the whole Electron process tree.
 *
 * `kill('SIGKILL')` is enough on Linux, but on Windows it maps to TerminateProcess on the direct
 * child only: Electron's GPU, renderer and utility processes survive, the original instance keeps the
 * single-instance lock, and the next launch quits immediately. taskkill /T takes the tree with it.
 */
export async function hardKill(app: ElectronApplication): Promise<void> {
  const pid = app.process().pid;
  if (process.platform === 'win32' && pid) {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      app.process().kill('SIGKILL'); // already gone, or taskkill unavailable
    }
  } else {
    app.process().kill('SIGKILL');
  }
  // Give the OS time to reap the tree before the next instance asks for the lock.
  await new Promise((r) => setTimeout(r, 1500));
}

export function cleanup(dir: string) {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* temp folder; the OS cleans it up */ }
}

/** Plays a whole session. choice per round: 'c' correct, 'w' wrong, 't' timeout. via: 'tap' | 'key'. */
export async function playSession(page: Page, nickname: string, script: string, via: 'tap' | 'key' = 'tap') {
  await page.getByTestId('play').click();
  await page.getByTestId('nickname').fill(nickname);
  await page.getByTestId('start').click();
  await page.getByTestId('go').click();
  for (let r = 0; r < 5; r++) {
    await page.getByTestId('screen-answering').waitFor({ timeout: 15000 });
    const kind = script[r] ?? 'c';
    if (kind !== 't') {
      const target = kind === 'c' ? `Right ${r + 1}` : `Wrong ${r + 1}a`;
      const button = page.getByTestId('screen-answering').getByRole('button', { name: target, exact: true });
      await button.waitFor();
      await page.waitForTimeout(150); // let the options become interactive (timer starts on render)
      if (via === 'key') {
        const idx = await page.getByTestId('screen-answering').getByRole('button').evaluateAll((els, t) => els.findIndex((e) => e.textContent?.includes(t as string)), target);
        await page.keyboard.press(String(idx + 1));
      } else await button.click();
    }
    await page.getByTestId('screen-reveal').waitFor({ timeout: 10000 });
  }
  await page.getByTestId('screen-results').waitFor({ timeout: 15000 });
}
