import { expect, test } from '@playwright/test';
import {
  API,
  expectAccessible,
  expectNoHorizontalScroll,
  latestMail,
  logIn,
  PASSWORD,
  signUpAndLogIn,
  uniqueEmail,
} from './helpers';

/** Invites someone into the owner's company through the API, as an owner's browser would. */
async function invite(
  page: import('@playwright/test').Page,
  ownerEmail: string,
  roleKey: string,
  inviteeEmail: string,
) {
  const login = await page.request.post(`${API}/auth/login`, {
    data: { email: ownerEmail, password: PASSWORD },
  });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const auth = { authorization: `Bearer ${accessToken}` };
  const roles = (await (await page.request.get(`${API}/org/roles`, { headers: auth })).json()) as {
    roles: Array<{ id: string; key: string }>;
  };
  const role = roles.roles.find((r) => r.key === roleKey)!;
  const res = await page.request.post(`${API}/org/invitations`, {
    headers: auth,
    data: { email: inviteeEmail, roleId: role.id },
  });
  expect(res.status()).toBe(201);
}

test.describe('what people are offered depends on what they may do', () => {
  test('a read-only colleague sees the books but is not offered to change them, and cannot get there by address', async ({
    page,
  }) => {
    const owner = await signUpAndLogIn(page, { business: 'Noor Pharmacy', owner: 'Noor Ali' });
    const colleague = uniqueEmail('viewer');
    await invite(page, owner, 'read_only', colleague);

    const mail = await latestMail('invitation', colleague);
    await page.context().clearCookies();
    await page.goto(`/accept-invitation?token=${mail.token}`);
    await page.getByLabel('Your name').fill('Bala Garba');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(page).toHaveURL(/login/);
    await logIn(page, colleague);

    await expect(page.getByRole('heading', { name: 'Welcome, Bala' })).toBeVisible();
    await expect(page.getByText('Read-only')).toBeVisible(); // the role is named in the top bar
    await expect(page.getByRole('link', { name: 'New invoice' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Accounting' }).click();
    await expect(page.getByRole('heading', { name: 'Sales invoices' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New invoice' })).toHaveCount(0);

    // asking for the form directly is refused politely, and the API would refuse too
    await page.goto('/accounting/invoices/new');
    await expect(page.getByText('You do not have permission to create invoices')).toBeVisible();
  });

  test('a person who has not signed in is sent to log in and brought back afterwards', async ({
    page,
  }) => {
    const email = await signUpAndLogIn(page);
    await page.getByRole('button', { name: 'Log out' }).click();
    await page.goto('/accounting/customers');
    await expect(page).toHaveURL(/login\?next=%2Faccounting%2Fcustomers/);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page).toHaveURL(/accounting\/customers/);
  });

  test('a login link cannot send someone to another website', async ({ page }) => {
    const email = await signUpAndLogIn(page);
    await page.getByRole('button', { name: 'Log out' }).click();
    await page.goto('/login?next=https%3A%2F%2Fevil.example%2Fsteal');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page).toHaveURL(/localhost:3101\/dashboard/);
  });
});

test.describe('layout and accessibility on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('no page scrolls sideways at 390px, and each passes the accessibility scan', async ({
    page,
  }) => {
    for (const path of ['/login', '/signup', '/forgot-password']) {
      await page.goto(path);
      await expect(page.getByRole('heading').first()).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectAccessible(page);
    }
    await signUpAndLogIn(page);
    for (const path of [
      '/dashboard',
      '/accounting/invoices',
      '/accounting/invoices/new',
      '/accounting/customers',
    ]) {
      await page.goto(path);
      await expect(page.locator('h1').first()).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${path}$`)); // still signed in: not bounced to the login page
      await expectNoHorizontalScroll(page);
      await expectAccessible(page);
    }
    // the menu button opens the sidebar, and a link in it closes it again
    await page.goto('/dashboard');
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('link', { name: 'Accounting' })).toBeVisible();
    await page.getByRole('link', { name: 'Accounting' }).click();
    await expect(page).toHaveURL(/accounting\/invoices/);
  });

  test('screens for review: written to a folder, not asserted', async ({ page }) => {
    test.skip(!process.env.SHOTS, 'only when SHOTS=1');
    await signUpAndLogIn(page);
    for (const [name, path] of [
      ['dashboard', '/dashboard'],
      ['invoices', '/accounting/invoices'],
      ['invoice-new', '/accounting/invoices/new'],
    ] as const) {
      await page.goto(path);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `e2e/.tmp/shots/mobile-${name}.png`, fullPage: true });
    }
  });
});

test('desktop screens for review', async ({ page }) => {
  test.skip(!process.env.SHOTS, 'only when SHOTS=1');
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.goto('/login');
  await page.screenshot({ path: 'e2e/.tmp/shots/login.png' });
  await page.goto('/signup');
  await page.screenshot({ path: 'e2e/.tmp/shots/signup.png' });
  await signUpAndLogIn(page);
  await page.getByRole('link', { name: 'New invoice' }).click();
  await page.getByLabel('Description, line 1').fill('Consulting');
  await page.getByLabel('Price, line 1').fill('10,000.00');
  await page.screenshot({ path: 'e2e/.tmp/shots/invoice-new.png', fullPage: true });
  await page.goto('/dashboard');
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'e2e/.tmp/shots/dashboard-empty.png', fullPage: true });
});
