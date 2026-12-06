import { expect, test } from '@playwright/test';
import { signUpAndLogIn } from './helpers';

// SEC-03: reloading the page while the session is being renewed must not sign the person out.
//
// What happens in a real browser: a reload starts a renewal; the API rotates the refresh token and answers with a
// new cookie, but the page reloads again before that answer arrives, so the browser keeps the old cookie. The
// next page load then presents a token the API has already spent. Before SEC-03 that ended the session.
test('a reload that lands mid-renewal keeps the person signed in [SEC-03]', async ({ page }) => {
  await signUpAndLogIn(page);
  const context = page.context();

  let raced = false;
  await page.route('**/auth/refresh**', async (route) => {
    if (raced) return route.continue();
    raced = true;
    const before = (await context.cookies()).filter((c) => c.name === 'refresh_token');
    expect(before).toHaveLength(1);
    // The API handles the renewal and rotates the token...
    const answer = await route.fetch();
    expect(answer.status()).toBe(200);
    // ...but the browser never keeps the new cookie, because the page moved on first.
    await context.addCookies(before);
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    await route.fulfill({ response: answer }).catch(() => {}); // the page that asked is gone
  });

  // first reload: starts the renewal above; the second one interrupts it
  void page.reload().catch(() => {});
  await expect.poll(() => raced).toBe(true);
  await page.reload();

  await expect(page.getByRole('heading', { name: /^Welcome,/ })).toBeVisible();
  await expect(page).not.toHaveURL(/\/login/);

  // and the session carries on normally afterwards
  await page.unroute('**/auth/refresh**');
  await page.reload();
  await expect(page.getByRole('heading', { name: /^Welcome,/ })).toBeVisible();
});

// Theft (a spent token presented again after the grace window) still ends the whole session: that is covered in the
// API suite (apps/api/test/auth.e2e.test.ts), where the clock can be moved on.
