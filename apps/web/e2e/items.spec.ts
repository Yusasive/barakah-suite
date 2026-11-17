import { expect, test } from '@playwright/test';
import { expectAccessible, signUpAndLogIn } from './helpers';

test('items are added once, picked on an invoice with price and VAT filled in, edited, retired and brought back', async ({
  page,
}) => {
  await signUpAndLogIn(page, { business: 'Catalogue Co', owner: 'Chika Catalogue' });
  await page.getByRole('link', { name: 'Accounting' }).click();
  await page.getByRole('link', { name: 'Items' }).click();
  await expect(page.getByRole('heading', { name: 'Items', exact: true })).toBeVisible();
  await expect(page.getByText('No items yet')).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Add item' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add item' }).click(); // empty: nothing is saved, and it says why
  await expect(dialog.getByText('Give it a name of at least two letters')).toBeVisible();
  await dialog.getByLabel('Name').fill('Rice 50kg');
  await dialog.getByLabel('Price (₦)', { exact: true }).fill('42,500');
  await dialog.getByLabel('Unit of measure (UOM)').fill('bag');
  await dialog.getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByText('Item added')).toBeVisible();
  await expect(page.getByRole('cell', { name: /Rice 50kg/ })).toBeVisible();
  await expect(
    page.getByRole('row', { name: /Rice 50kg/ }).getByRole('cell', { name: 'bag', exact: true }),
  ).toBeVisible(); // the UOM column
  await expect(page.getByText('₦42,500.00')).toBeVisible();

  // the same name again is refused in words
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('rice 50KG');
  await page.getByRole('dialog').getByLabel('Price (₦)', { exact: true }).fill('1');
  await page.getByRole('dialog').getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByText('You already have an item with this name')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // on an invoice: choosing the item fills its price and VAT
  await page.goto('/accounting/invoices/new');
  const desc = page.getByLabel('Description, line 1');
  await desc.fill('Rice 50kg');
  await expect(page.getByLabel('Price, line 1')).toHaveValue('42,500.00');
  await expect(page.getByLabel('VAT, line 1')).toBeChecked(); // 7.5% is on
  // free text still works, and a price already typed is never overwritten
  await page.getByRole('button', { name: 'Add a line' }).click();
  await page.getByLabel('Price, line 2').fill('100');
  await page.getByLabel('Description, line 2').fill('Rice 50kg');
  await expect(page.getByLabel('Price, line 2')).toHaveValue('100');

  // on a supplier bill the cost price is used, never the selling price
  await page.goto('/accounting/items');
  await page
    .getByRole('row', { name: /Rice 50kg/ })
    .getByRole('button', { name: 'Edit' })
    .click();
  await page.getByRole('dialog').getByLabel('Cost price (₦)').fill('36,000');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Item saved')).toBeVisible();
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Delivery fee');
  await page.getByRole('dialog').getByLabel('Price (₦)', { exact: true }).fill('5000');
  await page.getByRole('dialog').getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByRole('cell', { name: /Delivery fee/ })).toBeVisible();
  await page.goto('/accounting/bills/new');
  await page.getByLabel('Description, line 1').fill('Rice 50kg');
  await expect(page.getByLabel('Price, line 1')).toHaveValue('36,000.00');
  await expect(page.getByLabel('VAT, line 1')).toBeChecked(); // 7.5% is on
  await page.getByRole('button', { name: 'Add a line' }).click();
  await page.getByLabel('Description, line 2').fill('Delivery fee'); // no cost known: only the name is filled
  await expect(page.getByLabel('Price, line 2')).toHaveValue('');

  // edit, retire, bring back
  await page.goto('/accounting/items');
  await page
    .getByRole('row', { name: /Rice 50kg/ })
    .getByRole('button', { name: 'Edit' })
    .click();
  await page.getByRole('dialog').getByLabel('Price (₦)', { exact: true }).fill('45000');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('₦45,000.00')).toBeVisible();
  await page
    .getByRole('row', { name: /Rice 50kg/ })
    .getByRole('button', { name: 'Retire' })
    .click();
  await expect(page.getByText('Rice 50kg was retired')).toBeVisible();
  await expect(page.getByRole('cell', { name: /Rice 50kg/ })).toHaveCount(0);
  await page.getByLabel('Show retired').check();
  await page.getByRole('button', { name: 'Bring back' }).click();
  await expect(page.getByText('Rice 50kg is back on the list')).toBeVisible();
});
