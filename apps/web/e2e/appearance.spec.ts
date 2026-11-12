import { expect, test } from '@playwright/test';
import { expectAccessible, signUpAndLogIn } from './helpers';

test('the dark theme can be chosen, is remembered, passes the accessibility scan, and printing drops the menu', async ({
  page,
}) => {
  await signUpAndLogIn(page, { business: 'Night Shift Co', owner: 'Nuru Night' });
  const html = page.locator('html');
  await expect(html).not.toHaveAttribute('data-theme', 'dark');

  await page.getByRole('button', { name: /Account menu/ }).click();
  await page
    .getByRole('group', { name: 'Appearance' })
    .getByRole('button', { name: 'Dark' })
    .click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.keyboard.press('Escape');

  // remembered across a reload, with no flash back to light
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  for (const path of [
    '/dashboard',
    '/accounting/invoices',
    '/settings/users',
    '/accounting/reports',
  ]) {
    await page.goto(path);
    // wait until the app has really signed in: moving on earlier would cancel the session renewal half way
    await expect(page.getByRole('button', { name: /Account menu/ })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectAccessible(page);
  }

  // on paper: light, and no menu or top bar
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(page.locator('.topbar')).toBeHidden();
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe('rgb(255, 255, 255)');
  await page.emulateMedia({ media: 'screen' });

  // and back to following the device
  await page.getByRole('button', { name: /Account menu/ }).click();
  await page
    .getByRole('group', { name: 'Appearance' })
    .getByRole('button', { name: 'Device' })
    .click();
  await expect(html).not.toHaveAttribute('data-theme', 'dark');
});
