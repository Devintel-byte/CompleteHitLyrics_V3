import { expect, test, _electron as electron } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, cleanup } from './fixture';

// Runs only when a packaged build exists (npm run package:dir). Verifies the shipped app, not the dev bundle:
// first-run seeding from bundled sample content, native SQLite inside asar, booth fullscreen.
const exe = process.platform === 'win32'
  ? join(ROOT, 'release', '1.0.0', 'win-unpacked', 'Complete the Hit.exe')
  : join(ROOT, 'release', '1.0.0', 'linux-unpacked', 'complete-the-hit');

test.skip(!existsSync(exe), 'no packaged build');

test('packaged app starts offline, seeds sample content and plays audio', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cth-pkg-'));
  const args = process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : [];
  const app = await electron.launch({ executablePath: exe, args, env: { ...process.env, CTH_DATA_DIR: dir } });
  try {
    const page = await app.firstWindow();
    await expect(page.getByTestId('screen-attract')).toBeVisible({ timeout: 20000 });
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(true);
    expect(await app.evaluate(({ app: a }) => a.isPackaged)).toBe(true);
    const log = readFileSync(join(dir, 'logs', 'app.log'), 'utf8');
    expect(log).toContain('seed.sample_content');
    // Audio decodes through the managed media protocol.
    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('Packaged');
    await page.getByTestId('start').click();
    await page.getByTestId('go').click();
    await expect(page.getByTestId('screen-listening')).toBeVisible({ timeout: 20000 });
    await page.screenshot({ path: 'test-results/packaged-listening.png' });
  } finally {
    await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined);
    cleanup(dir);
  }
});
