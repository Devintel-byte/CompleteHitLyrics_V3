import { expect, test } from '@playwright/test';
import { cleanup, launch, prepareDataDir } from './fixture';

test('app launches to the attract screen', async () => {
  const dir = await prepareDataDir();
  const { app, page } = await launch(dir);
  try {
    await expect(page.getByTestId('screen-attract')).toBeVisible();
    await expect(page.getByTestId('play')).toHaveText('PLAY');
    await page.screenshot({ path: 'test-results/attract.png' });
  } finally {
    await app.close();
    cleanup(dir);
  }
});
