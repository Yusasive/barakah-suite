import { expect, test } from '@playwright/test';
import { API, apiLogin, signUpAndLogIn } from './helpers';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

test('a logo is uploaded, shown to the customer on the invoice page, and removed after asking', async ({
  page,
  request,
}) => {
  const email = await signUpAndLogIn(page, { business: 'Brand Co', owner: 'Bisi Brand' });
  await page.goto('/settings/company');
  await expect(page.getByText('No logo yet')).toBeVisible();

  // a file that is not an image is refused in words, and nothing is stored
  await page
    .getByLabel('Upload logo')
    .setInputFiles({
      name: 'notes.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4'),
    });
  await expect(page.getByText('Use a PNG or JPEG image.')).toBeVisible();

  await page
    .getByLabel('Upload logo')
    .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText('Logo saved')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Your logo' })).toBeVisible();

  // the customer's page shows it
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
  await request.post(`${API}/accounting/invoices/${inv.id}/issue`, { headers: h, data: {} });
  const share = (await (
    await request.post(`${API}/accounting/invoices/${inv.id}/share`, { headers: h, data: {} })
  ).json()) as { url: string };
  const pub = await page.context().newPage();
  await pub.goto(`/invoice/${share.url.split('/invoice/')[1]}`);
  await expect(pub.locator('img.public-logo')).toBeVisible();
  await pub.close();

  // removing asks first
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: 'Remove your logo?' }),
  ).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Keep it' }).click();
  await expect(page.getByRole('img', { name: 'Your logo' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove logo' }).click();
  await expect(page.getByText('No logo yet')).toBeVisible();
});
