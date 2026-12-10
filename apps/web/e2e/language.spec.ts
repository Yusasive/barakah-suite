import { expect, test } from '@playwright/test';
import { expectAccessible, logIn, signUpAndLogIn, uniqueEmail } from './helpers';

test('the dashboard and everything around it switch to Hausa, and the choice follows the account to a new device', async ({
  page,
  browser,
}) => {
  const email = uniqueEmail('hausa');
  await signUpAndLogIn(page, { business: 'Gidan Kasuwa', owner: 'Amina Bello', email });
  const html = page.locator('html');
  await expect(html).toHaveAttribute('lang', 'en-NG');

  await page.getByRole('button', { name: /Account menu/ }).click();
  await page
    .getByRole('group', { name: 'Language' })
    .getByRole('button', { name: 'Hausa' })
    .click();
  await expect(html).toHaveAttribute('lang', 'ha-NG');
  await page.keyboard.press('Escape');

  // the page itself, the menu and the top bar
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Barka da zuwa, Amina');
  await expect(page.getByRole('link', { name: 'Allon bayani' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Je zuwa shafi ko aiki/ })).toBeVisible();
  await expect(page.getByText('Kana kan gwaji kyauta')).toBeVisible();
  // the date names its month in Hausa, and the built-in role is named in Hausa too
  const month = new Intl.DateTimeFormat('ha-NG', {
    month: 'short',
    timeZone: 'Africa/Lagos',
  }).format(new Date());
  await expect(page.getByText(new RegExp(`a ranar \\d+ ${month} \\d{4}`))).toBeVisible();
  await expect(page.getByText('Mai shi', { exact: true })).toBeVisible();

  // the notification bell
  await page.getByRole('button', { name: /^Sanarwa/ }).click();
  await expect(page.getByRole('dialog', { name: 'Sabbin sanarwa' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Yi wa duka alamar an karanta' })).toBeVisible();
  await page.keyboard.press('Escape');

  // the quick jump: Hausa names, still found by the English word
  await page.getByRole('button', { name: /Je zuwa shafi ko aiki/ }).click();
  const jump = page.getByRole('dialog', { name: 'Tsalle cikin sauri' });
  await jump.getByRole('searchbox').fill('invoice');
  await expect(jump.getByRole('option', { name: /Sabuwar takardar kuɗi/ })).toBeVisible();
  await jump.getByRole('button', { name: 'Rufe' }).click();

  await expectAccessible(page);

  // remembered on this device
  await page.reload();
  await expect(html).toHaveAttribute('lang', 'ha-NG');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Barka da zuwa, Amina');

  // and saved to the account: a new device (no cookie, an English browser) opens in Hausa after signing in
  const other = await browser.newContext({ locale: 'en-GB' });
  const second = await other.newPage();
  await logIn(second, email);
  await expect(second.locator('html')).toHaveAttribute('lang', 'ha-NG');
  await expect(second.getByRole('heading', { level: 1 })).toHaveText('Barka da zuwa, Amina');
  await other.close();

  // and back to English
  await page.getByRole('button', { name: /Menu na asusu/ }).click();
  await page
    .getByRole('group', { name: 'Harshe' })
    .getByRole('button', { name: 'English' })
    .click();
  await expect(html).toHaveAttribute('lang', 'en-NG');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome, Amina');
  // a switch made here is not undone by the account catching up a moment later, nor by moving to another page
  await page.waitForTimeout(2000);
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(html).toHaveAttribute('lang', 'en-NG');
  await page.reload();
  await expect(html).toHaveAttribute('lang', 'en-NG');
});
