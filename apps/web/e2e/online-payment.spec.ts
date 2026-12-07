import { expect, test } from '@playwright/test';
import { API, apiLogin, expectAccessible, signUpAndLogIn } from './helpers';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

test('the owner connects a bank account; a customer pays the invoice by card and it is marked paid', async ({
  page,
  request,
}) => {
  const email = await signUpAndLogIn(page, { business: 'Pay Online Co', owner: 'Ola Online' });

  // an invoice and its link, before online payment exists: no card form
  const h = await apiLogin(request, email);
  const c = (await (
    await request.post(`${API}/accounting/contacts`, { headers: h, data: { name: 'Card Buyer' } })
  ).json()) as { id: string };
  const inv = (await (
    await request.post(`${API}/accounting/invoices`, {
      headers: h,
      data: {
        contactId: c.id,
        issueDate: today(),
        lines: [{ description: 'Rice', quantity: '2', unitPrice: '2500000', taxRateBp: 0 }],
      },
    })
  ).json()) as { id: string };
  await request.post(`${API}/accounting/invoices/${inv.id}/issue`, { headers: h, data: {} });
  const share = (await (
    await request.post(`${API}/accounting/invoices/${inv.id}/share`, { headers: h, data: {} })
  ).json()) as { url: string };
  const link = `/invoice/${share.url.split('/invoice/')[1]}`;
  const customer = await page.context().newPage();
  await customer.goto(link);
  await expect(customer.getByRole('heading', { name: /^Invoice / })).toBeVisible();
  await expect(customer.getByRole('button', { name: /^Pay ₦/ })).toHaveCount(0);

  // the owner sets it up: the bank's name for the account is shown and must be confirmed
  await page.goto('/settings/company');
  const card = page.locator('.card', {
    has: page.getByRole('heading', { name: 'Get paid online' }),
  });
  await card.getByLabel('Bank').selectOption({ label: 'GTBank' });
  await card.getByLabel('Account number').fill('0123450000'); // the fake bank does not know this one
  await card.getByRole('button', { name: 'Check account' }).click();
  // said in an error toast, not inside the card
  await expect(
    page.getByRole('alert').filter({ hasText: 'The bank could not find that account' }),
  ).toBeVisible();
  await card.getByLabel('Account number').fill('0123456789');
  await card.getByRole('button', { name: 'Check account' }).click();
  await expect(card.getByText('TEST ACCOUNT HOLDER')).toBeVisible();
  await expectAccessible(page);
  await card.getByRole('button', { name: 'Yes, pay into this account' }).click();
  await expect(page.getByText('Online payments are on')).toBeVisible();
  await expect(card.getByText('GTBank ending 6789')).toBeVisible();

  // the customer pays
  await customer.reload();
  await customer.getByLabel('Your e-mail').fill('not-an-email');
  await customer.getByRole('button', { name: /^Pay ₦50,000\.00/ }).click();
  await expect(customer.getByText('Enter a valid e-mail address')).toBeVisible();
  await expectAccessible(customer);
  await customer.getByLabel('Your e-mail').fill('buyer@example.ng');
  await customer.getByRole('button', { name: /^Pay ₦50,000\.00/ }).click();
  await expect(customer.getByRole('heading', { name: 'Test payment page' })).toBeVisible();
  await expect(customer.getByTestId('fake-amount')).toHaveText('₦50,000.00');
  await customer.getByRole('button', { name: /^Pay ₦50,000\.00/ }).click();

  // back on the invoice: confirmed with the provider, then shown as paid
  await expect(customer.getByText('Payment received. Thank you.')).toBeVisible();
  await expect(customer.getByTestId('public-balance')).toHaveText('₦0.00');
  await expect(customer.getByRole('button', { name: /^Pay ₦/ })).toHaveCount(0);

  // and the business sees a receipt, with the invoice paid
  await page.goto('/accounting/receipts');
  await expect(page.getByRole('cell', { name: /Card Buyer/ })).toBeVisible();
  await page.goto(`/accounting/invoices/${inv.id}`);
  await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible();

  // turning it off takes the card form away
  await page.goto('/settings/company');
  await page
    .locator('.card', { has: page.getByRole('heading', { name: 'Get paid online' }) })
    .getByRole('button', { name: 'Turn off' })
    .click();
  await expect(page.getByText('Online payments are off')).toBeVisible();
});
