import { expect, test } from '@playwright/test';
import {
  acceptInvitation,
  expectAccessible,
  expectNoHorizontalScroll,
  signUpAndLogIn,
  uniqueEmail,
} from './helpers';

test.describe('buying: supplier, bill, payment with approval', () => {
  test('record a supplier bill, pay it with a second person approving, and see it settled', async ({
    page,
    browser,
  }) => {
    await signUpAndLogIn(page, { business: 'Buyers Co', owner: 'Bola Buyer' });
    const approver = uniqueEmail('approver');
    await page.getByRole('link', { name: 'Users and roles' }).click();
    await page.getByRole('button', { name: 'Invite someone' }).click();
    await page.getByLabel('Email').fill(approver);
    await page.getByLabel('Role').selectOption({ label: 'Accountant' });
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByRole('cell', { name: approver })).toBeVisible();
    const { ctx, page: theirs } = await acceptInvitation(browser, approver, 'Ada Approver');

    // a supplier
    await page.goto('/accounting/suppliers');
    await expect(page.getByRole('heading', { name: 'Suppliers', exact: true })).toBeVisible();
    await expect(page.getByText('No suppliers yet')).toBeVisible();
    await page.getByRole('button', { name: 'Add supplier' }).click();
    await page.getByLabel('Name').fill('Dangote Supplies');
    await page.getByRole('button', { name: 'Add supplier' }).last().click();
    await expect(page.getByRole('cell', { name: 'Dangote Supplies' })).toBeVisible();

    // a bill: the form refuses a line without a cost account, then records
    await page.goto('/accounting/bills');
    await expect(page.getByText('No bills yet')).toBeVisible();
    await page.getByRole('link', { name: 'Record a bill' }).first().click();
    await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Dangote Supplies' });
    await page.getByLabel('Supplier’s invoice number').fill('DS-0042');
    await page.getByLabel('Description, line 1').fill('Cement, 50 bags');
    await page.getByLabel('Price, line 1').fill('100000');
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Save and record' }).click();
    await expect(page.getByText('Choose where this cost belongs.')).toBeVisible();
    await page.getByLabel('Cost account, line 1').selectOption({ index: 1 });
    await expect(page.getByText('₦107,500.00').first()).toBeVisible(); // 7.5% VAT, same arithmetic as the ledger
    await page.getByRole('button', { name: 'Save and record' }).click();
    await expect(page.getByRole('heading', { name: /^Bill / })).toBeVisible();
    await expect(page.getByTestId('unpaid')).toHaveText('₦107,500.00');
    await expectAccessible(page);

    // pay it: drafted, needs a second person, then paid
    await page.getByRole('link', { name: 'Pay this bill' }).click();
    await expect(page.getByLabel('Amount (₦)')).toHaveValue('107,500.00');
    await page.getByRole('button', { name: 'Save payment' }).click();
    await expect(page.getByRole('heading', { name: 'Draft payment' })).toBeVisible();
    await page.getByRole('link', { name: 'Open approval request' }).click();
    await page.getByRole('button', { name: 'Submit for approval' }).click();
    await expect(page.getByText('Submitted').first()).toBeVisible();

    await theirs.goto('/approvals');
    await theirs.getByRole('link', { name: /Payment to Dangote Supplies/ }).click();
    await theirs.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(theirs.getByText('Approved').first()).toBeVisible();

    await page.goto('/accounting/supplier-payments');
    await page.getByRole('link', { name: 'Draft' }).click();
    await page.getByRole('button', { name: 'Make payment' }).click();
    await expect(page.getByRole('heading', { name: /^Payment PAY-/ })).toBeVisible();

    await page.goto('/accounting/bills');
    await expect(page.getByRole('cell', { name: /DS-0042/ })).toBeVisible();
    await page.getByRole('link', { name: /BILL-/ }).first().click();
    await expect(page.getByTestId('unpaid')).toHaveText('₦0.00');
    await expect(page.getByText('Payments and credits')).toBeVisible();
    await ctx.close();
  });

  test('a supplier credit note is drafted, recorded and lowers what is owed on the bill', async ({
    page,
  }) => {
    await signUpAndLogIn(page, { business: 'Credit Co', owner: 'Chika Credit' });
    await page.goto('/accounting/suppliers');
    await page.getByRole('button', { name: 'Add supplier' }).click();
    await page.getByLabel('Name').fill('Returns Supplies');
    await page.getByRole('button', { name: 'Add supplier' }).last().click();
    await expect(page.getByRole('cell', { name: 'Returns Supplies' })).toBeVisible();

    await page.goto('/accounting/bills/new');
    await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Returns Supplies' });
    await page.getByLabel('Description, line 1').fill('Cement, 50 bags');
    await page.getByLabel('Price, line 1').fill('100000');
    await page.getByLabel('Cost account, line 1').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Save and record' }).click();
    await expect(page.getByTestId('unpaid')).toHaveText('₦107,500.00');

    // the supplier takes the goods back: the whole line is credited
    await page.getByRole('link', { name: 'Supplier credit note' }).click();
    await expect(page.getByRole('heading', { name: 'Supplier credit note' })).toBeVisible();
    await page.getByLabel('Reason').fill('Damaged on delivery');
    await page.getByRole('button', { name: 'Save credit note' }).click();
    await expect(page.getByRole('heading', { name: 'Draft supplier credit note' })).toBeVisible();
    await page.getByRole('button', { name: 'Record credit note' }).click();
    await expect(page.getByRole('heading', { name: /^Supplier credit note SCN-/ })).toBeVisible();

    // back on the bill, nothing is owed and the credit is listed
    await page.getByRole('link', { name: 'Back to the bill' }).click();
    await expect(page.getByTestId('unpaid')).toHaveText('₦0.00');
    await expect(page.getByRole('link', { name: 'Credit note', exact: true })).toBeVisible();
  });

  test('the new screens fit a phone', async ({ page }) => {
    await signUpAndLogIn(page);
    await page.setViewportSize({ width: 390, height: 800 });
    for (const path of [
      '/accounting/bills',
      '/accounting/bills/new',
      '/accounting/suppliers',
      '/accounting/supplier-payments',
      '/accounting/supplier-payments/new',
    ]) {
      await page.goto(path);
      await expect(page.getByRole('navigation', { name: 'Accounting sections' })).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
  });
});
