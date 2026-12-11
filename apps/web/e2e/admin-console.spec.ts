import { execFileSync } from 'node:child_process';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectAccessible, expectNoHorizontalScroll, signUpAndLogIn, totp } from './helpers';

const ADMIN = 'http://localhost:3103';

function createStaff(email: string, name = 'Sade Platform', role?: string) {
  const out = execFileSync(
    'pnpm',
    [
      '--filter',
      '@barakah/api',
      'platform:create-staff',
      '--email',
      email,
      '--name',
      name,
      ...(role ? ['--role', role] : []),
    ],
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
/** A table row's actions sit behind its three-dot button: open it and press the action. */
async function rowAction(page: Page, row: Locator, action: string) {
  await row.getByRole('button', { name: /^Actions:/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: action, exact: true }).click();
}

/** Whether a row offers an action: open its menu, look, close it again. */
async function expectRowAction(page: Page, row: Locator, action: string) {
  await row.getByRole('button', { name: /^Actions:/ }).click();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: action, exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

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

    await page
      .getByRole('complementary', { name: 'Console navigation' })
      .getByRole('link', { name: /^Plans and pricing/ })
      .click();
    await expect(page.getByRole('heading', { name: 'Plans and pricing' })).toBeVisible();
    // the plan's own card; the summary above may also name it as the most popular plan
    await expect(page.getByRole('heading', { name: 'Growth Standard', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New plan' })).toBeVisible();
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

    await nav.getByRole('link', { name: /^Demo requests/ }).click();
    await page.getByLabel('Search', { exact: true }).fill(who);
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
    await page.getByLabel('Search', { exact: true }).fill(`Findable Traders ${who}`);
    await expect(page.getByRole('link', { name: `Findable Traders ${who}` })).toBeVisible();
    await page.getByLabel('Search', { exact: true }).fill('no-such-business-anywhere');
    await expect(page.getByText('No business matches')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectAccessible(page);

    await nav.getByRole('link', { name: /^Audit log/ }).click();
    await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
    await expect(page.getByText(/signed in/i).first()).toBeVisible();
    await expect(page.getByRole('cell', { name: /dealt with|reopened/i }).first()).toBeVisible();
    await expectAccessible(page);
  });
});

// FEAT-07: revenue trend, churn, trial conversion and module usage
test('staff who may read finance open Analytics, which fits a phone and passes the accessibility scan [FEAT-07]', async ({
  page,
}) => {
  await signUpAndLogIn(page); // at least one business on a trial
  const s = createStaff(staffEmail(), 'Ada Analytics');
  await signIn(page, s);
  await page.goto(`${ADMIN}/analytics`);
  await expect(
    page.getByRole('heading', { name: 'Analytics', exact: true, level: 1 }),
  ).toBeVisible();
  for (const h of [
    'Monthly recurring revenue',
    'Trial to paid, by sign-up month',
    'Churn',
    'Module usage & server storage',
  ])
    await expect(page.getByRole('heading', { name: h, level: 2, exact: true })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Module usage' }).getByRole('cell', { name: 'Accounting' }),
  ).toBeVisible();
  await page.getByLabel('Period').selectOption('6');
  await expect(page.getByRole('region', { name: 'Trial conversion' }).getByRole('row')).toHaveCount(
    7,
  );
  await expectAccessible(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalScroll(page);
});

// OPS-02: an error reported from a browser is grouped, shown with what happened, and can be resolved
test('staff see a reported error in System health, open it, and mark it resolved [OPS-02]', async ({
  page,
  request,
}) => {
  const message = `Cannot read properties of undefined (reading 'lines') ${Date.now()}`;
  const sent = await request.post('http://localhost:3100/monitoring/client-errors', {
    data: {
      app: 'web',
      name: 'TypeError',
      message,
      stack: `TypeError: ${message}\n    at InvoiceLines (http://localhost:3101/_next/static/chunks/app/page-abc.js:1:2)`,
      url: 'http://localhost:3101/accounting/invoices/new',
    },
  });
  expect(sent.status()).toBe(204);

  const s = createStaff(staffEmail(), 'Ola Operations');
  await signIn(page, s);
  await page.goto(`${ADMIN}/monitoring`);
  await expect(
    page.getByRole('heading', { name: 'System health', exact: true, level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Errors by hour', exact: true })).toBeVisible();
  await page.getByLabel('Search', { exact: true }).fill(message.slice(-13));
  await page.getByLabel('Search', { exact: true }).press('Enter');
  const row = page
    .getByRole('region', { name: 'Errors' })
    .getByRole('row', { name: new RegExp(message.slice(-13)) });
  await expect(row).toBeVisible();
  await expect(row.getByText('Business app')).toBeVisible();
  await row.getByRole('button', { name: 'TypeError' }).click();

  const drawer = page.getByRole('dialog', { name: 'TypeError' });
  await expect(drawer.getByText('Latest occurrences')).toBeVisible();
  await expect(drawer.getByText('/accounting/invoices/new').first()).toBeVisible();
  await expectAccessible(page);
  await drawer.getByRole('button', { name: 'Mark resolved' }).click();
  await expect(page.getByText('Marked as resolved')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: /Resolved/ }).click();
  await expect(
    page
      .getByRole('region', { name: 'Errors' })
      .getByRole('row', { name: new RegExp(message.slice(-13)) }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalScroll(page);
});

// ADM-07: the Funding page split into one component per tab; each tab loads and works on its own
test('every Funding tab opens and its main action works after the split [ADM-07]', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const s = createStaff(staffEmail(), 'Fola Funding');
  await signIn(page, s);
  await page.goto(`${ADMIN}/funding`);
  await expect(
    page.getByRole('heading', { name: 'Funding & AFCR Compliance', exact: true }),
  ).toBeVisible();
  const tab = (name: string) => page.getByRole('tab', { name }).click();
  const noError = () =>
    expect(page.getByText('Your role cannot access the Funding console.')).toHaveCount(0);

  await expect(page.getByRole('button', { name: '8-Product Review Queue' })).toBeVisible();

  // partners: add one, then switch it off
  const code = `P${Date.now().toString().slice(-6)}`;
  await tab('Partners');
  await expect(
    page.getByRole('heading', { name: 'Partner Financial Institutions', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Add partner institution' }).click();
  const add = page.getByRole('dialog', { name: 'Add Partner Institution' });
  await add.getByLabel('Institution name').fill(`Test Bank ${code}`);
  await add.getByLabel('Short code').fill(code);
  await add.getByRole('button', { name: 'Add partner' }).click();
  await expect(page.getByText(`Added partner Test Bank ${code}`)).toBeVisible();
  const partnerRow = page.getByRole('row', { name: new RegExp(`Test Bank ${code}`) });
  await expect(partnerRow).toBeVisible();

  // facilities: the shared facility form opens with the partner to pick
  await tab('Facilities & repayments');
  await expect(
    page.getByRole('heading', { name: 'Disbursed Facilities & Repayment Schedules', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Record partner facility' }).click();
  const fac = page.getByRole('dialog', { name: 'Record Partner-Verified Facility' });
  await expect(
    fac.getByLabel('Partner institution').getByRole('option', { name: `Test Bank ${code}` }),
  ).toHaveCount(1);
  await expect(fac.getByLabel('Facility reference')).toHaveValue(/^FAC-/);
  await fac.getByRole('button', { name: 'Cancel' }).click();
  await noError();

  await tab('AFCR disbursements');
  await expect(
    page.getByRole('heading', { name: 'Financing Applications', exact: true }),
  ).toBeVisible();
  await tab('Disputes');
  await expect(
    page.getByRole('heading', { name: 'Compliance & Repayment Disputes', exact: true }),
  ).toBeVisible();
  await tab('AFCR overrides');
  await expect(
    page.getByRole('heading', { name: 'Manual AFCR Overrides (Four-Eyes Control)', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Request manual adjustment' }).click();
  await expect(page.getByRole('dialog', { name: 'Request Manual AFCR Adjustment' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await noError();

  // investments: create a draft, sign it off, and it can be published
  const title = `Test Sukuk ${code}`;
  await tab('Investments');
  await page.getByRole('button', { name: 'Create listing' }).click();
  const inv = page.getByRole('dialog', { name: /Create Shari.ah Investment Listing/ });
  await inv.getByLabel('Title').fill(title);
  await inv.getByLabel('Issuer').fill('Test Issuer');
  await inv.getByLabel('Description').fill('A test listing');
  await inv.getByRole('button', { name: 'Create draft listing' }).click();
  await expect(page.getByText('Investment listing created as draft')).toBeVisible();
  const listing = page.getByRole('row', { name: new RegExp(title) });
  await rowAction(page, listing, 'Sign off');
  await page.getByLabel('Securities / Shariah compliance sign-off reference').fill(`SEC-${code}`);
  await page.getByRole('button', { name: 'Confirm compliance sign-off' }).click();
  await expectRowAction(page, listing, 'Publish');

  await tab('Foundations');
  await expect(
    page.getByRole('heading', { name: 'Accredited Zakah & Waqf foundations', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Requests from organisations/ })).toBeVisible();
  await noError();

  await tab('Takaful');
  await expect(page.getByRole('heading', { name: 'Takaful Providers', exact: true })).toBeVisible();
  await noError();

  // back on Partners, switching it off reloads only that tab
  await tab('Partners');
  await rowAction(page, partnerRow, 'Deactivate');
  await expectRowAction(page, partnerRow, 'Activate');
  await expectAccessible(page);
});

test('staff publish a commission rate version ahead of time, then correct it before anything uses it', async ({
  page,
}) => {
  const s = createStaff(staffEmail(), 'Rami Rates');
  await signIn(page, s);
  // partner pay is set here, and Settings points the way rather than offering a share that sets nothing
  await page.goto(`${ADMIN}/settings`);
  await expect(page.getByLabel(/Partner share/)).toHaveCount(0);
  await page.getByRole('link', { name: 'Partners, Commission Rates' }).click();
  await expect(page).toHaveURL(/\/partners\?tab=rates/);
  await expect(page.getByRole('button', { name: 'Publish new version' })).toBeVisible();

  // published for next month, in percentages
  const next = new Date(Date.now() + 40 * 86_400_000);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(next);
  const note = `Planned rates ${Date.now()}`;
  await page.getByRole('button', { name: 'Publish new version' }).click();
  const form = page.getByRole('dialog', { name: 'Publish a rate version' });
  await form.getByLabel('Starts on').fill(day);
  await form.getByLabel('Notes').fill(note);
  await form.getByRole('button', { name: 'Publish version' }).click();
  const row = page.getByRole('row', { name: new RegExp(note) });
  await expect(row.getByText('Scheduled')).toBeVisible();
  await expect(row).toContainText('10% / 5%');

  // nothing has used it, so it can be corrected; a wrong figure is caught first
  await rowAction(page, row, 'Edit');
  const edit = page.getByRole('dialog', { name: /^Edit rate version v\d+$/ });
  await edit.getByLabel('First year (%)').first().fill('120');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit.getByText('A percentage from 0 to 50.')).toBeVisible();
  await edit.getByLabel('First year (%)').first().fill('12.5');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/Rate version v\d+ updated/)).toBeVisible();
  await expect(row).toContainText('12.5% / 5%');

  // a new version can start from any existing one, with its figures filled in
  await rowAction(page, row, 'Start a new version from this');
  const copy = page.getByRole('dialog', { name: 'Publish a rate version' });
  await expect(copy.getByLabel('First year (%)').first()).toHaveValue('12.5');
  await copy.getByRole('button', { name: 'Cancel' }).click();
  await expectAccessible(page);
});

test('every role is offered when inviting staff, a role can be changed later, and staff performance explains itself', async ({
  page,
}) => {
  const s = createStaff(staffEmail(), 'Rhoda Roles');
  await signIn(page, s);
  // a role made on the Permissions page
  const key = `cs_lead_${Date.now()}`.slice(0, 40);
  const name = `Customer Service Lead ${key.slice(-6)}`;
  await page.goto(`${ADMIN}/permissions`);
  await page
    .getByRole('button', { name: /Create|New role|Add role/ })
    .first()
    .click();
  const create = page.getByRole('dialog', { name: 'Create admin role' });
  await create.getByLabel(/Role key/).fill(key);
  await create.getByLabel('Display name').fill(name);
  await create
    .getByRole('button', { name: /Create/ })
    .last()
    .click();
  await expect(page.getByText(name).first()).toBeVisible();

  await page.goto(`${ADMIN}/settings`);
  await page.getByRole('tab', { name: /Staff & roles/ }).click();
  await page.getByRole('button', { name: 'Add staff member' }).click();
  const invite = page.getByRole('dialog', { name: 'Invite platform staff member' });
  await expect(invite.getByLabel('Role').getByRole('option', { name })).toHaveCount(1);
  const email = staffEmail();
  await invite.getByLabel('Full name').fill('Ayo Agent');
  await invite.getByLabel('Work email').fill(email);
  await invite.getByLabel('Role').selectOption({ label: name });
  await invite.getByRole('button', { name: 'Send invitation' }).click();
  const row = page.getByRole('row', { name: new RegExp(email) });
  await expect(row.getByText(name)).toBeVisible();

  await rowAction(page, row, 'Change role');
  const change = page.getByRole('dialog', { name: /Change Ayo Agent's role/ });
  await change.getByLabel('New role').selectOption({ label: 'Finance' });
  await change.getByRole('button', { name: 'Change role' }).click();
  await expect(row.getByText('Finance')).toBeVisible();

  await page.goto(`${ADMIN}/staff-performance`);
  await page.getByText('How staff performance works').click();
  await expect(page.getByText('Role and team are two different things.')).toBeVisible();
});

test('a support member who answers and resolves an unassigned ticket is credited on Staff Performance', async ({
  browser,
  page,
}) => {
  test.setTimeout(150_000);
  // a business raises a ticket from its app
  const biz = await browser.newContext();
  const owner = await biz.newPage();
  const company = `Kpi Ticket Co ${Date.now()}`;
  await signUpAndLogIn(owner, { business: company, owner: 'Abdul Owner' });
  const subject = `No logos on reports ${Date.now()}`;
  await owner.goto('/support');
  await owner.getByRole('button', { name: 'New support ticket' }).click();
  const form = owner.getByRole('dialog', { name: 'New support ticket' });
  await form.getByLabel('Subject').fill(subject);
  await form.getByLabel('Details').fill('Our logo is missing on the budgeting and reports pages.');
  await form
    .getByRole('button', { name: /Submit|Send|Create/ })
    .last()
    .click();
  await expect(owner.getByText(subject)).toBeVisible();

  // a Support member, with nothing assigned to them, answers it and marks it resolved
  const agentName = `Ayo Agent ${Date.now()}`;
  const agent = createStaff(staffEmail(), agentName, 'support');
  const agentCtx = await browser.newContext();
  const ag = await agentCtx.newPage();
  await signIn(ag, agent);
  await ag.goto(`${ADMIN}/support`);
  const row = ag.getByRole('row', { name: new RegExp(subject) });
  await rowAction(ag, row, 'Open thread');
  const thread = ag.getByRole('dialog', { name: new RegExp(subject) });
  // exactly what happened to Ayuba: pick Resolved, write a reply, send it
  await thread.getByLabel('Status').selectOption('resolved');
  await thread.getByLabel('Reply or internal note').fill('Thanks, we are fixing this today.');
  await thread.getByRole('button', { name: 'Send reply and mark resolved' }).click();
  await expect(ag.getByText(/and the ticket is now resolved/)).toBeVisible();
  await expect(thread.getByText('Thanks, we are fixing this today.')).toBeVisible();
  // the picked status stays as saved, not reset to the old one
  await expect(thread.getByLabel('Status')).toHaveValue('resolved');
  await agentCtx.close();

  // the business rates how it was handled
  await owner.reload();
  await owner.getByRole('button', { name: 'Rate how we did' }).click();
  await owner.getByRole('radio', { name: '4: Good' }).click();
  await owner.getByLabel('Anything to add?').fill('Quick and clear.');
  await owner.getByRole('button', { name: 'Send rating' }).click();
  await expect(owner.getByText(/You rated this/)).toContainText('4 out of 5');
  await biz.close();

  // a super admin sees the work on Staff Performance, Customer Service
  const boss = createStaff(staffEmail(), 'Bola Boss');
  await signIn(page, boss);
  await page.goto(`${ADMIN}/staff-performance`);
  await page.getByRole('tab', { name: /Customer Service Team/ }).click();
  const mine = page.getByRole('row', { name: new RegExp(agentName) });
  await expect(mine).toContainText('1 resolved');
  await expect(mine).toContainText('0 open');
  await expect(mine).toContainText(/\d+ min|\d+(\.\d)?h/);
  await expect(mine).toContainText('4/5');

  // the company is given to the agent, and their Customers and Retention follow
  await page.goto(`${ADMIN}/companies?search=${encodeURIComponent(company)}`);
  await page.getByRole('link', { name: company, exact: true }).first().click();
  await page.getByRole('button', { name: 'Notes and follow-ups' }).click();
  await page.getByLabel('Staff owner').selectOption({ label: agentName });
  await expect(page.getByText('Saved').first()).toBeVisible();
  await page.goto(`${ADMIN}/staff-performance`);
  await page.getByRole('tab', { name: /Customer Service Team/ }).click();
  await expect(mine.getByRole('link', { name: '1' })).toBeVisible();
  await expect(mine).toContainText('100%');
  await page.screenshot({ path: 'test-results/kpi-customer-service.png', fullPage: true });

  // and is put in the Customer Service team with a target, instead of Operations
  await page.getByRole('tab', { name: /Staff Config/ }).click();
  const cfg = page.getByRole('row', { name: new RegExp(agentName) });
  await expect(cfg).toContainText('operations');
  await rowAction(page, cfg, 'Set team and KPI target');
  const target = page.getByRole('dialog', { name: new RegExp(agentName) });
  await target.getByLabel('Team').selectOption('customer_service');
  await expect(target.getByText(/Saving moves .* to customer service/)).toBeVisible();
  await target.getByLabel('Tickets resolved target').fill('40');
  await target.getByRole('button', { name: /Save/ }).click();
  await expect(page.getByText(/is now in the customer service team/)).toBeVisible();
  await expect(cfg).toContainText('customer service');
});
