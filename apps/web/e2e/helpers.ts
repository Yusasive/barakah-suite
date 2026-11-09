import { expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';

const MAIL_FILE = new URL('./.tmp/mail.jsonl', import.meta.url).pathname;
export const API = 'http://localhost:3100';
export const PASSWORD = 'Harmattan-wind-2026';

interface Mail {
  to: string;
  kind: string;
  subject: string;
  text: string;
  token: string;
}
/** "Opens the inbox": the latest message of a kind sent to an address. Waits for it to arrive. */
export async function latestMail(kind: string, to: string): Promise<Mail> {
  let found: Mail | undefined;
  await expect
    .poll(
      () => {
        const lines = readFileSync(MAIL_FILE, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l) as Mail);
        found = [...lines].reverse().find((m) => m.kind === kind && m.to === to);
        return Boolean(found);
      },
      { message: `a ${kind} e-mail to ${to}` },
    )
    .toBe(true);
  return found!;
}

let n = 0;
export const uniqueEmail = (tag: string) => `${tag}.${Date.now()}.${++n}@example.ng`;

/** Signs a new business up, confirms its e-mail, and logs in, all through the screens. */
export async function signUpAndLogIn(
  page: Page,
  over: { business?: string; owner?: string; email?: string } = {},
) {
  const email = over.email ?? uniqueEmail('owner');
  await page.goto('/signup');
  await page.getByLabel('Business name').fill(over.business ?? 'Al-Amin Stores');
  await page.getByLabel('Your name').fill(over.owner ?? 'Amina Yusuf');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Phone').fill('+234 803 000 0000');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create my account' }).click();
  await expect(page).toHaveURL(/verify-email/);
  const mail = await latestMail('verify_email', email);
  await page.goto(`/verify-email?token=${mail.token}`);
  await expect(page.getByText('Your e-mail is confirmed')).toBeVisible();
  await logIn(page, email);
  // Wait until the app has really signed in. Moving on earlier would cancel the login request half way.
  await expect(page.getByRole('heading', { name: /^Welcome,/ })).toBeVisible();
  return email;
}

export async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

/** No serious or critical accessibility problem, by the same rules the design was checked with. */
export async function expectAccessible(page: Page) {
  await expect(page).toHaveTitle(/.+/); // every page has a title, and a client-side navigation has finished setting it
  const r = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 120)}`)).toEqual([]);
}

/** The page never scrolls sideways (design notes, section 5). */
export async function expectNoHorizontalScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(0);
}
