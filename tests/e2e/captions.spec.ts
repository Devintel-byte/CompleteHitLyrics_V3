import { expect, test } from '@playwright/test';
import { FAST, cleanup, launch, prepareDataDir } from './fixture';

/**
 * The fixture songs run listening 1000ms -> cut 1800ms -> reveal end 2300ms.
 *
 * So: the first two cues are heard, and the third sits at the cut, which is where the missing lyric
 * lives. The point of these tests is that the third one can never appear during play.
 */
const SPOILER = 'SECRET ANSWER LINE';
const SRT = [
  '1',
  '00:00:01,000 --> 00:00:01,400',
  'first heard line',
  '',
  '2',
  '00:00:01,400 --> 00:00:01,800',
  'second heard line',
  '',
  '3',
  '00:00:01,800 --> 00:00:02,300',
  SPOILER,
  '',
].join('\n');

test.describe('captions', () => {
  let dir: string;
  test.afterEach(() => cleanup(dir));

  test('show during listening, never leak the missing lyric, and appear on the reveal', async () => {
    dir = await prepareDataDir({ captions: (r) => (r === 0 ? SRT : null) });
    const { app, page } = await launch(dir);

    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('Cap');
    await page.getByTestId('start').click();
    await page.getByTestId('go').click();

    // A caption line is on screen while the song plays.
    const listening = page.getByTestId('captions-listening');
    await listening.waitFor({ timeout: 15000 });
    await expect(page.getByTestId('captions-listening-text')).toContainText(/first heard line|second heard line/);

    // The cue at the cut point is not in the page at all, not merely hidden: the main process never
    // sent it to this window.
    await expect(page.locator('body')).not.toContainText(SPOILER);

    await page.getByTestId('screen-answering').waitFor({ timeout: 15000 });
    await expect(page.locator('body')).not.toContainText(SPOILER);
    await page.waitForTimeout(150);
    await page.getByTestId('screen-answering').getByRole('button', { name: 'Right 1', exact: true }).click();

    // Now the answer is public, so the cut-to-reveal caption is allowed.
    await page.getByTestId('screen-reveal').waitFor({ timeout: 10000 });
    await expect(page.getByTestId('captions-reveal')).toContainText(SPOILER);
    await app.close();
  });

  test('a song with no caption file shows no caption bar', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('NoCap');
    await page.getByTestId('start').click();
    await page.getByTestId('go').click();
    await page.getByTestId('screen-listening').waitFor({ timeout: 15000 });
    await expect(page.getByTestId('captions-listening')).toHaveCount(0);
    await app.close();
  });

  test('captions switched off in settings suppress them even where a file exists', async () => {
    dir = await prepareDataDir({
      captions: () => SRT,
      settings: { ...FAST, captions: { ...FAST.captions, enabled: false } },
    });
    const { app, page } = await launch(dir);
    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('Off');
    await page.getByTestId('start').click();
    await page.getByTestId('go').click();
    await page.getByTestId('screen-listening').waitFor({ timeout: 15000 });
    await expect(page.getByTestId('captions-listening')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(SPOILER);
    await app.close();
  });
});
