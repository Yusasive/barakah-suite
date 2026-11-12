import { expect, test } from '@playwright/test';
import { API, apiLogin, signUpAndLogIn } from './helpers';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

test('deleting a draft asks first, and keeping it leaves it untouched', async ({
  page,
  request,
}) => {
  const email = await signUpAndLogIn(page, { business: 'Confirm Co', owner: 'Chioma Confirm' });
  const h = await apiLogin(request, email);
  const c = (await (
    await request.post(`${API}/accounting/contacts`, { headers: h, data: { name: 'Buyer' } })
  ).json()) as { id: string };
  const inv = (await (
    await request.post(`${API}/accounting/invoices`, {
      headers: h,
      data: {
        contactId: c.id,
        issueDate: today(),
        lines: [{ description: 'Rice', quantity: '1', unitPrice: '100000', taxRateBp: 0 }],
      },
    })
  ).json()) as { id: string };

  await page.goto(`/accounting/invoices/${inv.id}`);
  await page.getByRole('button', { name: 'Delete draft' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Delete this invoice draft?' })).toBeVisible();
  await expect(dialog.getByText(/cannot be brought back/)).toBeVisible();

  // keeping it: nothing was deleted
  await dialog.getByRole('button', { name: 'Keep it' }).click();
  await expect(dialog).toBeHidden();
  expect((await request.get(`${API}/accounting/invoices/${inv.id}`, { headers: h })).status()).toBe(
    200,
  );

  // Escape also keeps it
  await page.getByRole('button', { name: 'Delete draft' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  expect((await request.get(`${API}/accounting/invoices/${inv.id}`, { headers: h })).status()).toBe(
    200,
  );

  // confirming deletes it and returns to the list
  await page.getByRole('button', { name: 'Delete draft' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete draft' }).click();
  await expect(page).toHaveURL(/\/accounting\/invoices$/);
  expect((await request.get(`${API}/accounting/invoices/${inv.id}`, { headers: h })).status()).toBe(
    404,
  );
});

test('a dialog keeps the keyboard inside it, and gives focus back to the button that opened it', async ({
  page,
}) => {
  await signUpAndLogIn(page, { business: 'Keys Co', owner: 'Kunle Keys' });
  await page.goto('/settings/users');
  const opener = page.getByRole('button', { name: 'Invite someone' });
  await opener.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // focus starts inside, and Tab never reaches the page behind
  await expect.poll(() => dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    // inside the dialog, or out in the browser's own controls (then the page reports its body); never the page behind it
    expect(
      await dialog.evaluate(
        (d) => d.contains(document.activeElement) || document.activeElement === document.body,
      ),
    ).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});
