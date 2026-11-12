import { expect, test } from '@playwright/test';
import { API, apiLogin, signUpAndLogIn } from './helpers';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

test('search narrows the invoice, receipt and bill lists, and clearing it brings everything back', async ({
  page,
  request,
}) => {
  const email = await signUpAndLogIn(page, { business: 'Search Traders', owner: 'Sani Search' });
  const h = await apiLogin(request, email);
  const post = async (p: string, data: object) =>
    (await (await request.post(API + p, { headers: h, data })).json()) as Record<string, any>;
  const ikeja = await post('/accounting/contacts', { name: 'Ikeja Foods' });
  const yaba = await post('/accounting/contacts', { name: 'Yaba Traders' });
  const line = [{ description: 'Rice', quantity: '1', unitPrice: '100000', taxRateBp: 0 }];
  const a = await post('/accounting/invoices', {
    contactId: ikeja.id,
    issueDate: today(),
    lines: line,
  });
  const b = await post('/accounting/invoices', {
    contactId: yaba.id,
    issueDate: today(),
    lines: line,
  });
  for (const i of [a, b]) await post(`/accounting/invoices/${i.id}/issue`, {});
  await post('/accounting/receipts', {
    contactId: ikeja.id,
    receivedDate: today(),
    method: 'cash',
    amount: '30000',
    allocations: [{ invoiceId: a.id, amount: '30000' }],
  });
  await post('/accounting/receipts', {
    contactId: yaba.id,
    receivedDate: today(),
    method: 'cash',
    amount: '40000',
    allocations: [{ invoiceId: b.id, amount: '40000' }],
  });
  const sup = await post('/accounting/contacts', {
    name: 'Dangote Supplies',
    isCustomer: false,
    isSupplier: true,
  });
  const acct = (
    (await (
      await request.get(`${API}/accounting/accounts?type=expense&active=true`, { headers: h })
    ).json()) as any
  ).accounts[0].id;
  for (const ref of ['DS-0042', 'DS-0099']) {
    const bill = await post('/accounting/bills', {
      contactId: sup.id,
      billDate: today(),
      supplierRef: ref,
      lines: [
        { description: 'Cement', accountId: acct, quantity: '1', unitPrice: '50000', taxRateBp: 0 },
      ],
    });
    await post(`/accounting/bills/${bill.id}/post`, {});
  }

  // invoices: by customer, then by number, then no match, then cleared
  await page.goto('/accounting/invoices');
  await expect(page.getByRole('link', { name: /INV-0000[12]/ })).toHaveCount(2);
  await page.getByLabel('Search').fill('ikeja');
  await expect(page.getByRole('link', { name: /INV-0000/ })).toHaveCount(1);
  await expect(page.getByText('Ikeja Foods')).toBeVisible();
  await expect(page.getByText('Yaba Traders')).toHaveCount(0);
  await page.getByLabel('Search').fill('INV-00002');
  await expect(page.getByText('Yaba Traders')).toBeVisible();
  await expect(page.getByText('Ikeja Foods')).toHaveCount(0);
  await page.getByLabel('Search').fill('nobody at all');
  await expect(page.getByText('No invoices match')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByLabel('Search')).toHaveValue('');
  await expect(page.getByRole('link', { name: /INV-0000/ })).toHaveCount(2);

  // receipts
  await page.goto('/accounting/receipts');
  await expect(page.getByRole('link', { name: /RCT-/ })).toHaveCount(2);
  await page.getByLabel('Search').fill('yaba');
  await expect(page.getByRole('link', { name: /RCT-/ })).toHaveCount(1);
  await page.getByLabel('Search').fill('zzz');
  await expect(page.getByText('No receipts match')).toBeVisible();

  // bills, found by the supplier's own reference
  await page.goto('/accounting/bills');
  await expect(page.getByRole('link', { name: /BILL-/ })).toHaveCount(2);
  await page.getByLabel('Search').fill('DS-0099');
  await expect(page.getByRole('link', { name: /BILL-/ })).toHaveCount(1);
  await expect(page.getByText('DS-0099')).toBeVisible();
});
