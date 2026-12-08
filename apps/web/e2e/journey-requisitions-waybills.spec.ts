import { expect, test } from '@playwright/test';
import {
  acceptInvitation,
  API,
  apiLogin,
  expectAccessible,
  expectNoHorizontalScroll,
  signUpAndLogIn,
  uniqueEmail,
} from './helpers';

test.describe('requisitions and waybills', () => {
  test('a requisition is approved by someone else and paid; goods go out against an invoice and arrive in part', async ({
    page,
    browser,
    request,
  }) => {
    const owner = await signUpAndLogIn(page, { business: 'Movers Co', owner: 'Musa Mover' });
    const approver = uniqueEmail('approver');
    await page.getByRole('link', { name: 'Organization' }).click();
    await page.getByRole('button', { name: 'Invite someone' }).click();
    await page.getByLabel('Email').fill(approver);
    await page.getByLabel('Role').selectOption({ label: 'Accountant' });
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByRole('cell', { name: approver })).toBeVisible();
    const { ctx, page: theirs } = await acceptInvitation(browser, approver, 'Ngozi Approver');

    // these tests are about someone else deciding. By default only the Owner does, so the Owner lets an Accountant decide too
    const settingsAuth = await apiLogin(request, owner);
    expect(
      (
        await request.put(`${API}/workflow/settings/requisition`, {
          headers: settingsAuth,
          data: { approverRoleId: null },
        })
      ).status(),
    ).toBe(204);

    // ---- requisition
    await page.goto('/accounting/requisitions');
    await expect(page.getByText('No requisitions yet')).toBeVisible();
    await page.getByRole('link', { name: 'New requisition' }).first().click();
    await page.getByLabel('What is it for?').fill('Generator fuel');
    await page.getByLabel('Amount (₦)').fill('85000');
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Save requisition' }).click();
    await expect(page.getByRole('heading', { name: /REQ-.*Generator fuel/ })).toBeVisible();
    await page.getByRole('link', { name: 'Send for approval' }).click();
    await page.getByRole('button', { name: 'Submit for approval' }).click();
    await expect(page.getByText('Submitted').first()).toBeVisible();
    await theirs.goto('/approvals');
    await theirs.getByRole('link', { name: 'Generator fuel' }).click();
    await theirs.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(theirs.getByText('Approved').first()).toBeVisible();

    await page.goto('/accounting/requisitions');
    await page.getByRole('link', { name: /REQ-/ }).click();
    await page.getByLabel('Expense account').selectOption({ index: 1 });
    await page.getByRole('button', { name: /^Pay REQ-/ }).click();
    await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^Pay REQ-/ })).toHaveCount(0);

    // ---- waybill, against an issued invoice made through the API
    const auth = await apiLogin(request, owner);
    const c = await request.post(`${API}/accounting/contacts`, {
      headers: auth,
      data: { name: 'Lekki Stores' },
    });
    const { id: contactId } = (await c.json()) as { id: string };
    const inv = await request.post(`${API}/accounting/invoices`, {
      headers: auth,
      data: {
        contactId,
        issueDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }),
        lines: [
          { description: 'Bags of rice', quantity: '10', unitPrice: '5000000', taxRateBp: 0 },
        ],
      },
    });
    const { id: invoiceId } = (await inv.json()) as { id: string };
    expect(
      (
        await request.post(`${API}/accounting/invoices/${invoiceId}/issue`, {
          headers: auth,
          data: {},
        })
      ).status(),
    ).toBe(200);

    await page.goto(`/accounting/invoices/${invoiceId}`);
    await page.getByRole('link', { name: 'Send goods' }).click();
    await page.getByLabel('Sending now, line 1').fill('11');
    await expect(page.getByText('Only 10 left to send.')).toBeVisible();
    await page.getByLabel('Sending now, line 1').fill('6');
    await page.getByRole('button', { name: 'Save waybill' }).click();
    await expect(page.getByRole('heading', { name: 'Draft waybill' })).toBeVisible();
    // the warehouse packs, dispatches and confirms delivery, in Inventory
    await page.getByRole('link', { name: 'Open in Inventory' }).click();
    await page.getByRole('button', { name: 'Mark as packed' }).click();
    await page.getByRole('button', { name: 'Confirm packed' }).click();
    await expect(page.getByRole('heading', { name: 'Packed waybill' })).toBeVisible();
    await page.getByRole('button', { name: 'Dispatch', exact: true }).click();
    await page.getByLabel('Driver', { exact: true }).fill('Sani Driver');
    await page.getByLabel('Vehicle number', { exact: true }).fill('LND-123-XY');
    await page.getByRole('button', { name: 'Confirm dispatch' }).click();
    await expect(page.getByRole('heading', { name: /^Waybill / })).toBeVisible();
    await page.getByRole('button', { name: 'Confirm delivery' }).click();
    await page.getByLabel('Received by').fill('Tunde Store Keeper');
    await page.getByLabel('Received, line 1').fill('7');
    await expect(page.getByText('Not more than 6.')).toBeVisible();
    await page.getByLabel('Received, line 1').fill('5');
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Confirm delivery' }).last().click();
    await expect(page.getByText('Partly delivered', { exact: true })).toBeVisible();

    // what is left can go out again: 10 sold, 6 sent, 4 left
    await page.goto(`/accounting/waybills/new?invoiceId=${invoiceId}`);
    await expect(page.getByLabel('Sending now, line 1')).toHaveValue('5'); // one bag came back undelivered
    await ctx.close();
  });

  test('the new screens fit a phone', async ({ page }) => {
    await signUpAndLogIn(page);
    await page.setViewportSize({ width: 390, height: 800 });
    for (const path of [
      '/accounting/requisitions',
      '/accounting/requisitions/new',
      '/accounting/waybills',
      '/accounting/waybills/new',
    ]) {
      await page.goto(path);
      await expect(page.getByRole('navigation', { name: 'Accounting sections' })).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
  });

  test('the public waybill scan page rejects invalid links cleanly on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/waybill/invalid-token-link');
    await expect(page.getByRole('heading', { name: 'This link is not valid' })).toBeVisible();
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
  });
});
