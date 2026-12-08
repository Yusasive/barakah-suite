import { expect, test, type Page } from '@playwright/test';
import { API, apiLogin, expectAccessible, signUpAndLogIn } from './helpers';

async function ring(page: Page, price: string) {
  await page.getByLabel('Item, line 1').fill('Zobo drink');
  await page.getByLabel('Price, line 1').fill(price);
  await page.getByRole('button', { name: /Record sale|Complete sale|Take payment/ }).click();
}

test('a sale made with no connection is kept on the device and sent, once, when the connection returns', async ({
  page,
  context,
  request,
}) => {
  const email = await signUpAndLogIn(page, { business: 'Flaky Net Stores', owner: 'Femi Flaky' });
  await page.goto('/accounting/quick-sale');
  await expect(page.getByRole('heading', { name: 'Quick sale' })).toBeVisible();

  await context.setOffline(true);
  await expect(page.getByText('You are offline.')).toBeVisible();
  await expectAccessible(page);
  await ring(page, '1500');
  await expect(page.getByRole('heading', { name: 'Sale saved on this device' })).toBeVisible();
  await expect(
    page.getByText(/saved on this device\. It will be sent automatically/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'New sale' }).click();
  await expect(
    page
      .getByRole('region', { name: 'Sales saved on this device' })
      .or(page.getByRole('list', { name: 'Sales saved on this device' })),
  ).toBeVisible();
  await expect(page.getByText('1 sale is saved on this device')).toBeVisible();

  // the connection returns: it is sent by itself
  await context.setOffline(false);
  await expect(page.getByText('1 sale made offline was sent')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/saved on this device, waiting/)).toHaveCount(0);
  const h = await apiLogin(request, email);
  const inv = (await (await request.get(`${API}/accounting/invoices`, { headers: h })).json()) as {
    invoices: unknown[];
  };
  expect(inv.invoices).toHaveLength(1);
});

test('a connection that drops while a sale is being sent still records the sale once', async ({
  page,
  request,
}) => {
  const email = await signUpAndLogIn(page, { business: 'Drop Out Stores', owner: 'Dele Drop' });
  await page.goto('/accounting/quick-sale');
  await expect(page.getByRole('heading', { name: 'Quick sale' })).toBeVisible();
  let posts = 0;
  await page.route('**/accounting/quick-sales', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++;
    if (posts === 1) {
      await route.fetch(); // the server did receive and record it, but the answer never arrives
      return route.abort('connectionreset');
    }
    return route.continue();
  });
  await ring(page, '2500');
  await expect(page.getByRole('heading', { name: 'Sale saved on this device' })).toBeVisible();
  await page.getByRole('button', { name: 'New sale' }).click();
  await expect(page.getByText('1 sale made offline was sent')).toBeVisible({ timeout: 40_000 });
  const h = await apiLogin(request, email);
  const inv = (await (await request.get(`${API}/accounting/invoices`, { headers: h })).json()) as {
    invoices: unknown[];
  };
  expect(inv.invoices).toHaveLength(1); // sent twice, recorded once
  expect(posts).toBeGreaterThanOrEqual(2);
});

test('a sale the server refuses is kept with the reason, never resent, and can be discarded', async ({
  page,
  context,
}) => {
  await signUpAndLogIn(page, { business: 'Refused Stores', owner: 'Reza Refused' });
  await page.goto('/accounting/quick-sale');
  await expect(page.getByRole('heading', { name: 'Quick sale' })).toBeVisible();
  await page.route('**/accounting/quick-sales', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 422,
          contentType: 'application/problem+json',
          body: JSON.stringify({ code: 'SUBSCRIPTION_READ_ONLY', detail: 'x' }),
        })
      : route.continue(),
  );
  await context.setOffline(true);
  await ring(page, '900');
  await page.getByRole('button', { name: 'New sale' }).click();
  await context.setOffline(false);
  await expect(page.getByText(/Not accepted: Your subscription payment is overdue/)).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText(/1 saved sale was not accepted/)).toBeVisible();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByText(/Not accepted/)).toHaveCount(0);
});

test('reloading with no connection shows a friendly page, not the browser error', async ({
  page,
  context,
}) => {
  await signUpAndLogIn(page, { business: 'Reload Stores', owner: 'Rola Reload' });
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload(); // so the page is controlled by the worker
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await page.goto('/dashboard').catch(() => undefined);
  await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
  await context.setOffline(false);
});
