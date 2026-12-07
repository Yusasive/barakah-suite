import { expect, test } from '@playwright/test';
import { expectAccessible, signUpAndLogIn } from './helpers';

test('customers are imported from a file: preview first, bad rows named, then saved', async ({
  page,
}) => {
  await signUpAndLogIn(page, { business: 'Import Co', owner: 'Ify Import' });
  await page.goto('/accounting/customers');
  await page.getByRole('button', { name: 'Import from a file' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Import customers' })).toBeVisible();
  await expectAccessible(page);

  const csv = [
    'Customer Name,Mobile,E-mail',
    'Ade Stores,0803 111 2222,ade@stores.ng',
    'Bola Traders,0805 333 4444,',
    'Chi Foods,0802 555 6666,not-an-email',
  ].join('\n');
  await dialog
    .getByLabel('CSV file of customers')
    .setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const summary = dialog.getByRole('status').filter({ hasText: 'will be added' });
  await expect(summary).toContainText('2 will be added');
  await expect(summary).toContainText('1 skipped');
  await expect(dialog.getByRole('row', { name: /Chi Foods/ })).toContainText(
    'e-mail address is not valid',
  );
  // nothing is saved yet
  await expect(page.getByRole('cell', { name: /Ade Stores/ })).toHaveCount(0);

  await dialog.getByRole('button', { name: 'Add 2 customers' }).click();
  await expect(page.getByText('2 customers added')).toBeVisible();
  await expect(page.getByRole('cell', { name: /Ade Stores/ })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Bola Traders/ })).toBeVisible();

  // the same file again adds nothing
  await page.getByRole('button', { name: 'Import from a file' }).click();
  await page
    .getByRole('dialog')
    .getByLabel('CSV file of customers')
    .setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  // the preview's own summary (the toast from the import before is a status message too)
  await expect(
    page.getByRole('dialog').getByRole('status').filter({ hasText: 'will be added' }),
  ).toContainText('0 will be added');
  await expect(page.getByRole('dialog').getByRole('button', { name: /^Add/ })).toBeDisabled();
});
