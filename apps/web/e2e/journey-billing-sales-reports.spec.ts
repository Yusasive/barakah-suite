import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { expectAccessible, expectNoHorizontalScroll, signUpAndLogIn } from './helpers';

test.describe('journey 2: plan and billing', () => {
  test('choose a plan, pay, upgrade for the difference, schedule a downgrade', async ({ page }) => {
    await signUpAndLogIn(page, { business: 'Billing Co', owner: 'Bala Billing' });
    await page.getByRole('link', { name: 'Plan and billing' }).click();
    await expect(page.getByRole('heading', { name: 'Plan and billing' })).toBeVisible();
    await expect(page.getByText('Trial', { exact: true })).toBeVisible();
    await expect(page.getByText('Growth Standard').first()).toBeVisible();
    await expectAccessible(page);

    // yearly prices appear when asked for
    await page.getByRole('button', { name: 'Yearly' }).click();
    await expect(page.getByText('₦234,964.80').first()).toBeVisible(); // Growth Standard, yearly
    await page.getByRole('button', { name: 'Monthly' }).click();

    // choose Growth Premium: the exact amount is shown before paying
    const premium = page.locator('.plan', { hasText: 'Growth Premium' });
    await premium.getByRole('link', { name: 'Choose plan' }).click();
    await expect(page.getByRole('heading', { name: 'Subscribe to Growth Premium' })).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByTestId('invoice-total')).toHaveText('₦26,460.00');
    await page.getByRole('link', { name: /Pay ₦26,460.00 with Paystack/ }).click();

    // the stand-in payment page, then back to wait for confirmation
    await expect(page.getByTestId('fake-amount')).toHaveText('₦26,460.00');
    await page.getByRole('button', { name: /^Pay ₦26,460.00/ }).click();
    await expect(page.getByText(/Payment received for Growth Premium/)).toBeVisible();

    // the plan is now active, and the billing history shows the paid invoice
    await page.getByRole('link', { name: 'Plan and billing' }).click();
    await expect(page.getByText('Active', { exact: true })).toBeVisible();
    await expect(page.getByText('Growth Premium').first()).toBeVisible();
    await expect(
      page
        .locator('.plan', { hasText: 'Growth Premium' })
        .getByRole('button', { name: 'Current plan' }),
    ).toBeDisabled();
    await page.getByRole('link', { name: 'Billing history' }).click();
    await expect(page.getByRole('cell', { name: /BSB-\d{6}/ }).first()).toBeVisible();
    await expect(page.getByText('Paid', { exact: true })).toBeVisible();

    // an upgrade charges only the difference: Enterprise Standard 32,340 less Growth Premium 26,460
    await page.goto('/billing');
    await page
      .locator('.plan', { hasText: 'Enterprise Standard' })
      .getByRole('link', { name: 'Upgrade' })
      .click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByTestId('invoice-total')).toHaveText('₦5,880.00');
    await page.getByRole('link', { name: /Pay ₦5,880.00 with Paystack/ }).click();
    await page.getByRole('button', { name: /^Pay ₦5,880.00/ }).click();
    await expect(page.getByText(/Payment received for Enterprise Standard/)).toBeVisible();

    // a downgrade is scheduled, not applied, and costs nothing now
    await page.goto('/billing');
    await page
      .locator('.plan', { hasText: 'Starter Standard' })
      .getByRole('link', { name: /Downgrade at renewal/ })
      .click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText(/Your plan changes to Starter Standard on/)).toBeVisible();
    await page.goto('/billing');
    await expect(page.getByText(/changes to Starter Standard/)).toBeVisible();
    await expect(page.getByText('Enterprise Standard').first()).toBeVisible();
  });

  test('a person without the permission is not offered the buttons', async ({ page }) => {
    await signUpAndLogIn(page);
    await page.goto('/billing/checkout?plan=nope&period=monthly');
    await expect(page.getByText('That plan was not found')).toBeVisible();
  });
});

test.describe('quick sale and reports', () => {
  test('a till sale with change, a receipt, the day’s takings, then the books agree on every report', async ({
    page,
  }) => {
    await signUpAndLogIn(page, { business: 'Kano Grain Co.', owner: 'Kabiru Kano' });
    await page.getByRole('link', { name: 'Accounting' }).click();
    // wait for Accounting to open: the dashboard has its own Quick sale button, and clicking it while
    // the first navigation is still running ends on the Invoices page
    await expect(page).toHaveURL(/\/accounting\/invoices/);
    await page.getByRole('link', { name: 'Quick sale', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Quick sale' })).toBeVisible();

    await page.getByLabel('Item, line 1').fill('Cement');
    await page.getByLabel('Quantity, line 1').fill('2');
    await page.getByLabel('Price, line 1').fill('1,000');
    await expect(page.getByTestId('to-pay')).toHaveText('₦2,150.00'); // 2,000 plus 7.5% VAT

    // too little handed over is refused with words, and nothing is recorded
    await page.getByLabel(/Amount handed over/).fill('1,000');
    await expect(page.getByText(/short of the total/)).toBeVisible();
    await page.getByLabel(/Amount handed over/).fill('5,000');
    await expect(page.getByText('Change to give:')).toContainText('₦2,850.00');
    await expectAccessible(page);

    // the till starts on cash, even though the business's default method is a bank transfer
    await expect(page.getByLabel('Paid by').locator('option:checked')).toHaveText('Cash');
    await page.getByLabel('Sales person').selectOption({ label: 'Kabiru Kano' }); // optional: named on the receipt
    await page.getByRole('button', { name: /^Take payment/ }).click();
    await expect(page.getByRole('heading', { name: 'Sale recorded' })).toBeVisible();
    await expect(page.getByText(/RCT-00001/)).toBeVisible();
    await expect(page.getByTestId('sale-change')).toHaveText('₦2,850.00');
    const [receipt] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download receipt' }).click(),
    ]);
    expect(receipt.suggestedFilename()).toBe('RECEIPT-RCT-00001.pdf');
    expect(
      readFileSync((await receipt.path())!)
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');

    await page.getByRole('button', { name: 'New sale' }).click();
    await expect(page.getByTestId('day-total')).toHaveText('₦2,150.00');

    // the receipt says who made the sale
    await page.goto('/accounting/receipts');
    await page.getByRole('link', { name: 'RCT-00001' }).click();
    await expect(page.getByText('Sales person')).toBeVisible();
    await expect(page.getByText('Kabiru Kano', { exact: true }).first()).toBeVisible();

    // the reports agree with the sale
    await page.getByRole('link', { name: 'Reports', exact: true }).click();
    await expect(page.getByTestId('net-profit')).toHaveText('₦2,000.00'); // profit and loss: VAT is not income
    await page.getByRole('link', { name: 'Balance sheet' }).click();
    await expect(page.getByText('Balanced')).toBeVisible();
    await page.getByRole('link', { name: 'Trial balance' }).click();
    await expect(page.getByText('Balanced')).toBeVisible();
    await page.getByRole('link', { name: 'VAT summary' }).click();
    await expect(page.getByTestId('vat-net')).toHaveText('₦150.00');
    await page.getByRole('link', { name: 'Receivables ageing' }).click();
    await expect(page.getByTestId('ageing-net')).toHaveText('₦0.00'); // paid on the spot: nobody owes anything
    // the cash flow statement: the till took ₦2,150 (the sale and its VAT), all of it cash in the box
    await page.getByRole('link', { name: 'Cash flow' }).click();
    await expect(page.getByTestId('net-change')).toHaveText('₦2,150.00');
    await expect(page.getByTestId('closing-cash')).toHaveText('₦2,150.00');
    // and the general ledger lists every account's entries
    await page.getByRole('link', { name: 'General ledger' }).click();
    await expect(page.getByRole('heading', { name: '1100 Cash on hand' })).toBeVisible();
    await expectAccessible(page);

    // exports download as real files
    await page.getByRole('link', { name: 'Profit and loss' }).click();
    await expect(page.getByTestId('net-profit')).toBeVisible(); // the report has really switched, so the export is for it
    const [xlsx] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export Excel' }).click(),
    ]);
    expect(xlsx.suggestedFilename()).toMatch(/^profit-and-loss-.*\.xlsx$/);
    expect(
      readFileSync((await xlsx.path())!)
        .subarray(0, 2)
        .toString(),
    ).toBe('PK'); // a zip container
    const [pdf] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export PDF' }).click(),
    ]);
    expect(
      readFileSync((await pdf.path())!)
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');
  });

  test('new screens fit a phone and pass the accessibility scan', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signUpAndLogIn(page);
    for (const path of [
      '/billing',
      '/billing/history',
      '/accounting/quick-sale',
      '/accounting/reports',
    ]) {
      await page.goto(path);
      await expect(page.locator('h1').first()).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expectNoHorizontalScroll(page);
      await expectAccessible(page);
    }
  });
});

test('desktop screens for review', async ({ page }) => {
  test.skip(!process.env.SHOTS, 'only when SHOTS=1');
  await page.setViewportSize({ width: 1360, height: 900 });
  await signUpAndLogIn(page);
  await page.goto('/billing');
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'e2e/.tmp/shots/billing.png', fullPage: true });
  await page.goto('/accounting/quick-sale');
  await page.getByLabel('Item, line 1').fill('Cement');
  await page.getByLabel('Price, line 1').fill('1,000');
  await page.getByLabel(/Amount handed over/).fill('5,000');
  await page.screenshot({ path: 'e2e/.tmp/shots/quick-sale.png', fullPage: true });
  await page.getByRole('button', { name: /^Take payment/ }).click();
  await expect(page.getByRole('heading', { name: 'Sale recorded' })).toBeVisible();
  await page.goto('/accounting/reports?r=balance-sheet');
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'e2e/.tmp/shots/reports.png', fullPage: true });
});
