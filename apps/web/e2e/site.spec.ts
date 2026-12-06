import { expect, test } from '@playwright/test';
import { API, expectAccessible, expectNoHorizontalScroll } from './helpers';

const SITE = 'http://localhost:3102';
const APP = 'http://localhost:3101';

test.describe('the public site', () => {
  test('the pages read, link to the product and pass the accessibility scan', async ({ page }) => {
    await page.goto(SITE);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('You need one system');
    await expect(page.getByText('Barakah Suite does not guarantee financing.')).toBeVisible();
    await expectAccessible(page);
    await expect(
      page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('link', { name: 'Start free trial' }),
    ).toHaveAttribute('href', `${APP}/signup`);
    await expect(page.getByRole('banner').getByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      `${APP}/login`,
    );

    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'What it does' })
      .click();
    await expect(page).toHaveURL(`${SITE}/features`);
    await expect(
      page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'What it does' }),
    ).toHaveAttribute('aria-current', 'page');
    await expectAccessible(page);

    // content-security-policy comes with every page, and carries a nonce
    const res = await page.request.get(`${SITE}/features`);
    expect(res.headers()['content-security-policy']).toMatch(/script-src 'self' 'nonce-[^']+'/);
    expect(res.headers()['x-frame-options']).toBe('DENY');
  });

  test('pricing shows the live plans in naira, monthly and yearly, and each plan leads to sign-up', async ({
    page,
  }) => {
    const plans = (await (await page.request.get(`${API}/billing/plans`)).json()) as {
      plans: Array<{ key: string; name: string; monthlyPrice: string; yearlyPrice: string }>;
    };
    expect(plans.plans.length).toBeGreaterThan(0);
    await page.goto(`${SITE}/pricing`);
    await expect(page.getByRole('heading', { level: 1, name: 'Pricing' })).toBeVisible();
    // A free plan reads "Free forever"; the prices are checked on the first paid plan.
    const free = plans.plans.find((p) => BigInt(p.monthlyPrice) === 0n);
    if (free)
      await expect(page.getByRole('article', { name: free.name, exact: true })).toContainText(
        'Free forever',
      );
    const first = plans.plans.find((p) => BigInt(p.monthlyPrice) > 0n)!;
    const card = page.getByRole('article', { name: first.name, exact: true });
    const naira = (kobo: string) =>
      `₦${(BigInt(kobo) / 100n).toLocaleString('en-NG')}.${String(BigInt(kobo) % 100n).padStart(2, '0')}`;
    await expect(card).toContainText(naira(first.monthlyPrice));
    await expect(card).toContainText('a month');
    await page.getByRole('button', { name: 'Yearly' }).click();
    await expect(card).toContainText(naira(first.yearlyPrice));
    await expect(card).toContainText('a year');
    await expect(card.getByRole('link', { name: 'Start free trial' })).toHaveAttribute(
      'href',
      `${APP}/signup?plan=${first.key}`,
    );
    await expect(page.getByRole('article')).toHaveCount(plans.plans.length);
    await expectAccessible(page);
  });

  test('a demo request is sent to the API, with the form refusing bad input first', async ({
    page,
  }) => {
    await page.goto(`${SITE}/contact`);
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByText('Please tell us your name.')).toBeVisible();
    await expect(page.getByText('Enter an email address we can reply to.')).toBeVisible();
    await expectAccessible(page);

    await page.getByLabel('Your name').fill('Aisha Bello');
    await page.getByLabel('Email').fill(`aisha.${Date.now()}@example.ng`);
    await page.getByLabel('Business').fill('Bello Fabrics');
    const sent = page.waitForResponse(
      (r) => r.url().endsWith('/public/enquiries') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Send' }).click();
    expect((await sent).status()).toBe(202); // allowed cross-origin from the site
    await expect(page.getByText(/Thank you. We have your message/)).toBeVisible();
  });

  test('every page fits a phone, and the sitemap and robots file exist', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    for (const p of ['', '/features', '/pricing', '/contact']) {
      await page.goto(`${SITE}${p}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectNoHorizontalScroll(page);
    }
    expect(await (await page.request.get(`${SITE}/sitemap.xml`)).text()).toContain(
      `${SITE}/pricing`,
    );
    expect(await (await page.request.get(`${SITE}/robots.txt`)).text()).toContain('Sitemap:');
    expect((await page.request.get(`${SITE}/nothing-here`)).status()).toBe(404);
  });
});

test.describe('light and dark mode on the public site', () => {
  const PAGES = ['', '/features', '/pricing', '/contact', '/nothing-here'];
  const dataTheme = (page: import('@playwright/test').Page) =>
    page.evaluate(() => document.documentElement.getAttribute('data-theme'));

  test('the toggle flips light and dark, is remembered, and is applied before the page first paints', async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ colorScheme: 'light' });
    const page = await ctx.newPage();
    await page.goto(SITE);
    const toggle = page.getByRole('button', { name: 'Dark mode' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(await dataTheme(page)).toBeNull();

    await toggle.click();
    expect(await dataTheme(page)).toBe('dark');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    // another page, and the moment the document is parsed (before React runs): already dark, so there is no flash of light
    await page.goto(`${SITE}/pricing`, { waitUntil: 'domcontentloaded' });
    expect(await dataTheme(page)).toBe('dark');
    await expect(page.getByRole('button', { name: 'Dark mode' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await page.getByRole('button', { name: 'Dark mode' }).click();
    expect(await dataTheme(page)).toBeNull();
    await page.reload({ waitUntil: 'domcontentloaded' });
    expect(await dataTheme(page)).toBeNull(); // and light is remembered too
    await ctx.close();
  });

  test('follows the device until a side is chosen, then keeps that side', async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: 'dark' });
    const page = await ctx.newPage();
    await page.goto(SITE);
    await expect(page.getByRole('button', { name: 'Dark mode' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await dataTheme(page)).toBe('dark');

    await page.emulateMedia({ colorScheme: 'light' }); // the device changes while the page is open
    await expect.poll(() => dataTheme(page)).toBeNull();

    await page.getByRole('button', { name: 'Dark mode' }).click(); // choose dark on purpose
    expect(await dataTheme(page)).toBe('dark');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.emulateMedia({ colorScheme: 'light' });
    expect(await dataTheme(page)).toBe('dark'); // the device no longer decides
    await ctx.close();
  });

  for (const mode of ['light', 'dark'] as const) {
    test(`every page passes the accessibility scan in ${mode} mode, and fits a phone`, async ({
      browser,
    }) => {
      // New styles must work in both modes: a colour that is fine on white can be unreadable on the dark page.
      const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
      const page = await ctx.newPage();
      await page.addInitScript((m) => localStorage.setItem('theme', m), mode);
      for (const p of PAGES) {
        await page.goto(`${SITE}${p}`);
        await expect(page.getByRole('button', { name: 'Dark mode' })).toBeVisible();
        expect(await dataTheme(page)).toBe(mode === 'dark' ? 'dark' : null);
        await expectAccessible(page);
        await expectNoHorizontalScroll(page);
      }
      await ctx.close();
    });
  }
});

// FEAT-05 follow-up: the published API documentation
test('the developer page explains the API and links to a valid OpenAPI description [FEAT-05]', async ({
  page,
  request,
}) => {
  await page.goto(`${SITE}/developers`);
  await expect(
    page.getByRole('heading', { name: 'Connect your own systems', exact: true, level: 1 }),
  ).toBeVisible();
  for (const h of ['Quick start', 'Endpoints', 'Webhooks', 'Errors and limits'])
    await expect(page.getByRole('heading', { name: h, level: 2, exact: true })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Endpoints' }).getByText('/invoices/{id}/issue'),
  ).toBeVisible();
  await expect(page.getByText('Node.js', { exact: true })).toBeVisible();
  const spec = page.getByRole('link', { name: 'OpenAPI description' }).first();
  const href = await spec.getAttribute('href');
  expect(href).toMatch(/\/v1\/openapi\.json$/);
  const doc = await request.get(href!);
  expect(doc.ok()).toBe(true);
  expect((await doc.json()).openapi).toBe('3.1.0');
  await expect(
    page.getByRole('contentinfo').getByRole('link', { name: 'API for developers' }),
  ).toBeVisible();
  await expectAccessible(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalScroll(page);
});
