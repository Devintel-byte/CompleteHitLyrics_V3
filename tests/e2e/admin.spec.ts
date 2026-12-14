import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { cleanup, db, launch, playSession, prepareDataDir } from './fixture';

/** The dashboard is not password protected: the shortcut opens it straight onto Overview. */
async function openAdmin(app: ElectronApplication, page: Page): Promise<Page> {
  const next = app.waitForEvent('window');
  await page.keyboard.press('Control+Shift+A');
  const admin = await next;
  await admin.getByTestId('section-overview').waitFor();
  return admin;
}

test.describe('operator dashboard', () => {
  let dir: string;
  test.afterEach(() => cleanup(dir));

  test('the shortcut opens the dashboard directly, with no PIN prompt', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    let admin = await openAdmin(app, page);
    await expect(admin.getByTestId('section-overview')).toBeVisible();
    await expect(admin.getByTestId('readiness')).toContainText(/ready/i); // shown uppercase by the display face
    // No PIN pad and no lock control exist anywhere in the dashboard.
    await expect(admin.locator('.pinpad')).toHaveCount(0);
    await expect(admin.getByRole('button', { name: /lock/i })).toHaveCount(0);
    await admin.screenshot({ path: 'test-results/admin-overview.png' });
    await Promise.all([admin.waitForEvent('close'), admin.getByTestId('nav-launch').click({ noWaitAfter: true }).catch(() => undefined)]);
    // Re-opening also goes straight in.
    admin = await openAdmin(app, page);
    await expect(admin.getByTestId('section-overview')).toBeVisible();
    await app.close();
    const d = db(dir);
    const tables = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('admin_credentials', 'auth_throttle')").all();
    d.close();
    expect(tables).toEqual([]);
  });

  test('admin cannot open over an active session; opening it ends the session', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('Busy');
    await page.getByTestId('start').click();
    await page.getByTestId('go').click();
    await expect(page.getByTestId('screen-listening')).toBeVisible({ timeout: 15000 });
    await page.keyboard.press('Control+Shift+A');
    await expect(page.getByTestId('screen-operator')).toBeVisible();
    expect(app.windows()).toHaveLength(1);
    await expect(page.locator('.pinpad')).toHaveCount(0);
    const next = app.waitForEvent('window');
    await page.getByTestId('op-open-admin').click();
    const admin = await next;
    await expect(admin.getByTestId('section-overview')).toBeVisible();
    await app.close();
    const d = db(dir);
    const s = d.prepare("SELECT status, finished_at FROM sessions WHERE nickname = 'Busy'").get() as { status: string; finished_at: string };
    const r = d.prepare("SELECT outcome FROM session_rounds sr JOIN sessions s ON s.id = sr.session_id WHERE s.nickname = 'Busy'").all() as { outcome: string }[];
    d.close();
    expect(s.status).toBe('interrupted');
    expect(s.finished_at).toBeTruthy();
    expect(r.map((x) => x.outcome)).toEqual(['interrupted']);
  });

  test('invalid content cannot be published; a valid edit publishes as a new version', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    const admin = await openAdmin(app, page);
    await admin.getByTestId('nav-songs').click();
    await admin.getByTestId('new-song').click();
    await admin.getByTestId('internal-title').fill('Incomplete song');
    await admin.getByTestId('save-draft').click();
    await expect(admin.getByTestId('notice-ok')).toContainText('Draft created');
    await expect(admin.getByTestId('publish-song')).toBeDisabled();
    await expect(admin.getByTestId('song-issues')).toContainText('Audio is missing');
    await expect(admin.getByTestId('song-issues')).toContainText('Choose the correct answer');

    // Edit a published song: creates a draft version, publishing keeps v1 for history.
    await admin.getByRole('button', { name: 'Library' }).click();
    await admin.getByRole('button', { name: 'E2E Song 1' }).click();
    await admin.getByTestId('edit-as-draft').click();
    await expect(admin.getByText('v2', { exact: true })).toBeVisible();
    await admin.getByTestId('answer-input-1').fill('Right 1'); // duplicate of the correct answer
    await expect(admin.getByTestId('song-issues')).toContainText('Duplicates answer A');
    await admin.getByTestId('answer-input-1').fill('Brand new wrong answer');
    await admin.getByTestId('correct-1').check();
    await expect(admin.getByTestId('correct-tag')).toHaveCount(1);
    await admin.getByTestId('save-draft').click();
    await expect(admin.getByTestId('notice-ok').last()).toContainText('Draft saved');
    await admin.getByTestId('publish-song').click();
    await expect(admin.getByTestId('notice-ok').last()).toContainText('Published');
    await app.close();
    const d = db(dir);
    const versions = d.prepare("SELECT version, status FROM question_versions WHERE internal_title = 'E2E Song 1' ORDER BY version").all();
    d.close();
    expect(versions).toEqual([{ version: 1, status: 'archived' }, { version: 2, status: 'published' }]);
  });

  test('settings changes apply to new sessions only', async () => {
    dir = await prepareDataDir();
    const { app, page } = await launch(dir);
    await playSession(page, 'Before', 'ccccc');
    await page.getByTestId('next-player').click();
    const admin = await openAdmin(app, page);
    await admin.getByTestId('nav-settings').click();
    await admin.getByTestId('answer-seconds').fill('4');
    await admin.getByTestId('save-settings').click();
    await expect(admin.getByTestId('notice-ok')).toContainText('new sessions only');
    await Promise.all([admin.waitForEvent('close'), admin.getByTestId('nav-launch').click({ noWaitAfter: true }).catch(() => undefined)]);
    await page.getByTestId('play').click();
    await page.getByTestId('nickname').fill('After');
    await page.getByTestId('start').click();
    await expect(page.getByTestId('instructions-numbers')).toHaveText('5 songs. 4 seconds each.');
    await app.close();
    const d = db(dir);
    const rows = d.prepare('SELECT nickname, settings_json, competition_id FROM sessions ORDER BY started_at').all() as { nickname: string; settings_json: string; competition_id: string | null }[];
    d.close();
    expect(JSON.parse(rows[0]!.settings_json).gameplay.answerMs).toBe(3000);
    expect(JSON.parse(rows[1]!.settings_json).gameplay.answerMs).toBe(4000);
    // No leaderboard: sessions are never grouped into competitions any more.
    expect(rows.map((r) => r.competition_id)).toEqual([null, null]);
  });
});
