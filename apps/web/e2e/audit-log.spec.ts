import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { API, apiLogin, expectAccessible, signUpAndLogIn } from './helpers';

test('the audit log shows what was done, by whom, with what changed, and can be filtered and exported', async ({
  page,
  request,
}) => {
  const email = await signUpAndLogIn(page, { business: 'Audit Co', owner: 'Aisha Audit' });
  const h = await apiLogin(request, email);
  // two real actions: one in the company details, one in accounting
  await request.patch(`${API}/org/profile`, {
    headers: h,
    data: { address: '12 Allen Avenue', state: 'Lagos' },
  });
  await request.post(`${API}/accounting/contacts`, { headers: h, data: { name: 'Ikeja Foods' } });

  await page.goto('/settings/audit');
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
  await expect(page.getByText('Company profile changed')).toBeVisible();
  await expect(page.getByText('Aisha Audit (you)').first()).toBeVisible(); // a name, not an id
  await expectAccessible(page);

  // what changed, before and after
  const profileRow = page.getByRole('row', { name: /Company profile changed/ });
  await profileRow.getByRole('button', { name: 'Details' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('12 Allen Avenue')).toBeVisible();
  await expect(dialog.getByText('Address', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Aisha Audit (you)')).toBeVisible();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // narrowed to one area
  await page.getByLabel('Area').selectOption('accounting');
  await expect(page.getByText('Company profile changed')).toHaveCount(0);
  await expect(page.getByRole('row', { name: /Ikeja Foods/ })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByText('Company profile changed')).toBeVisible();

  // export needs a sensible range, then downloads a real file
  const exportBtn = page.getByRole('button', { name: 'Export CSV' });
  await expect(exportBtn).toBeDisabled();
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  await page.getByLabel('From', { exact: true }).fill(day);
  await page.getByLabel('To', { exact: true }).fill(day);
  await expect(exportBtn).toBeEnabled();
  const [file] = await Promise.all([page.waitForEvent('download'), exportBtn.click()]);
  expect(file.suggestedFilename()).toMatch(
    /^audit-log-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  expect(readFileSync((await file.path())!, 'utf8')).toContain('Company profile changed');
});
