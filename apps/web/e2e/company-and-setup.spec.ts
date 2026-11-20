import { expect, test } from '@playwright/test';
import { API, apiLogin, signUpAndLogIn } from './helpers';

test.describe('company details and first-run setup', () => {
  test('a new business is guided through setup, and every tick comes from what it has really done', async ({
    page,
    request,
  }) => {
    const email = await signUpAndLogIn(page, { business: 'Setup Traders', owner: 'Seun Setup' });
    await expect(page.getByRole('heading', { name: 'Get set up' })).toBeVisible();
    await expect(page.getByText(/0 of 4 done/)).toBeVisible();

    // 1. the business details
    await page.getByRole('link', { name: 'Add details' }).click();
    await expect(page.getByRole('heading', { name: 'Company', exact: true })).toBeVisible();
    await page.getByLabel('Address').fill('12 Allen Avenue, Ikeja');
    await page.getByLabel('State').selectOption('Lagos');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Company details saved')).toBeVisible();
    await page.goto('/dashboard');
    await expect(page.getByText(/1 of 4 done/)).toBeVisible();

    // 2. the bank account customers pay into
    await page.goto('/accounting/banking');
    await page.getByRole('button', { name: 'Add bank account' }).click();
    await page.getByLabel('Name').fill('GTBank current');
    await page.getByLabel('Account number').fill('0123456789');
    await page.getByRole('button', { name: 'Add bank account' }).last().click();
    await expect(page.getByRole('cell', { name: 'GTBank current' })).toBeVisible();
    await page.goto('/dashboard');
    await expect(page.getByText(/2 of 4 done/)).toBeVisible();

    // 3. a customer
    await page.goto('/accounting/customers');
    await page.getByRole('button', { name: 'Add customer' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Ikeja Foods');
    await page.getByRole('button', { name: 'Add customer' }).last().click();
    await expect(page.getByRole('cell', { name: 'Ikeja Foods' })).toBeVisible();
    await page.goto('/dashboard');
    await expect(page.getByText(/3 of 4 done/)).toBeVisible();

    // 4. an invoice: once everything is done the checklist goes away on its own
    const h = await apiLogin(request, email);
    const cust = (await (
      await request.get(`${API}/accounting/contacts?kind=customer`, { headers: h })
    ).json()) as {
      contacts: Array<{ id: string; name: string }>;
    };
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
    await request.post(`${API}/accounting/invoices`, {
      headers: h,
      data: {
        contactId: cust.contacts.find((c) => c.name === 'Ikeja Foods')!.id,
        issueDate: today,
        lines: [{ description: 'Rice', quantity: '1', unitPrice: '100000', taxRateBp: 0 }],
      },
    });
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: /^Welcome,/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Get set up' })).toHaveCount(0);
  });

  test('the checklist can be hidden, and stays hidden', async ({ page }) => {
    await signUpAndLogIn(page, { business: 'Hide Co', owner: 'Hadiza Hide' });
    await expect(page.getByRole('heading', { name: 'Get set up' })).toBeVisible();
    await page.getByRole('button', { name: 'Hide', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Get set up' })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: /^Welcome,/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Get set up' })).toHaveCount(0);
  });

  test('the company details are saved, shown on the page the customer sees, and the new name reaches the top bar', async ({
    page,
    request,
  }) => {
    const email = await signUpAndLogIn(page, { business: 'Old Name Ltd', owner: 'Nkechi Name' });
    await page.goto('/settings/company');
    await page.getByLabel('Business name').fill('New Name Ltd');
    await page.getByLabel('Kind of business').fill('Retail and trading');
    await page.getByLabel('Address').fill('7 Marina Road');
    await page.getByLabel('State').selectOption('Lagos');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Company details saved')).toBeVisible();
    await expect(page.locator('.co-name')).toContainText('New Name Ltd'); // the top bar, without a reload

    await page.reload();
    await expect(page.getByLabel('Business name')).toHaveValue('New Name Ltd');
    await expect(page.getByLabel('Address')).toHaveValue('7 Marina Road');
    await expect(page.getByLabel('State')).toHaveValue('Lagos');
    await expect(page.getByText('Financial year starts')).toBeVisible();

    // an invoice's share page carries the address a customer sees
    const h = await apiLogin(request, email);
    const c = (await (
      await request.post(`${API}/accounting/contacts`, { headers: h, data: { name: 'Buyer Ltd' } })
    ).json()) as { id: string };
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
    const inv = (await (
      await request.post(`${API}/accounting/invoices`, {
        headers: h,
        data: {
          contactId: c.id,
          issueDate: today,
          lines: [{ description: 'Rice', quantity: '1', unitPrice: '100000', taxRateBp: 0 }],
        },
      })
    ).json()) as { id: string };
    await request.post(`${API}/accounting/invoices/${inv.id}/issue`, { headers: h, data: {} });
    const share = (await (
      await request.post(`${API}/accounting/invoices/${inv.id}/share`, { headers: h, data: {} })
    ).json()) as { url: string };
    await page.goto(share.url);
    await expect(page.getByText('New Name Ltd').first()).toBeVisible();
    await expect(page.getByText(/7 Marina Road/)).toBeVisible();
  });
});
