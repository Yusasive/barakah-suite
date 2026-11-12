import { execFileSync } from 'node:child_process';
import { expect, type Page, test } from '@playwright/test';
import { expectAccessible, expectNoHorizontalScroll, signUpAndLogIn, totp } from './helpers';

const ADMIN = 'http://localhost:3103';

/** Creates a staff account with the real command, run against the end-to-end database. It prints the password and secret once. */
function createStaff(email: string, name = 'Sade Platform') {
  const out = execFileSync(
    'pnpm',
    ['--filter', '@barakah/api', 'platform:create-staff', '--email', email, '--name', name],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        DATABASE_APP_URL: 'postgres://barakah_app:app_dev@localhost:5440/barakah_e2e',
        DATABASE_PLATFORM_URL:
          'postgres://barakah_platform:platform_dev@localhost:5440/barakah_e2e',
        JWT_SECRET: 'e2e-only-secret-e2e-only-secret-0123456789',
        TOTP_ENC_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
      },
    },
  );
  const password = /Password:\s+(\S+)/.exec(out)?.[1];
  const secret = /Authenticator secret:\s+(\S+)/.exec(out)?.[1];
  if (!password || !secret) throw new Error(`The staff command printed no credentials:\n${out}`);
  return { email, password, secret };
}
let n = 0;
const staffEmail = () => `staff.${Date.now()}.${++n}@barakah.test`;

async function signIn(page: Page, s: { email: string; password: string; secret: string }) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill(s.email);
  await page.getByLabel('Password').fill(s.password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Two-step check' })).toBeVisible();
  await page.getByLabel('Code').fill(totp(s.secret));
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(
    page.getByRole('heading', { name: /^Good (morning|afternoon|evening),/ }),
  ).toBeVisible();
}

test.describe('the admin console shell', () => {
  test('staff sign in with a password and an authenticator code, see the console, stay signed in on reload, and sign out', async ({
    page,
  }) => {
    const s = createStaff(staffEmail());
    await signIn(page, s);
    await expect(page).toHaveURL(`${ADMIN}/overview`);
    await expect(page.getByText('Sade Platform').first()).toBeVisible();
    await expect(page.getByText('Super admin').first()).toBeVisible();
    await expect(page.getByText('Businesses', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible();
    await expect(page.getByText('Subscription revenue this month')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'New businesses' })).toBeVisible();
    await expectAccessible(page);

    // a reload brings the session back through the renewal cookie
    await page.reload();
    await expect(
      page.getByRole('heading', { name: /^Good (morning|afternoon|evening),/ }),
    ).toBeVisible();

    // sections that arrive in Milestone 5 are present, honest about it, and change nothing
    await page
      .getByRole('complementary', { name: 'Console navigation' })
      .getByRole('link', { name: /^Plans and pricing/ })
      .click();
    await expect(page.getByRole('heading', { name: 'Plans and pricing' })).toBeVisible();
    await expect(page.getByText('Arrives in Milestone 5', { exact: true })).toBeVisible();
    await page.goto(`${ADMIN}/not-a-section`);
    await expect(page.getByText(/could not be found|404/i).first()).toBeVisible();

    await page.goto(`${ADMIN}/overview`);
    await page.getByRole('button', { name: /Account menu/ }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(`${ADMIN}/login`);
    await page.goto(`${ADMIN}/overview`);
    await expect(page).toHaveURL(`${ADMIN}/login`); // signed out means signed out
  });

  test('a wrong password and a wrong code are refused in words, and nothing is signed in', async ({
    page,
  }) => {
    const s = createStaff(staffEmail());
    await page.goto(`${ADMIN}/login`);
    await page.getByLabel('Email').fill(s.email);
    await page.getByLabel('Password').fill('Wrong-Password-9');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('That e-mail and password do not match')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();

    await page.getByLabel('Password').fill(s.password);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Code').fill('000000');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByText(/not right, or has already been used/)).toBeVisible();
    await expect(page).toHaveURL(`${ADMIN}/login`);
  });

  test("a business owner's login does not open the console, and a staff login does not open a business", async ({
    page,
    browser,
  }) => {
    const owner = await signUpAndLogIn(page, { business: 'Separate Co', owner: 'Seun Separate' });
    const other = await browser.newContext();
    const p2 = await other.newPage();
    await p2.goto(`${ADMIN}/login`);
    await p2.getByLabel('Email').fill(owner);
    await p2.getByLabel('Password').fill('Harmattan-wind-2026');
    await p2.getByRole('button', { name: 'Continue' }).click();
    await expect(p2.getByText('That e-mail and password do not match')).toBeVisible();

    // and the other way: staff credentials are not a business login
    const s = createStaff(staffEmail());
    await p2.goto('http://localhost:3101/login');
    await p2.getByLabel('Email').fill(s.email);
    await p2.getByLabel('Password').fill(s.password);
    await p2.getByRole('button', { name: 'Log in' }).click();
    await expect(p2.getByText(/E-mail or password is not correct/).first()).toBeVisible();
    await other.close();
  });

  test('on the code step a person can go back to change the e-mail, and the password is not kept', async ({
    page,
  }) => {
    const s = createStaff(staffEmail());
    await page.goto(`${ADMIN}/login`);
    await expect(page.getByText('Mtech staff only')).toBeVisible();
    await page.getByLabel('Email').fill(s.email);
    await page.getByLabel('Password').fill(s.password);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Two-step check' })).toBeVisible();
    await expect(page.getByText(s.email)).toBeVisible(); // shown, so a wrong address is noticed
    await page.getByRole('button', { name: 'Not you?' }).click();
    await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();
    await expect(page.getByLabel('Password')).toHaveValue('');
  });

  test('a person who has not signed in is sent to the sign-in page', async ({ page }) => {
    await page.goto(`${ADMIN}/overview`);
    await expect(page).toHaveURL(`${ADMIN}/login`);
    await page.goto(`${ADMIN}/companies`);
    await expect(page).toHaveURL(`${ADMIN}/login`);
  });

  test('the console fits a phone and passes the accessibility scan', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${ADMIN}/login`);
    await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectAccessible(page);
    const s = createStaff(staffEmail());
    await signIn(page, s);
    await expectNoHorizontalScroll(page);
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(
      page
        .getByRole('complementary', { name: 'Console navigation' })
        .getByRole('link', { name: /^Audit log/ }),
    ).toBeVisible();
  });

  test('staff are warned, then signed out, after a stretch with no activity', async ({ page }) => {
    const s = createStaff(staffEmail());
    await signIn(page, s);
    // the e2e console is built with a 14 second limit and a 7 second warning
    await expect(page.getByText(/You will be signed out in \d+ seconds?/)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page).toHaveURL(`${ADMIN}/login`, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();
  });

  test('staff work the requests from the site, find a business, and a super admin reads what staff did', async ({
    page,
    request,
  }) => {
    const s = createStaff(staffEmail());
    const who = `Lead${Date.now()}`;
    const sent = await request.post('http://localhost:3100/public/enquiries', {
      data: {
        kind: 'demo',
        name: who,
        email: `${who.toLowerCase()}@example.test`,
        business: 'Zainab Fabrics',
        phone: '0803 123 4567',
        message: 'We would like to see invoicing and banking.',
      },
    });
    expect(sent.ok()).toBeTruthy();

    // a business to find, made through the real sign-up
    const bizPage = await page.context().newPage();
    await signUpAndLogIn(bizPage, { business: `Findable Traders ${who}` });
    await bizPage.close();

    await signIn(page, s);
    const nav = page.getByRole('complementary', { name: 'Console navigation' });

    await nav.getByRole('link', { name: /^Requests/ }).click();
    await page.getByLabel('Search').fill(who);
    await expect(page.getByText('We would like to see invoicing and banking.')).toBeVisible();
    await expect(
      page.getByRole('link', { name: `${who.toLowerCase()}@example.test` }),
    ).toBeVisible();
    await page.getByRole('button', { name: `Mark as dealt with: request from ${who}` }).click();
    await expect(
      page.getByText('Nothing is waiting').or(page.getByText('No request matches')),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Dealt with' }).click();
    await expect(page.getByText(/Dealt with .* by Sade Platform/)).toBeVisible();
    await page.getByRole('button', { name: `Reopen: request from ${who}` }).click();
    await expect(page.getByText('No request matches')).toBeVisible();

    await nav.getByRole('link', { name: /^Companies/ }).click();
    await page.getByLabel('Search').fill(`Findable Traders ${who}`);
    await expect(
      page.getByRole('cell', { name: new RegExp(`Findable Traders ${who}`) }),
    ).toBeVisible();
    await page.getByLabel('Search').fill('no-such-business-anywhere');
    await expect(page.getByText('No business matches')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectAccessible(page);

    await nav.getByRole('link', { name: /^Audit log/ }).click();
    await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
    await expect(page.getByText(/signed in/i).first()).toBeVisible();
    await expect(page.getByText(/dealt with|reopened/i).first()).toBeVisible();
    await expectAccessible(page);
  });
});
