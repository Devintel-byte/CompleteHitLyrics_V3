import { expect, test, type Page } from '@playwright/test';
import { cleanup, launch, prepareDataDir } from './fixture';

const LONG = (r: number): [string, string, string] => [
  `Right ${r + 1} — dance until the morning sun comes up`.padEnd(60, '!').slice(0, 60),
  `Wrong ${r + 1}a — sing until the evening rain falls slow`.slice(0, 60),
  `Wrong ${r + 1}b — WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW`.slice(0, 60),
];

async function assertFits(page: Page, label: string) {
  const m = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
    sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight,
    outside: [...document.querySelectorAll('button, h1, .answer, .timer, .chip, .reveal-meta, .sponsor')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1 || r.left < -1);
    }).map((el) => el.textContent?.slice(0, 40)),
  }));
  expect(m.sw, `${label}: horizontal overflow`).toBeLessThanOrEqual(m.cw);
  expect(m.outside, `${label}: elements outside viewport`).toEqual([]);
}

for (const size of [{ w: 1024, h: 600 }, { w: 1280, h: 720 }, { w: 1280, h: 800 }, { w: 1366, h: 768 }, { w: 1920, h: 1080 }]) {
  test(`layout fits at ${size.w}x${size.h} with long answers and nickname`, async () => {
    // The song title under the answers on the reveal is the line most likely to fall off the bottom.
    const dir = await prepareDataDir({ answers: LONG, reveal: (r) => ({ songTitle: `The Longest Song Title In The Whole Festival Pack ${r + 1}`, artist: 'An Artist With A Long Stage Name' }) });
    const { app, page } = await launch(dir);
    try {
      await app.evaluate(({ BrowserWindow }, s) => { const w = BrowserWindow.getAllWindows()[0]!; w.setMinimumSize(800, 500); w.setContentSize(s.w, s.h); }, size);
      await page.waitForTimeout(300);
      const tag = `${size.w}x${size.h}`;
      await assertFits(page, 'attract');
      await page.getByTestId('play').click();
      await page.getByTestId('nickname').fill('WWWWWWWWWWWWWWWWWWWW'); // truncated to 16 displayed characters
      await expect(page.getByTestId('nickname')).toHaveValue('W'.repeat(16));
      await assertFits(page, 'name');
      await page.screenshot({ path: `test-results/layout-${tag}-name.png` });
      await page.getByTestId('start').click();
      await assertFits(page, 'instructions');
      await page.getByTestId('go').click();
      await expect(page.getByTestId('screen-listening')).toBeVisible({ timeout: 15000 });
      await page.screenshot({ path: `test-results/layout-${tag}-listening.png` });
      await expect(page.getByTestId('screen-answering')).toBeVisible({ timeout: 15000 });
      await page.waitForTimeout(400);
      await assertFits(page, 'answering');
      await page.screenshot({ path: `test-results/layout-${tag}-answering.png` });
      await page.getByTestId('answer-2').click();
      await expect(page.getByTestId('screen-reveal')).toBeVisible();
      await assertFits(page, 'reveal');
      await page.screenshot({ path: `test-results/layout-${tag}-reveal-wrong.png` });
      for (let r = 1; r < 5; r++) {
        await expect(page.getByTestId('screen-answering')).toBeVisible({ timeout: 15000 });
        await page.waitForTimeout(120);
        await page.getByTestId('answer-1').click();
        await expect(page.getByTestId('screen-reveal')).toBeVisible();
        if (r === 1) await page.screenshot({ path: `test-results/layout-${tag}-reveal-correct.png` });
      }
      await expect(page.getByTestId('screen-results')).toBeVisible({ timeout: 15000 });
      await assertFits(page, 'results');
      await page.screenshot({ path: `test-results/layout-${tag}-results.png` });
    } finally {
      await app.close();
      cleanup(dir);
    }
  });
}
