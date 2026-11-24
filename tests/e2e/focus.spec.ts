import { expect, test } from '@playwright/test';
import { cleanup, db, launch, prepareDataDir } from './fixture';

/**
 * Losing focus must not disturb a game.
 *
 * The booth used to treat every blur, minimise and visibility change as an interruption: the round
 * jumped to the operator screen, and a session sitting on the instructions could be abandoned by
 * the idle timer while the window was hidden. Both are covered here.
 */
test.describe('focus and minimising', () => {
  let dir: string;
  test.afterEach(() => cleanup(dir));

  test('minimising mid-round does not interrupt the game or unrank the session', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);

    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('Minimised');
    await page.getByTestId('start').click();
    await page.getByTestId('go').click();
    await page.getByTestId('screen-answering').waitFor({ timeout: 15000 });

    // Hide and restore the window in the middle of the answer window.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.minimize());
    await page.waitForTimeout(400);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.restore());

    // No operator screen, and the round is still the player's to answer or time out.
    await expect(page.getByTestId('screen-operator')).toHaveCount(0);

    // Play the rest of the session out normally.
    for (let r = 0; r < 5; r++) {
      await page.getByTestId('screen-answering').waitFor({ timeout: 15000 });
      await page.waitForTimeout(150);
      await page.getByTestId('screen-answering').getByRole('button', { name: `Right ${r + 1}`, exact: true }).click();
      await page.getByTestId('screen-reveal').waitFor({ timeout: 10000 });
    }
    await page.getByTestId('screen-results').waitFor({ timeout: 15000 });
    await expect(page.getByTestId('correct-count')).toHaveText('5/5');
    await app.close();

    const d = db(dir);
    const s = d.prepare("SELECT status FROM sessions WHERE nickname = 'Minimised'").get() as { status: string };
    const outcomes = (d.prepare("SELECT outcome FROM session_rounds sr JOIN sessions s ON s.id = sr.session_id WHERE s.nickname = 'Minimised' ORDER BY round_index").all() as { outcome: string }[]).map((x) => x.outcome);
    d.close();
    expect(s.status).toBe('completed');
    expect(outcomes).toEqual(['correct', 'correct', 'correct', 'correct', 'correct']);
  });

  test('a session waiting on the instructions is not abandoned while the window is hidden', async () => {
    // A short idle timeout, so the test does not have to wait a minute for it to elapse.
    const { FAST } = await import('./fixture');
    dir = await prepareDataDir({ settings: { ...FAST, gameplay: { ...FAST.gameplay, idleTimeoutMs: 10000 } } });
    const { app, page } = await launch(dir);

    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('Waiting');
    await page.getByTestId('start').click();
    await page.getByTestId('instructions-numbers').waitFor();

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.minimize());
    await page.waitForTimeout(13000); // longer than the idle timeout
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.restore());

    // Still on the instructions, with the session intact.
    await expect(page.getByTestId('instructions-numbers')).toBeVisible();
    await page.getByTestId('go').click();
    await page.getByTestId('screen-answering').waitFor({ timeout: 15000 });
    await app.close();

    const d = db(dir);
    const s = d.prepare("SELECT status FROM sessions WHERE nickname = 'Waiting'").get() as { status: string };
    d.close();
    expect(s.status).not.toBe('abandoned');
  });

  test('the idle timeout still works when the booth is on screen', async () => {
    const { FAST } = await import('./fixture');
    dir = await prepareDataDir({ settings: { ...FAST, gameplay: { ...FAST.gameplay, idleTimeoutMs: 10000 } } });
    const { app, page } = await launch(dir);

    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('Walkaway');
    await page.getByTestId('start').click();
    await page.getByTestId('instructions-numbers').waitFor();

    // Nobody touches anything, and the booth resets itself for the next person.
    await expect(page.getByTestId('screen-attract')).toBeVisible({ timeout: 25000 });
    await app.close();

    const d = db(dir);
    const s = d.prepare("SELECT status FROM sessions WHERE nickname = 'Walkaway'").get() as { status: string };
    d.close();
    expect(s.status).toBe('abandoned');
  });
});
