import { type APIRequestContext, expect, test } from '@playwright/test';
import {
  API,
  apiLogin,
  expectAccessible,
  expectNoHorizontalScroll,
  signUpAndLogIn,
} from './helpers';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

async function issuedInvoice(
  request: APIRequestContext,
  auth: Record<string, string>,
  contactId: string,
  unitPrice: string,
  quantity = '2',
) {
  const inv = await request.post(`${API}/accounting/invoices`, {
    headers: auth,
    data: {
      contactId,
      issueDate: today(),
      lines: [{ description: 'Bags of rice', quantity, unitPrice, taxRateBp: 0 }],
    },
  });
  const { id } = (await inv.json()) as { id: string };
  expect(
    (
      await request.post(`${API}/accounting/invoices/${id}/issue`, { headers: auth, data: {} })
    ).status(),
  ).toBe(200);
  return id;
}

test.describe('receipts, credit notes and customer statements', () => {
  test('a payment, a credit note and a statement agree; money paid early is applied later', async ({
    page,
    request,
  }) => {
    const owner = await signUpAndLogIn(page, { business: 'Ledger Co', owner: 'Lola Ledger' });
    const auth = await apiLogin(request, owner);
    const c = await request.post(`${API}/accounting/contacts`, {
      headers: auth,
      data: { name: 'Yaba Traders' },
    });
    const { id: contactId } = (await c.json()) as { id: string };
    const invoiceId = await issuedInvoice(request, auth, contactId, '5000000'); // 2 x N50,000 = N100,000

    // the customer page: what they owe, and their statement
    await page.goto('/accounting/customers');
    await page.getByRole('link', { name: 'Yaba Traders' }).click();
    await expect(page.getByTestId('balance')).toHaveText('₦100,000.00');
    await expect(page.getByRole('cell', { name: 'Invoice', exact: true })).toBeVisible();
    await expectAccessible(page);

    // record a payment of part of it
    await page.getByRole('link', { name: 'Record payment' }).click();
    await expect(page.getByLabel('Customer', { exact: true })).toHaveValue(contactId);
    await page.getByLabel('Amount (₦)').fill('40000');
    await page.getByRole('button', { name: 'Record receipt' }).click();
    await expect(page.getByRole('heading', { name: /^Receipt / })).toBeVisible();
    await expect(page.getByTestId('unapplied')).toHaveText('₦0.00'); // settled the oldest invoice
    await expectAccessible(page);

    // a credit note for one of the two bags
    await page.goto(`/accounting/invoices/${invoiceId}`);
    await expect(page.getByTestId('balance-due')).toHaveText('₦60,000.00');
    await page.getByRole('link', { name: 'Credit note' }).first().click();
    await page.getByLabel('Quantity to credit, line 1').fill('3');
    await expect(page.getByText('Not more than 2.')).toBeVisible();
    await page.getByLabel('Quantity to credit, line 1').fill('1');
    await page.getByLabel('Reason').fill('One bag came back damaged');
    await page.getByRole('button', { name: 'Save credit note' }).click();
    await expect(page.getByRole('heading', { name: 'Draft credit note' })).toBeVisible();
    await page.getByRole('button', { name: 'Issue credit note' }).click();
    await expect(page.getByRole('heading', { name: /^Credit note CN-/ })).toBeVisible();

    // the books agree: 100,000 - 40,000 paid - 50,000 credited = 10,000
    await page.goto(`/accounting/invoices/${invoiceId}`);
    await expect(page.getByTestId('balance-due')).toHaveText('₦10,000.00');
    await page.goto(`/accounting/customers/${contactId}`);
    await expect(page.getByTestId('balance')).toHaveText('₦10,000.00');
    await expect(page.getByRole('cell', { name: 'Payment' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Credit note', exact: true })).toBeVisible();

    // money paid before there was anything to pay: it waits, then is applied by hand
    const c2 = await request.post(`${API}/accounting/contacts`, {
      headers: auth,
      data: { name: 'Ikeja Foods' },
    });
    const { id: early } = (await c2.json()) as { id: string };
    await page.goto(`/accounting/receipts/new?contactId=${early}&amount=3000000`);
    await page.getByRole('button', { name: 'Record receipt' }).click();
    await expect(page.getByTestId('unapplied')).toHaveText('₦30,000.00');
    await expect(page.getByText(/no unpaid invoices/)).toBeVisible();
    await issuedInvoice(request, auth, early, '2000000', '1'); // N20,000
    await page.reload();
    await page.getByLabel('Invoice', { exact: true }).selectOption({ index: 1 });
    await expect(page.getByLabel('Amount (₦)')).toHaveValue('20,000.00');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByTestId('unapplied')).toHaveText('₦10,000.00');
  });

  test('the new screens fit a phone', async ({ page }) => {
    await signUpAndLogIn(page);
    await page.setViewportSize({ width: 390, height: 800 });
    for (const path of ['/accounting/receipts', '/accounting/receipts/new']) {
      await page.goto(path);
      await expect(page.getByRole('navigation', { name: 'Accounting sections' })).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
  });
});
