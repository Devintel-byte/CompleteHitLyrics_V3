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

test.describe('displays', () => {
  let dir: string;
  test.afterEach(() => cleanup(dir));

  test('only the game window is managed: no leaderboard screen, page or window', async () => {
    dir = await prepareDataDir({ settings: FAST });
    const { app, page } = await launch(dir);
    await playSession(page, 'Solo', 'ccccc');
    await page.getByTestId('next-player').click();

    const admin = await openAdmin(app, page);
    await expect(admin.getByTestId('nav-competitions')).toHaveCount(0);
    await admin.getByTestId('nav-screens').click();
    await admin.getByTestId('display-list').waitFor();
    expect(await admin.getByTestId('display-card').count()).toBeGreaterThanOrEqual(1);
    await expect(admin.getByTestId('board-enabled')).toHaveCount(0);

    // Re-applying the layout places the game and opens nothing else.
    await admin.getByTestId('apply-screens').click();
    await expect(admin.getByTestId('notice-ok')).toContainText('Game on');
    expect(app.windows()).toHaveLength(2); // the game and this dashboard
    await app.close();
  });
});
