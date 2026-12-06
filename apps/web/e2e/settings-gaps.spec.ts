import { expect, test } from '@playwright/test';
import {
  API,
  apiLogin,
  expectAccessible,
  expectNoHorizontalScroll,
  signUpAndLogIn,
} from './helpers';

// The settings gaps: the business's own payment methods, audit log filters, and attendance devices.

test('an owner names a payment method, makes it the default, and a receipt uses it', async ({
  page,
  request,
}) => {
  const email = await signUpAndLogIn(page);
  const headers = await apiLogin(request, email);
  const c = await request.post(`${API}/accounting/contacts`, {
    headers,
    data: { name: 'Wallet Customer' },
  });
  expect(c.ok()).toBe(true);

  await page.goto('/settings/payment-methods');
  await expect(
    page.getByRole('heading', { name: 'Payment methods', exact: true, level: 1 }),
  ).toBeVisible();
  const table = page.getByRole('region', { name: 'Payment methods' });
  await expect(
    table.getByRole('row', { name: /Bank transfer/ }).getByText('Default'),
  ).toBeVisible();

  await page.getByRole('button', { name: 'New method' }).click();
  const form = page.getByRole('dialog', { name: 'New payment method' });
  await form.getByLabel('Name').fill('OPay');
  await form.getByLabel('Works like').selectOption({ label: 'Mobile money' });
  await form.getByRole('button', { name: 'Add method' }).click();
  await expect(page.getByText('OPay added')).toBeVisible();
  const opay = table.getByRole('row', { name: /^OPay/ });
  await opay.getByRole('button', { name: 'Make default' }).click();
  await expect(opay.getByText('Default')).toBeVisible();
  await expectAccessible(page);

  // a new receipt starts from the default, and is recorded under the business's own name
  await page.goto('/accounting/receipts/new');
  await expect(page.getByLabel('Paid by')).toHaveValue(/.+/);
  await expect(page.getByLabel('Paid by').locator('option:checked')).toHaveText('OPay');
  await page.getByLabel('Customer').selectOption({ label: 'Wallet Customer' });
  await page.getByLabel('Amount (₦)').fill('2,500.00');
  await page.getByRole('button', { name: 'Record receipt' }).click();
  await expect(page).toHaveURL(/\/accounting\/receipts\/[0-9a-f-]{36}$/);
  await expect(page.getByText('OPay', { exact: true })).toBeVisible();

  // once used it cannot be deleted, only switched off; the default cannot be switched off
  await page.goto('/settings/payment-methods');
  await expect(opay.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await expect(opay.getByRole('button', { name: 'Switch off' })).toHaveCount(0);
  await table
    .getByRole('row', { name: /Cheque/ })
    .getByRole('button', { name: 'Switch off' })
    .click();
  await expect(page.getByText('Cheque switched off')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalScroll(page);
});

test('the audit log filters by person and action, with a choice of how many to show', async ({
  page,
  request,
}) => {
  const email = await signUpAndLogIn(page);
  const headers = await apiLogin(request, email);
  await request.post(`${API}/accounting/contacts`, { headers, data: { name: 'Audited Buyer' } });
  await page.goto('/settings/audit');
  await expect(page.getByRole('heading', { name: 'Audit log', exact: true })).toBeVisible();
  await page.getByLabel('Action', { exact: true }).selectOption({ label: 'Contact created' });
  await page.getByLabel('Person', { exact: true }).selectOption({ label: 'Amina Yusuf' });
  await page.getByLabel('Per page', { exact: true }).selectOption('25');
  await expect(page.getByText(/Audited Buyer/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByLabel('Action', { exact: true })).toHaveValue('');
  await expectAccessible(page);
});

test('an owner adds a ZKTeco device and a push device, and a push device’s punches reach HR', async ({
  page,
  request,
}) => {
  const email = await signUpAndLogIn(page);
  const headers = await apiLogin(request, email);
  const emp = await request.post(`${API}/hr/employees`, {
    headers,
    data: { staffNo: 'EMP-7', fullName: 'Musa Ibrahim', hireDate: '2026-01-05' },
  });
  expect(emp.ok()).toBe(true);

  await page.goto('/settings/attendance-devices');
  await expect(
    page.getByRole('heading', { name: 'Attendance devices', exact: true, level: 1 }),
  ).toBeVisible();
  await expect(page.getByText('No devices yet')).toBeVisible();

  await page.getByRole('button', { name: 'Add device' }).click();
  let dialog = page.getByRole('dialog', { name: 'Add an attendance device' });
  await dialog.getByLabel('Name').fill('Main entrance');
  await dialog.getByLabel('Serial number').fill(`ZK${Date.now().toString().slice(-8)}`);
  await dialog.getByRole('button', { name: 'Add device' }).click();
  await expect(page.getByText('Waiting for device')).toBeVisible();

  await page.getByRole('button', { name: 'Add device' }).click();
  dialog = page.getByRole('dialog', { name: 'Add an attendance device' });
  await dialog.getByLabel('Name').fill('Gate software');
  await dialog.getByLabel('Type').selectOption('push');
  await dialog.getByRole('button', { name: 'Add device' }).click();
  const secret = page.getByRole('dialog', { name: 'Device token' });
  const token = (await secret.locator('code').textContent())!.trim();
  expect(token).toMatch(/^dvc_/);
  await secret.getByRole('button', { name: 'I have copied it' }).click();

  const sent = await request.post(`${API}/devices/attendance/punches`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      punches: [
        { userId: 'EMP-7', time: '2026-11-30 08:05:00' },
        { userId: 'EMP-7', time: '2026-11-30 17:00:00' },
        { userId: 'UNKNOWN-1', time: '2026-11-30 09:00:00' },
      ],
    },
  });
  expect(sent.ok()).toBe(true);
  await page.reload();
  await expect(page.getByText('Connected')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Unmatched user IDs' }).getByText('UNKNOWN-1'),
  ).toBeVisible();
  await expectAccessible(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalScroll(page);
});
