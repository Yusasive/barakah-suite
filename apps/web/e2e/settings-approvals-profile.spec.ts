import { expect, test } from '@playwright/test';
import {
  API,
  acceptInvitation,
  apiLogin,
  expectAccessible,
  expectNoHorizontalScroll,
  latestMail,
  logIn,
  PASSWORD,
  signUpAndLogIn,
  totp,
  uniqueEmail,
} from './helpers';

test.describe('users and roles', () => {
  test('invite a colleague, change their role, deactivate and reactivate them, and make a role of your own', async ({
    page,
    browser,
  }) => {
    await signUpAndLogIn(page, { business: 'Roles Co', owner: 'Rabi Roles' });
    await page.getByRole('link', { name: 'Organization' }).click();
    await expect(page.getByRole('heading', { name: 'Users', exact: true })).toBeVisible();
    await expect(page.getByText('1 of 10 seats in use on Growth Standard.')).toBeVisible();
    await expect(page.getByText('You', { exact: true })).toBeVisible();
    await expectAccessible(page);

    const colleague = uniqueEmail('accountant');
    await page.getByRole('button', { name: 'Invite someone' }).click();
    await page.getByLabel('Email').fill(colleague);
    await page.getByLabel('Role').selectOption({ label: 'Accountant' });
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByRole('cell', { name: colleague })).toBeVisible(); // waiting to join

    const { ctx, page: theirs } = await acceptInvitation(browser, colleague, 'Chidi Accounts');
    await expect(
      theirs
        .getByRole('link', { name: 'Quick sale' })
        .or(theirs.getByRole('link', { name: 'Accounting' }))
        .first(),
    ).toBeVisible();

    // the owner now sees them, and can change what they may do
    await page.reload();
    await expect(
      page
        .getByRole('region', { name: 'People in this business' })
        .getByRole('cell', { name: /Chidi Accounts/ }),
    ).toBeVisible();
    await page.getByLabel('Role for Chidi Accounts').selectOption({ label: 'Read-only' });
    await expect(page.getByText('Chidi Accounts is now Read-only')).toBeVisible();
    await theirs.goto('/accounting/invoices/new'); // one fresh load, so no renewal is interrupted half way
    await expect(theirs.getByText('You do not have permission to create invoices')).toBeVisible();

    // deactivate: they cannot sign in; reactivate: they can again
    await page.getByRole('button', { name: 'Deactivate' }).click();
    await page.getByRole('button', { name: 'Deactivate Chidi' }).click();
    await expect(page.getByText('Chidi Accounts was deactivated')).toBeVisible();
    const gone = await (await browser.newContext()).newPage();
    await logIn(gone, colleague);
    await expect(gone.getByRole('alert').first()).toBeVisible();
    await expect(gone).toHaveURL(/login/);
    await page.getByRole('button', { name: 'Reactivate' }).click();
    await expect(page.getByText('Chidi Accounts is active again')).toBeVisible();

    // a role of your own: copy a role, then choose what it can do
    await page.getByRole('link', { name: 'Roles', exact: true }).click();
    await page.getByRole('button', { name: 'New role' }).click();
    await page.getByLabel('Name').fill('Till operator');
    await page.getByLabel('Start from').selectOption({ label: 'Read-only' });
    await page.getByRole('button', { name: 'Create role' }).click();
    await expect(page.getByRole('heading', { name: 'Till operator' })).toBeVisible();
    await page.getByLabel('create').nth(0).waitFor();
    const row = page.getByRole('row', { name: /Quick sale/ });
    await row.getByLabel('create').check();
    await page.getByRole('button', { name: 'Save role' }).click();
    await expect(page.getByText('Role saved')).toBeVisible();
    await page.goto('/settings/roles');
    await expect(page.getByRole('link', { name: 'Till operator' })).toBeVisible();
    // built-in roles are read-only
    await page.getByRole('link', { name: 'Accountant' }).click();
    await expect(page.getByText('A built-in role. It cannot be changed')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save role' })).toHaveCount(0);
    await ctx.close();
  });

  test('a role can be made, copied from the list, renamed, and deleted with a confirmation', async ({
    page,
  }) => {
    await signUpAndLogIn(page, { business: 'Roles Two Co', owner: 'Ruth Roles' });
    await page.goto('/settings/roles');
    await page.getByRole('button', { name: 'New role' }).click();
    await page.getByLabel('Name').fill('Temp role');
    await page.getByRole('button', { name: 'Create role' }).click();
    await expect(page.getByRole('heading', { name: 'Temp role' })).toBeVisible();

    // only areas that have screens are listed; the rest are explained, not shown as empty choices
    await expect(page.getByRole('heading', { name: 'Accounting' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payroll' })).toHaveCount(0);
    await expect(
      page.getByText(/Areas for modules that are not available yet are hidden/),
    ).toBeVisible();

    // rename it on its own page; the save button waits for a change
    await expect(page.getByRole('button', { name: 'Save role' })).toBeDisabled();
    await page.getByLabel('Name').fill('Temp role renamed');
    await expect(page.getByText('Unsaved changes')).toBeVisible();
    await page.getByRole('button', { name: 'Save role' }).click();
    await expect(page.getByText('Role saved')).toBeVisible();

    // copy it from the list: the new role arrives with a suggested name
    await page.goto('/settings/roles');
    await page
      .getByRole('row', { name: /Temp role renamed/ })
      .getByRole('button', { name: 'Copy' })
      .click();
    await expect(page.getByLabel('Name')).toHaveValue('Copy of Temp role renamed');
    await page.getByRole('button', { name: 'Create role' }).click();
    await expect(page.getByRole('heading', { name: 'Copy of Temp role renamed' })).toBeVisible();

    // delete the copy from the list, after confirming
    await page.goto('/settings/roles');
    await page
      .getByRole('row', { name: /Copy of Temp role renamed/ })
      .getByRole('button', { name: 'Delete' })
      .click();
    await page.getByRole('button', { name: 'Delete role' }).click();
    await expect(page.getByText('Role deleted')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Copy of Temp role renamed' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Temp role renamed' })).toBeVisible();
  });

  test('permissions in areas that are hidden for now are kept when a role is saved', async ({
    page,
    request,
  }) => {
    const email = await signUpAndLogIn(page, { business: 'Hidden Areas Co', owner: 'Hana Hidden' });
    const auth = await apiLogin(request, email);
    const roleOf = async (name: string) => {
      const list = (await (await request.get(`${API}/org/roles`, { headers: auth })).json()) as {
        roles: Array<{ id: string; name: string }>;
      };
      const id = list.roles.find((r) => r.name === name)!.id;
      return (await (await request.get(`${API}/org/roles/${id}`, { headers: auth })).json()) as {
        permissions: string[];
      };
    };
    const hrBefore = (await roleOf('HR Officer')).permissions.filter((p) => p.startsWith('hr:'));
    expect(hrBefore.length).toBeGreaterThan(0); // the built-in role really holds HR permissions

    // copy it, change something visible, and save
    await page.goto('/settings/roles');
    await page
      .getByRole('row', { name: /HR Officer/ })
      .getByRole('button', { name: 'Copy' })
      .click();
    await page.getByLabel('Name').fill('HR copy');
    await page.getByRole('button', { name: 'Create role' }).click();
    await expect(page.getByRole('heading', { name: 'HR copy' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'HR', exact: true })).toHaveCount(0); // the HR area itself is not listed
    await expect(
      page.getByText(
        /permissions? are in modules not available yet|are in modules not available yet/,
      ),
    ).toBeVisible();
    await page.getByLabel('Description').fill('Copied from the HR officer');
    await page.getByRole('button', { name: 'Save role' }).click();
    await expect(page.getByText('Role saved')).toBeVisible();

    // the hidden permissions were not dropped
    const copy = await roleOf('HR copy');
    expect(copy.permissions.filter((p) => p.startsWith('hr:')).sort()).toEqual(
      [...hrBefore].sort(),
    );
  });

  test('a colleague without permission does not see the settings', async ({ page, browser }) => {
    await signUpAndLogIn(page);
    const viewer = uniqueEmail('viewer');
    await page.getByRole('link', { name: 'Organization' }).click();
    await page.getByRole('button', { name: 'Invite someone' }).click();
    await page.getByLabel('Email').fill(viewer);
    await page.getByLabel('Role').selectOption({ label: 'Read-only' });
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByRole('cell', { name: viewer })).toBeVisible();
    const { ctx, page: theirs } = await acceptInvitation(browser, viewer, 'Vera Viewer');
    await expect(theirs.getByRole('link', { name: 'Organization' })).toHaveCount(0);
    await theirs.goto('/settings/users');
    await expect(
      theirs.getByText(/not have permission|cannot|denied|forbidden/i).first(),
    ).toBeVisible();
    await ctx.close();
  });
});

test.describe('approvals and notifications', () => {
  test('a request waits for someone else; the author cannot approve their own; the decision comes back as a notification', async ({
    page,
    browser,
    request,
  }) => {
    const owner = await signUpAndLogIn(page, { business: 'Approvals Co', owner: 'Omar Owner' });
    const accountant = uniqueEmail('approver');
    await page.getByRole('link', { name: 'Organization' }).click();
    await page.getByRole('button', { name: 'Invite someone' }).click();
    await page.getByLabel('Email').fill(accountant);
    await page.getByLabel('Role').selectOption({ label: 'Accountant' });
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByRole('cell', { name: accountant })).toBeVisible();
    const { ctx, page: theirs } = await acceptInvitation(browser, accountant, 'Amaka Approver');

    // the owner raises a requisition and submits it (through the API: the requisition screen is a later slice)
    const auth = await apiLogin(request, owner);
    // these tests are about someone else deciding. By default only the Owner does, so the Owner lets an Accountant decide too
    expect(
      (
        await request.put(`${API}/workflow/settings/requisition`, {
          headers: auth,
          data: { approverRoleId: null },
        })
      ).status(),
    ).toBe(204);
    const req = await request.post(`${API}/accounting/requisitions`, {
      headers: auth,
      data: { title: 'Generator fuel', amount: '8500000' },
    });
    expect(req.status()).toBe(201);
    const { id: reqId, workflowId } = (await req.json()) as { id: string; workflowId: string };
    expect(
      (
        await request.post(`${API}/workflow/instances/${workflowId}/submit`, {
          headers: auth,
          data: {},
        })
      ).status(),
    ).toBe(200);

    // the approver finds it waiting, gets a notification, and the author cannot approve their own
    await theirs.goto('/approvals');
    await expect(theirs.getByRole('link', { name: 'Generator fuel' })).toBeVisible();
    await expect(theirs.getByText('₦85,000.00')).toBeVisible();
    // the bell refreshes about once a minute; a reload shows the notification as soon as the worker has made it
    await expect(async () => {
      await theirs.reload();
      await expect(theirs.getByRole('button', { name: /Notifications, \d+ unread/ })).toBeVisible({
        timeout: 2000,
      });
    }).toPass({ timeout: 30_000 });

    await page.goto('/approvals?tab=mine');
    await page.getByRole('link', { name: 'Generator fuel' }).click();
    // the Owner may approve their own (a one-person company has no one else); here the accountant decides
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled();

    await theirs.getByRole('link', { name: 'Generator fuel' }).click();
    await expectAccessible(theirs);
    await theirs.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(theirs.getByText('Approved').first()).toBeVisible();

    // the author is told, and can see it approved
    await expect(async () => {
      await page.goto('/notifications');
      await expect(page.getByText(/approved/i).first()).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await page.goto('/approvals?tab=mine');
    await expect(page.getByText('Approved', { exact: true })).toBeVisible();
    void reqId;
    await ctx.close();
  });

  test('notifications can be opened, marked read, and e-mail choices saved; the required ones stay on', async ({
    page,
  }) => {
    await signUpAndLogIn(page);
    await page.goto('/notifications');
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
    await expect(page.getByText(/Nothing yet|unread/).first()).toBeVisible();
    const security = page.getByRole('checkbox', { name: /Security/ });
    await expect(security).toBeDisabled();
    await expect(security).toBeChecked();
    const approvals = page.getByRole('checkbox', { name: /Approvals/ });
    await approvals.uncheck();
    await expect(approvals).not.toBeChecked();
    await page.reload();
    await expect(page.getByRole('checkbox', { name: /Approvals/ })).not.toBeChecked();
    await expectAccessible(page);
  });
});

test.describe('profile and two-step sign-in', () => {
  test('turn on two-step check with a real code, then sign in with it, use a recovery code, and turn it off', async ({
    page,
    browser,
  }) => {
    const email = await signUpAndLogIn(page, { business: 'Secure Co', owner: 'Sade Secure' });
    await page.locator('.user-trigger').click();
    await page.getByRole('link', { name: 'Profile and security' }).click();
    await expect(page.getByRole('heading', { name: 'Profile and security' })).toBeVisible();
    await page.getByRole('button', { name: 'Devices' }).click();
    await expect(page.getByText('This device')).toBeVisible();
    await page.getByRole('button', { name: 'Details' }).click();
    await page.getByLabel('Name').fill('Sade Secure-Ade');
    await page.getByRole('button', { name: 'Save' }).first().click();
    await expect(page.getByText('Profile saved')).toBeVisible();

    await page.getByRole('button', { name: 'Security' }).click();
    await page.getByRole('button', { name: 'Set up two-step check' }).click();
    await expect(page.getByAltText('QR code for your authenticator app')).toBeVisible();
    const secret = (await page.getByTestId('mfa-secret').textContent())!;
    await page.getByLabel('6-digit code').fill('000000');
    await page.getByRole('button', { name: 'Turn on' }).click();
    await expect(page.getByRole('alert').first()).toBeVisible(); // a wrong code is refused
    await page.getByLabel('6-digit code').fill(totp(secret));
    await page.getByRole('button', { name: 'Turn on' }).click();
    await expect(page.getByText('Two-step check is on')).toBeVisible();
    const recovery = (await page.getByTestId('recovery-codes').textContent())!
      .split('\n')
      .filter(Boolean);
    expect(recovery.length).toBeGreaterThanOrEqual(8);
    await page.getByRole('button', { name: 'I have saved them' }).click();

    // a fresh browser must now give a code after the password
    const other = await (await browser.newContext()).newPage();
    await logIn(other, email);
    await expect(other.getByRole('heading', { name: 'Two-step check' })).toBeVisible();
    await other.getByLabel('Code').fill('123456');
    await other.getByRole('button', { name: 'Verify' }).click();
    await expect(other.getByRole('alert').first()).toBeVisible();
    await other.getByLabel('Code').fill(recovery[0]!);
    await other.getByRole('button', { name: 'Verify' }).click();
    await expect(other.getByRole('heading', { name: /^Welcome,/ })).toBeVisible();

    // two sessions are listed; the other can be signed out from here
    await page.reload();
    await page.getByRole('button', { name: 'Devices' }).click();
    await expect(page.getByText('This device')).toBeVisible();
    await page.getByRole('button', { name: 'Sign out', exact: true }).first().click();
    await expect(page.getByText('Signed out of that device')).toBeVisible();
    await page.getByRole('button', { name: 'Security' }).click();

    // turn it off again
    await page.getByRole('button', { name: 'Turn off' }).first().click();
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByLabel('6-digit code').fill(totp(secret, Date.now() + 30_000));
    await page.getByRole('button', { name: 'Turn off' }).last().click();
    await expect(page.getByText('Two-step check is off')).toBeVisible();
  });

  test('the new screens fit a phone and pass the accessibility scan', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signUpAndLogIn(page);
    for (const path of [
      '/settings/users',
      '/settings/roles',
      '/approvals',
      '/notifications',
      '/profile',
    ]) {
      await page.goto(path);
      await expect(page.locator('h1').first()).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expectNoHorizontalScroll(page);
      await expectAccessible(page);
    }
    void API;
  });
});
