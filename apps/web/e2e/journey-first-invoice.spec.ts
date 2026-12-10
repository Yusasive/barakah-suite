import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  expectAccessible,
  latestMail,
  logIn,
  PASSWORD,
  signUpAndLogIn,
  uniqueEmail,
  logOut,
} from './helpers';

test.describe('journey 1: from sign-up to a paid, shared invoice', () => {
  test('the whole journey', async ({ page, browser }) => {
    await signUpAndLogIn(page);
    await expect(page).toHaveURL(/dashboard/);
    await expect(page.getByRole('heading', { name: 'Welcome, Amina' })).toBeVisible();
    await expect(page.getByText('free trial with 14 days left')).toBeVisible();
    await expect(page.getByText('No invoices yet')).toBeVisible();
    await expectAccessible(page);

    // a customer, and the duplicate warning
    // wait for each page before reaching for the next link: on a slow runner the dashboard is still showing, and its
    // Receivables card ("owed to you by customers") would answer to a loose 'Customers'
    await page.getByRole('link', { name: 'Accounting', exact: true }).click();
    await expect(page).toHaveURL(/\/accounting\/invoices/);
    await page.getByRole('link', { name: 'Customers', exact: true }).click();
    await expect(page).toHaveURL(/\/accounting\/customers/);
    await page.getByRole('button', { name: 'Add customer' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Kano Grain Co.');
    await page.getByLabel('Phone').fill('0803 111 2222');
    await page.getByRole('button', { name: 'Add customer' }).last().click();
    await expect(page.getByRole('cell', { name: 'Kano Grain Co.' })).toBeVisible();
    await page.getByRole('button', { name: 'Add customer' }).first().click();
    await page.getByLabel('Name', { exact: true }).fill('Other Name');
    await page.getByLabel('Phone').fill('+234 803 111 2222'); // the same number, written differently
    await page.getByRole('button', { name: 'Add customer' }).last().click();
    await expect(page.getByText('A similar customer already exists')).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();

    // the invoice: totals appear as typed, from the same arithmetic the ledger uses
    await page.getByRole('link', { name: 'Invoices' }).click();
    await page.getByRole('link', { name: 'New invoice' }).click();
    await page.getByLabel('Customer').selectOption({ label: 'Kano Grain Co.' });
    await page.getByLabel('Description, line 1').fill('Consulting');
    await page.getByLabel('Quantity, line 1').fill('2');
    await page.getByLabel('Price, line 1').fill('10,000.00');
    await expect(page.getByText('₦21,500.00').first()).toBeVisible(); // 20,000.00 + 7.5% VAT
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Save and issue' }).click();

    await expect(page.getByRole('heading', { name: 'Invoice INV-00001' })).toBeVisible();
    await expect(page.getByText('Approved', { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId('balance-due')).toHaveText('₦21,500.00');

    // payment
    await page.getByRole('button', { name: 'Record payment' }).first().click();
    await page.getByRole('button', { name: 'Record payment' }).last().click();
    await expect(page.getByText('Paid', { exact: true })).toBeVisible();
    await expect(page.getByTestId('balance-due')).toHaveText('₦0.00');

    // the PDF
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download PDF' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('INVOICE-INV-00001.pdf');
    const path = await download.path();
    expect(readFileSync(path!).subarray(0, 5).toString()).toBe('%PDF-');

    // the share link opens for a stranger with no account
    await page.getByRole('button', { name: 'Create share link' }).click();
    const link = await page.getByLabel('Share link').inputValue();
    const stranger = await (await browser.newContext()).newPage();
    await stranger
      .goto(link.replace(/^https?:\/\/[^/]+/, ''), { waitUntil: 'domcontentloaded' })
      .catch(() => undefined);
    await stranger.goto(`http://localhost:3101${new URL(link).pathname}`);
    await expect(stranger.getByRole('heading', { name: 'Invoice INV-00001' })).toBeVisible();
    await expect(stranger.getByTestId('public-balance')).toHaveText('₦0.00');
    await expect(stranger.getByRole('link', { name: 'Download PDF' })).toBeVisible();
    await expect(stranger.locator('nav')).toHaveCount(0); // nothing from the app around it
    expect(await stranger.evaluate(() => document.referrer)).toBe('');
    await expectAccessible(stranger);

    // dashboard now has figures
    await page.getByRole('link', { name: 'Dashboard' }).click();
    await expect(page.getByRole('cell', { name: 'INV-00001' })).toBeVisible();

    // log out, and the app is closed again
    await logOut(page);
    await expect(page).toHaveURL(/login/);
    await page.goto('/accounting/invoices');
    await expect(page).toHaveURL(/login\?next=/);
  });

  test('a wrong password is refused with words, and an unconfirmed e-mail can be sent the link again', async ({
    page,
  }) => {
    const email = uniqueEmail('new');
    await page.goto('/signup');
    await page.getByLabel('Business name').fill('Zainab Textiles');
    await page.getByLabel('Your name').fill('Zainab Musa');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Phone').fill('08031112222');
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create my account' }).click();
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();

    await logIn(page, email);
    await expect(page.getByText('Confirm your e-mail first')).toBeVisible();
    await page.getByRole('button', { name: 'Send the link again' }).click();
    await expect(page.getByText('a new link is on its way')).toBeVisible();

    const mail = await latestMail('verify_email', email);
    await page.goto(`/verify-email?token=${mail.token}`);
    await expect(page.getByText('Your e-mail is confirmed')).toBeVisible();
    await logIn(page, email, 'Not-the-password-1');
    await expect(page.getByRole('alert').first()).toContainText(
      'E-mail or password is not correct',
    );
    await logIn(page, email);
    await expect(page).toHaveURL(/dashboard/);
  });

  test('a weak password is explained, and nothing is created', async ({ page }) => {
    await page.goto('/signup');
    await page.getByLabel('Business name').fill('Weak Co');
    await page.getByLabel('Your name').fill('Weak Owner');
    await page.getByLabel('Email').fill(uniqueEmail('weak'));
    await page.getByLabel('Phone').fill('08031112222');
    await page.getByLabel('Password').fill('short1');
    await page.getByRole('button', { name: 'Create my account' }).click();
    await expect(page.getByText('Use at least 10 characters.')).toBeVisible();
    await expect(page).toHaveURL(/signup/);
  });
});
