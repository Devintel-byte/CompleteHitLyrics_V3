import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { _electron as electron } from '@playwright/test';
import { ROOT, cleanup, prepareDataDir } from './fixture';

/**
 * Kiosk and fullscreen genuinely take over the screen, so these tests deliberately launch WITHOUT
 * `CTH_WINDOWED`. Everything still runs against a temporary data folder, so the machine's real booth
 * settings are never touched.
 */
async function launchTakeover(dataDir: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [ROOT],
    env: { ...process.env, CTH_DATA_DIR: dataDir, NODE_ENV: 'production', CTH_OPEN_ADMIN: '0' },
  });
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid^="screen-"]');
  return { app, page };
}

const gameState = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Complete the Hit');
    return w ? { kiosk: w.isKiosk(), fullscreen: w.isFullScreen() } : null;
  });

async function openAdmin(app: ElectronApplication, page: Page): Promise<Page> {
  const next = app.waitForEvent('window');
  await page.keyboard.press('Control+Shift+A');
  const admin = await next;
  await admin.getByTestId('section-overview').waitFor();
  return admin;
}

test.describe('kiosk mode', () => {
  let dir: string;
  test.afterEach(() => cleanup(dir));

  test('takes over the screen, still lets the dashboard through, and releases it again', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launchTakeover(dir);
    let admin = await openAdmin(app, page);

    await admin.getByTestId('nav-screens').click();
    await admin.getByTestId('display-list').waitFor();
    await admin.getByTestId('game-kiosk').click();
    await admin.getByTestId('save-screens').click();
    await expect.poll(() => gameState(app).then((s) => s?.kiosk), { timeout: 15000 }).toBe(true);

    // The dashboard was already open when kiosk came on: it must not be stranded behind the game.
    await expect(admin.getByTestId('section-screens')).toBeVisible();
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getTitle().includes('Operator'));
      return w?.isAlwaysOnTop() ?? null;
    }), { timeout: 10000 }).toBe(true);

    // Hide it the way Launch game does, then prove the shortcut brings it back over the kiosk window.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.getTitle().includes('Operator'))?.hide());
    await page.keyboard.press('Control+Shift+A');
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.getTitle().includes('Operator'));
      return !!w?.isVisible();
    }), { timeout: 15000 }).toBe(true);

    admin = app.windows().find((w) => w.url().includes('admin'))!;
    await admin.getByTestId('nav-screens').click();
    await admin.getByTestId('display-list').waitFor();
    await admin.getByTestId('game-kiosk').click();
    await admin.getByTestId('save-screens').click();
    // Confirm the save really happened before judging the window state.
    await expect(admin.getByTestId('notice-ok').last()).toBeVisible({ timeout: 10000 });
    await expect.poll(() => gameState(app).then((x) => x?.kiosk), { timeout: 15000 }).toBe(false);
    await app.close();
  });

  test('saving an unrelated setting never takes over the screen', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launchTakeover(dir);
    const admin = await openAdmin(app, page);
    const before = await gameState(app);

    // Changing the theme touches no screen setting, so the game window must not move or resize.
    await admin.getByTestId('nav-theme').click();
    await admin.getByTestId('theme-presets').waitFor();
    await admin.getByTestId('preset-daylight').click();
    await admin.getByTestId('save-theme').click();
    await expect(admin.getByTestId('notice-ok').first()).toBeVisible();

    expect(await gameState(app)).toEqual(before);
    await expect(admin.getByTestId('section-theme')).toBeVisible();
    await app.close();
  });
});
