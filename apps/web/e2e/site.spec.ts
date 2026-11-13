import { expect, test } from '@playwright/test';
import { API, expectAccessible, expectNoHorizontalScroll } from './helpers';

const SITE = 'http://localhost:3102';
const APP = 'http://localhost:3101';

test.describe('the public site', () => {
  test('the pages read, link to the product and pass the accessibility scan', async ({ page }) => {
    await page.goto(SITE);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Run your business');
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
    const first = plans.plans[0]!;
    const card = page.getByRole('article', { name: first.name });
    const naira = (kobo: string) => `₦${(BigInt(kobo) / 100n).toLocaleString('en-NG')}.00`;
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
