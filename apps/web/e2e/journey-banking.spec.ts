import { expect, test } from '@playwright/test';
import {
  API,
  apiLogin,
  expectAccessible,
  expectNoHorizontalScroll,
  signUpAndLogIn,
} from './helpers';

// "Today" is Lagos's day, which is what the app uses (it can differ from the UTC day for an hour each evening).
const iso = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
const dmy = iso.split('-').reverse().join('/');

test.describe('banking', () => {
  test('import a statement, match it, record a bank charge, reconcile, then move money', async ({
    page,
    request,
  }) => {
    const owner = await signUpAndLogIn(page, { business: 'Bank Co', owner: 'Bisi Banker' });
    const auth = await apiLogin(request, owner);
    // N50,000 paid into the bank by a customer, through the API
    const c = await request.post(`${API}/accounting/contacts`, {
      headers: auth,
      data: { name: 'Yaba Traders' },
    });
    const { id: contactId } = (await c.json()) as { id: string };
    const inv = await request.post(`${API}/accounting/invoices`, {
      headers: auth,
      data: {
        contactId,
        issueDate: iso,
        lines: [{ description: 'Rice', quantity: '1', unitPrice: '5000000', taxRateBp: 0 }],
      },
    });
    const { id: invoiceId } = (await inv.json()) as { id: string };
    await request.post(`${API}/accounting/invoices/${invoiceId}/issue`, {
      headers: auth,
      data: {},
    });
    const rc = await request.post(`${API}/accounting/receipts`, {
      headers: auth,
      data: { contactId, receivedDate: iso, method: 'bank_transfer', amount: '5000000' },
    });
    expect(rc.status()).toBe(201);

    await page.goto('/accounting/banking');
    await expect(page.getByRole('heading', { name: 'Cash and bank' })).toBeVisible();
    await expect(page.getByTestId('total')).toHaveText('₦50,000.00');
    await expectAccessible(page);
    await page.getByRole('link', { name: 'Match and reconcile' }).click();
    await expect(page.getByTestId('book-balance')).toHaveText('₦50,000.00');

    // import the bank's CSV: the customer's transfer and a bank charge the books do not know about
    const csv = `Date,Description,Debit,Credit,Balance\n${dmy},TRANSFER FROM YABA TRADERS,,50000.00,50000.00\n${dmy},SMS ALERT CHARGES,53.75,,49946.25\n`;
    await page
      .getByLabel('Statement file (CSV)')
      .setInputFiles({ name: 'statement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await expect(page.getByText('2 lines added')).toBeVisible();
    await expect(page.getByRole('cell', { name: /SMS ALERT CHARGES/ })).toBeVisible();
    await page.getByRole('button', { name: 'Match automatically' }).click();
    await expect(page.getByText('1 matched, 1 left for you')).toBeVisible();
    await expect(page.getByRole('cell', { name: /TRANSFER FROM YABA/ })).toHaveCount(0); // matched ones leave the "still to match" list

    // the charge is not in the books: record it against an expense account
    await page.getByRole('button', { name: 'Find match' }).click();
    await page.getByRole('button', { name: 'Not in my books: record it' }).click();
    await page.getByLabel('What was this money spent on?').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Record it' }).click();
    await expect(page.getByText('Recorded in your books')).toBeVisible();
    await expect(page.getByTestId('book-balance')).toHaveText('₦49,946.25');

    // reconcile: the statement closes at 49,946.25 and the books now agree
    await page.getByRole('button', { name: 'Reconcile' }).click();
    await page.getByLabel('Closing balance on the statement (₦)').fill('49946.25');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(page.getByTestId('difference')).toHaveText('₦0.00');
    await expect(page.getByText('The books and the bank agree.')).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page.getByText('Reconciliation finished')).toBeVisible();

    // a second account, then money moved to it: the total does not change
    await page.goto('/accounting/banking');
    await page.getByRole('button', { name: 'Add bank account' }).click();
    await page.getByLabel('Name').fill('Savings');
    await page.getByRole('button', { name: 'Add bank account' }).last().click();
    await expect(page.getByRole('cell', { name: 'Savings' })).toBeVisible();
    await page.getByRole('button', { name: 'Transfer between accounts' }).click();
    await page.getByLabel('From').selectOption({ index: 1 });
    const savings = await page
      .getByLabel('To', { exact: true })
      .locator('option', { hasText: 'Savings' })
      .getAttribute('value');
    await page.getByLabel('To', { exact: true }).selectOption(savings!);
    await page.getByLabel('Amount (₦)').fill('10000');
    await page.getByRole('button', { name: 'Move money' }).click();
    await expect(page.getByText(/Transfer .* recorded/)).toBeVisible();
    await expect(page.getByTestId('total')).toHaveText('₦49,946.25');

    // the cash book of the new account shows the movement
    await page
      .getByRole('row', { name: /Savings/ })
      .getByRole('link', { name: 'Bank book' })
      .click();
    await expect(page.getByTestId('closing')).toHaveText('₦10,000.00');
  });

  test('a bank account is checked with the bank as the number is typed', async ({ page }) => {
    await signUpAndLogIn(page, { business: 'Verify Co', owner: 'Vera Verify' });
    await page.goto('/accounting/banking');
    await page.getByRole('button', { name: 'Add bank account' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox', { name: 'Bank' }).selectOption({ label: 'GTBank' }); // waits for the bank list
    await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('GTBank account'); // a name is suggested
    // a number the bank does not know: said at once, and the account cannot be added
    await dialog.getByLabel('Account number').fill('0123450000');
    await expect(dialog.getByText('The bank could not find that account')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Add bank account' })).toBeDisabled();
    // a real one: the name the bank holds it in is shown, then it can be added
    await dialog.getByLabel('Account number').fill('0123456789');
    await expect(dialog.getByText('The bank says this account belongs to')).toBeVisible();
    await dialog.getByRole('button', { name: 'Add bank account' }).click();
    await expect(page.getByText('Bank account added')).toBeVisible();
    await expect(page.getByText('Verified: TEST ACCOUNT HOLDER')).toBeVisible();
  });

  test('the new screens fit a phone', async ({ page }) => {
    await signUpAndLogIn(page);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/accounting/banking');
    await expect(page.getByRole('navigation', { name: 'Accounting sections' })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.getByRole('link', { name: 'Match and reconcile' }).click();
    await expect(page.getByRole('navigation', { name: 'Bank account sections' })).toBeVisible();
    await expectNoHorizontalScroll(page);
  });
});
