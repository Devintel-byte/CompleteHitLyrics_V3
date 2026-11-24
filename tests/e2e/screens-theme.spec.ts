import { expect, test, type Page } from '@playwright/test';
import { FAST, cleanup, launch, playSession, prepareDataDir } from './fixture';

const tokenOf = (p: Page, name: string) =>
  p.evaluate((k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim(), name);

async function openAdmin(app: Awaited<ReturnType<typeof launch>>['app'], page: Page): Promise<Page> {
  const next = app.waitForEvent('window');
  await page.keyboard.press('Control+Shift+A');
  const admin = await next;
  await admin.getByTestId('section-overview').waitFor();
  return admin;
}

test.describe('theme', () => {
  let dir: string;
  test.afterEach(() => cleanup(dir));

  test('a preset applies to the booth screen and the dashboard together', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    expect(await tokenOf(page, '--theme-mode')).toBe('dark');

    const admin = await openAdmin(app, page);
    await admin.getByTestId('nav-theme').click();
    await admin.getByTestId('theme-presets').waitFor();

    // Switching preset re-themes the dashboard immediately, before saving.
    await admin.getByTestId('preset-daylight').click();
    await expect.poll(() => tokenOf(admin, '--theme-mode')).toBe('light');

    await admin.getByTestId('save-theme').click();
    await expect(admin.getByTestId('notice-ok').first()).toBeVisible();

    // The booth window follows once the change is saved.
    await expect.poll(() => tokenOf(page, '--theme-mode'), { timeout: 15000 }).toBe('light');
    const ink = await tokenOf(page, '--ink');
    const bg = await tokenOf(page, '--bg');
    // Dark text derived for a light background, and the preset's own page colour.
    expect(ink.toUpperCase()).toBe('#1A1513');
    expect(bg.toUpperCase()).toBe('#F5F1E8');
    await app.close();
  });

  test('text size and corner roundness reach the booth screen', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    const admin = await openAdmin(app, page);
    await admin.getByTestId('nav-theme').click();
    await admin.getByTestId('font-scale').fill('1.3');
    await admin.getByTestId('radius-scale').fill('0');
    await admin.getByTestId('save-theme').click();
    await expect(admin.getByTestId('notice-ok').first()).toBeVisible();
    await expect.poll(() => tokenOf(page, '--font-scale'), { timeout: 15000 }).toBe('1.3');
    expect(await tokenOf(page, '--radius-scale')).toBe('0');
    await app.close();
  });
});

test.describe('leaderboard display', () => {
  let dir: string;
  test.afterEach(() => cleanup(dir));

  test('opens as its own fullscreen window, shows scores and closes again', async () => {
    dir = await prepareDataDir({ settings: FAST });
    const { app, page } = await launch(dir);
    await playSession(page, 'Boardy', 'ccccc');
    await page.getByTestId('next-player').click();

    const admin = await openAdmin(app, page);
    await admin.getByTestId('nav-screens').click();
    await admin.getByTestId('display-list').waitFor();
    // At least the primary display is always reported.
    expect(await admin.getByTestId('display-card').count()).toBeGreaterThanOrEqual(1);

    const appearing = app.waitForEvent('window');
    await admin.getByTestId('board-enabled').click();
    await admin.getByTestId('save-screens').click();
    const board = await appearing;
    await board.getByTestId('board-stage').waitFor({ timeout: 15000 });

    await expect(board.getByTestId('board-entry')).toHaveCount(1);
    await expect(board.getByTestId('board-entry').first()).toContainText('Boardy');

    // It is a display only: no buttons, and it must not be showing the game.
    await expect(board.locator('button')).toHaveCount(0);

    // Turning it off closes the window.
    const closed = board.waitForEvent('close');
    await admin.getByTestId('board-enabled').click();
    await admin.getByTestId('save-screens').click();
    await closed;
    await app.close();
  });

  test('a second score refreshes the board without the operator touching anything', async () => {
    dir = await prepareDataDir({ settings: FAST });
    const { app, page } = await launch(dir);
    const admin = await openAdmin(app, page);
    await admin.getByTestId('nav-screens').click();
    const appearing = app.waitForEvent('window');
    await admin.getByTestId('board-enabled').click();
    await admin.getByTestId('save-screens').click();
    const board = await appearing;
    await board.getByTestId('board-stage').waitFor({ timeout: 15000 });
    await expect(board.getByTestId('board-entry')).toHaveCount(0);

    // Close the dashboard so the booth is usable, then play a round.
    await Promise.all([admin.waitForEvent('close'), admin.getByTestId('nav-launch').click({ noWaitAfter: true }).catch(() => undefined)]);
    await playSession(page, 'Fresh', 'ccccc');

    await expect(board.getByTestId('board-entry')).toHaveCount(1, { timeout: 15000 });
    await expect(board.getByTestId('board-entry').first()).toContainText('Fresh');
    await app.close();
  });
});
