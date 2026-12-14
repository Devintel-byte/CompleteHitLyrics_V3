import { expect, test } from '@playwright/test';
import { FAST, cleanup, db, hardKill, launch, playSession, prepareDataDir } from './fixture';

const rounds = (dir: string, nickname: string) => {
  const d = db(dir);
  try {
    const s = d.prepare('SELECT id, status, final_score, correct_count FROM sessions WHERE nickname = ? ORDER BY started_at DESC LIMIT 1').get(nickname) as { id: string; status: string; final_score: number; correct_count: number };
    const r = d.prepare('SELECT round_index, outcome, round_score, response_ms FROM session_rounds WHERE session_id = ? ORDER BY round_index').all(s.id) as { round_index: number; outcome: string; round_score: number; response_ms: number }[];
    return { s, r };
  } finally { d.close(); }
};

test.describe('player sessions', () => {
  let dir: string;
  test.afterEach(() => cleanup(dir));

  test('full five-song session, all correct (touch), every phase shown, persists after restart', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    const seen = new Set<string>();
    const observer = setInterval(async () => { try { seen.add((await page.locator('.stage').getAttribute('data-state')) ?? ''); } catch { /* closing */ } }, 40);
    await expect(page.getByTestId('play')).toBeVisible();
    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('Ada');
    await page.getByTestId('start').click();
    await expect(page.getByTestId('instructions-numbers')).toHaveText('5 songs. 3 seconds each.');
    await page.getByTestId('go').click();
    await expect(page.getByTestId('screen-warmup')).toContainText('ROUND 1 OF 5');
    await expect(page.getByTestId('screen-listening')).toBeVisible();
    // No answer interface while listening.
    await expect(page.getByTestId('answer-1')).toHaveCount(0);
    await expect(page.getByTestId('screen-answering')).toBeVisible();
    await expect(page.getByTestId('answer-1')).toBeVisible();
    await expect(page.getByTestId('answer-3')).toBeVisible();
    await page.getByTestId('answer-1').click();
    await expect(page.getByTestId('feedback')).toContainText('CORRECT!');
    await expect(page.getByTestId('points')).toContainText('+1000');
    await expect(page.getByTestId('confetti')).toHaveAttribute('data-mode', 'full');
    await expect(page.getByTestId('confetti')).toHaveAttribute('data-trigger', '1');
    for (let r = 1; r < 5; r++) {
      await expect(page.getByTestId('screen-answering')).toBeVisible({ timeout: 15000 });
      await page.waitForTimeout(100);
      await page.getByTestId('answer-1').click();
      await expect(page.getByTestId('screen-reveal')).toBeVisible();
    }
    await expect(page.getByTestId('screen-results')).toBeVisible({ timeout: 15000 });
    clearInterval(observer);
    for (const s of ['ROUND_WARMUP', 'LISTENING', 'ANSWERING', 'REVEAL', 'RESULTS']) expect(seen, s).toContain(s);
    await expect(page.getByTestId('correct-count')).toHaveText('5/5');
    const { s, r } = rounds(dir, 'Ada');
    expect(s.status).toBe('completed');
    expect(r.map((x) => x.outcome)).toEqual(['correct', 'correct', 'correct', 'correct', 'correct']);
    expect(Number((await page.getByTestId('final-score').textContent())!.replace(/,/g, ''))).toBe(s.final_score);
    expect(s.final_score).toBeGreaterThan(5000);
    await page.screenshot({ path: 'test-results/results.png' });

    // There is no leaderboard anywhere: no button on results or attract, and no second window.
    await expect(page.getByTestId('results-leaderboard')).toHaveCount(0);
    await expect(page.getByTestId('rank')).toHaveCount(0);
    await page.getByTestId('next-player').click();
    await expect(page.getByTestId('screen-attract')).toBeVisible();
    await expect(page.getByTestId('attract-leaderboard')).toHaveCount(0);
    expect(app.windows()).toHaveLength(1);
    await app.close();
  });

  test('all incorrect, all timeouts and mixed sessions all advance and score correctly; duplicate nicknames allowed', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    await playSession(page, 'Sam', 'wwwww');
    await expect(page.getByTestId('final-score')).toHaveText('0');
    await page.getByTestId('next-player').click();
    await playSession(page, 'Sam', 'ttttt');
    await expect(page.getByTestId('final-score')).toHaveText('0');
    await page.getByTestId('next-player').click();
    await playSession(page, 'Sam', 'cwtcw');
    await expect(page.getByTestId('correct-count')).toHaveText('2/5');
    await app.close();
    const d = db(dir);
    const sessions = d.prepare("SELECT id, final_score FROM sessions WHERE nickname = 'Sam' ORDER BY started_at").all() as { id: string; final_score: number }[];
    const outcomes = sessions.map((s) => (d.prepare('SELECT outcome FROM session_rounds WHERE session_id = ? ORDER BY round_index').all(s.id) as { outcome: string }[]).map((x) => x.outcome).join(','));
    d.close();
    expect(new Set(sessions.map((s) => s.id)).size).toBe(3);
    expect(outcomes).toEqual(['incorrect,incorrect,incorrect,incorrect,incorrect', 'timeout,timeout,timeout,timeout,timeout', 'correct,incorrect,timeout,correct,incorrect']);
    expect(sessions[2]!.final_score).toBeGreaterThan(2000);
  });

  test('keyboard answers (1/2/3) and rapid repeated taps record exactly one answer per round', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    await playSession(page, 'Keys', 'ccccc', 'key');
    await expect(page.getByTestId('correct-count')).toHaveText('5/5');
    await page.getByTestId('next-player').click();

    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('Tapper');
    await page.getByTestId('start').click();
    await page.getByTestId('go').click();
    await expect(page.getByTestId('screen-answering')).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(150);
    // Raw burst: several physical taps on different answers within ~50ms, plus key presses.
    const boxes = await Promise.all([1, 2, 3].map((n) => page.getByTestId(`answer-${n}`).boundingBox()));
    for (const b of [boxes[1], boxes[0], boxes[2], boxes[1]]) await page.mouse.click(b!.x + b!.width / 2, b!.y + b!.height / 2);
    await page.keyboard.press('3');
    await page.keyboard.press('1');
    await expect(page.getByTestId('screen-reveal')).toBeVisible();
    await expect(page.getByTestId('feedback')).toContainText('NOT QUITE'); // first tap (answer 2) won
    await page.waitForTimeout(300);
    const { r } = rounds(dir, 'Tapper');
    await app.close();
    expect(r).toHaveLength(1);
    expect(r[0]!.outcome).toBe('incorrect');
  });

  test('results reset to attract after the idle duration', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    await playSession(page, 'Idle', 'ccccc');
    await expect(page.getByTestId('screen-results')).toBeVisible();
    await expect(page.getByTestId('screen-attract')).toBeVisible({ timeout: FAST.gameplay.resultsResetMs + 4000 });
    await page.getByTestId('play').click();
    await expect(page.getByTestId('nickname')).toHaveValue('');
    await app.close();
  });

  test('confetti disabled in settings does not draw', async () => {
    dir = await prepareDataDir({ settings: { ...FAST, confetti: { ...FAST.confetti, enabled: false } } });
    const { app, page } = await launch(dir);
    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('NoParty');
    await page.getByTestId('start').click();
    await page.getByTestId('go').click();
    await expect(page.getByTestId('screen-answering')).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(100);
    await page.getByTestId('answer-1').click();
    await expect(page.getByTestId('feedback')).toContainText('CORRECT!');
    await expect(page.getByTestId('confetti')).toHaveAttribute('data-mode', 'off');
    await app.close();
  });
});

test.describe('failure handling', () => {
  let dir: string;
  test.afterEach(() => cleanup(dir));

  test('missing audio blocks play and asks for an operator', async () => {
    dir = await prepareDataDir();
    const { rmSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const audioDir = join(dir, 'media', 'audio');
    rmSync(join(audioDir, readdirSync(audioDir)[0]!));
    const { app, page } = await launch(dir);
    await expect(page.getByTestId('screen-operator')).toBeVisible();
    await expect(page.getByTestId('operator-body')).toContainText('not ready');
    await app.close();
  });

  test('a killed app leaves a recoverable session that needs an operator decision', async () => {
    dir = await prepareDataDir();
    let { app, page } = await launch(dir);
    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('Crash');
    await page.getByTestId('start').click();
    await page.getByTestId('go').click();
    await expect(page.getByTestId('screen-answering')).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(100);
    await page.getByTestId('answer-1').click();
    await expect(page.getByTestId('screen-reveal')).toBeVisible();
    // Hard kill (no graceful shutdown): the whole process tree, so no instance keeps the lock.
    await hardKill(app);
    ({ app, page } = await launch(dir));
    await expect(page.getByTestId('screen-operator')).toBeVisible();
    await expect(page.getByTestId('operator-body')).toContainText('1 of 5 rounds were saved');
    // The recovery choices are offered directly; no PIN gate stands in front of them.
    await expect(page.locator('.pinpad')).toHaveCount(0);
    await page.getByTestId('op-keep').click();
    await expect(page.getByTestId('screen-attract')).toBeVisible();
    await app.close();
    const { s, r } = rounds(dir, 'Crash');
    expect(s.status).toBe('interrupted');
    expect(r.map((x) => x.outcome)).toEqual(['correct']);
  });
});
