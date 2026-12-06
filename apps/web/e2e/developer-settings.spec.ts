import { expect, test } from '@playwright/test';
import { expectAccessible, expectNoHorizontalScroll, signUpAndLogIn } from './helpers';

// FEAT-05: an owner makes an API key and a webhook endpoint; each secret is shown once.
test('an owner creates and revokes an API key, and adds and removes a webhook [FEAT-05]', async ({
  page,
}) => {
  await signUpAndLogIn(page);
  await page.goto('/settings/developer');
  await expect(
    page.getByRole('heading', { name: 'API and webhooks', exact: true, level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'API and webhooks' })).toHaveAttribute(
    'aria-current',
    'page',
  );

  await page.getByRole('button', { name: 'Create key' }).click();
  const keyDialog = page.getByRole('dialog', { name: 'Create an API key' });
  await keyDialog.getByLabel('Name').fill('Online shop');
  await keyDialog.getByLabel('Read invoices').check();
  await keyDialog.getByLabel('Create customers and suppliers').check();
  await keyDialog.getByRole('button', { name: 'Create key' }).click();
  const shown = page.getByRole('dialog', { name: 'Your new API key' });
  await expect(shown.getByText(/^bk_/)).toBeVisible();
  await expect(shown.getByText('it is not shown again')).toBeVisible();
  await expectAccessible(page);
  await shown.getByRole('button', { name: 'I have copied it' }).click();

  const keys = page.getByRole('region', { name: 'API keys' });
  await expect(keys.getByRole('cell', { name: /Online shop/ })).toBeVisible();
  await expect(keys.getByText('Read invoices, Create customers and suppliers')).toBeVisible();

  await page.getByRole('button', { name: 'Add endpoint' }).click();
  const hook = page.getByRole('dialog', { name: 'Add a webhook endpoint' });
  await hook.getByLabel('Address').fill('https://hooks.example.com/barakah');
  await hook.getByLabel('An invoice is paid in full').check();
  await hook.getByRole('button', { name: 'Add endpoint' }).click();
  const secret = page.getByRole('dialog', { name: 'Webhook signing secret' });
  await expect(secret.getByText(/^whsec_/)).toBeVisible();
  await secret.getByRole('button', { name: 'I have copied it' }).click();
  await expect(page.getByText('https://hooks.example.com/barakah')).toBeVisible();
  await expect(page.getByText(/Nothing sent yet/)).toBeVisible();

  await expectAccessible(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalScroll(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  await keys.getByRole('button', { name: 'Revoke' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke key' }).click();
  await expect(page.getByText('Key revoked')).toBeVisible();
  await expect(keys.getByText('Revoked')).toBeVisible();

  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove endpoint' }).click();
  await expect(page.getByText('No webhook endpoints yet')).toBeVisible();
});
