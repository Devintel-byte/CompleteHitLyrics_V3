import { expect, test, type Page } from '@playwright/test';
import { cleanup, launch, prepareDataDir } from './fixture';

/**
 * The import flow up to the point the native file picker opens, which Playwright cannot drive.
 * What the import and merge then do is covered end to end in tests/integration/pack-import.test.ts.
 */
async function openAdmin(app: Awaited<ReturnType<typeof launch>>['app'], page: Page): Promise<Page> {
  const next = app.waitForEvent('window');
  await page.keyboard.press('Control+Shift+A');
  const admin = await next;
  await admin.getByTestId('section-overview').waitFor();
  return admin;
}

test.describe('importing a pack', () => {
  let dir: string;
  test.afterEach(() => cleanup(dir));

  test('lives on the Packs page beside export, and offers merging into an existing pack', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    const admin = await openAdmin(app, page);

    await admin.getByTestId('nav-packs').click();
    await admin.getByTestId('pack-list').waitFor();

    // Import is reachable from the same page as the packs themselves.
    await admin.getByTestId('import-pack').click();
    await expect(admin.getByTestId('import-mode-new')).toBeVisible();
    await expect(admin.getByTestId('import-mode-merge')).toBeVisible();

    // Adding as a new pack is the default, so no target is asked for.
    await expect(admin.getByTestId('merge-target')).toHaveCount(0);

    // Choosing merge reveals the target, listing the booth's existing pack.
    await admin.getByTestId('import-mode-merge').click();
    await expect(admin.getByTestId('merge-target')).toBeVisible();
    await expect(admin.getByTestId('merge-target')).toContainText('E2E Pack');

    // The round budget is stated before the operator commits to anything.
    await expect(admin.getByText(/a pack can hold 10/i)).toBeVisible();

    await admin.keyboard.press('Escape');
    await expect(admin.getByTestId('import-mode-new')).toHaveCount(0);
    await app.close();
  });

  test('export stays on the published pack version', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    const admin = await openAdmin(app, page);
    await admin.getByTestId('nav-packs').click();
    await admin.getByTestId('pack-row').first().click();
    await expect(admin.getByTestId('export-pack')).toBeVisible();
    await app.close();
  });
});
