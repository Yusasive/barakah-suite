import { expect, test } from '@playwright/test';
import { signUpAndLogIn } from './helpers';

// FEAT-08: an owner sets sign-in rules for the company; the app signs people out when they are away.
test('owner sets an idle limit, sees who is signed in, and is signed out when away [FEAT-08]', async ({
  page,
}) => {
  await page.clock.install();
  await signUpAndLogIn(page);

  await page.goto('/settings/company');
  const card = page.locator('.card', {
    has: page.getByRole('heading', { name: 'Sign-in and sessions', exact: true }),
  });
  await expect(card.getByText('Defaults')).toBeVisible();
  // Google sign-in is not configured in tests, so it cannot be required
  await expect(card.getByRole('option', { name: 'Google only' })).toBeDisabled();
  await card.getByLabel('Sign out when inactive').selectOption('15');
  await card.getByLabel('Longest sign-in').selectOption('8');
  await card.getByRole('button', { name: 'Save rules' }).click();
  await expect(page.getByText('Sign-in rules saved')).toBeVisible();
  await expect(card.getByText('Rules on')).toBeVisible();

  await page.goto('/settings/users');
  const sessions = page.locator('.card', {
    has: page.getByRole('heading', { name: 'Where members are signed in', exact: true }),
  });
  await expect(sessions.getByText('This device')).toBeVisible();
  // you cannot sign yourself out from here; that is what Sign out in the menu is for
  await expect(sessions.getByRole('button', { name: 'Sign out' })).toHaveCount(0);

  // a reload picks up the new limit; then the clock runs on with no activity
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Where members are signed in', exact: true }),
  ).toBeVisible();
  await page.clock.fastForward('14:30');
  await expect(
    page.getByRole('alert').filter({ hasText: /signed out in \d+ seconds?/ }),
  ).toBeVisible();
  await page.clock.fastForward('01:00');
  await expect(page).toHaveURL(/\/login\?.*reason=idle/);
  await expect(page.getByText('You were signed out because there was no activity')).toBeVisible();
});
