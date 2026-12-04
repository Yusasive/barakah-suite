import { type Browser, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createHmac } from 'node:crypto';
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

export async function expectAccessible(page: Page) {
  await expect(page).toHaveTitle(/.+/); // every page has a title, and a client-side navigation has finished setting it
  let bad: string[] = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    await expect.poll(() => page.title(), { timeout: 10_000 }).not.toBe('');
    const r = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const found = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    bad = found.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 120)}`);
    if (found.length === 0 || found.some((v) => v.id !== 'document-title')) break;
    await page.waitForTimeout(400);
  }
  expect(bad).toEqual([]);
}

export async function expectNoHorizontalScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(0);
}

export function totp(secretBase32: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secretBase32.replace(/=+$/, '').toUpperCase())
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, '0');
}

export async function apiLogin(
  request: import('@playwright/test').APIRequestContext,
  email: string,
  password = PASSWORD,
) {
  const res = await request.post(`${API}/auth/login`, { data: { email, password } });
  expect(res.status()).toBe(200);
  const { accessToken } = (await res.json()) as { accessToken: string };
  return { Authorization: `Bearer ${accessToken}` };
}

export async function acceptInvitation(browser: Browser, email: string, name: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const mail = await latestMail('invitation', email);
  await page.goto(`/accept-invitation?token=${mail.token}`);
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(page).toHaveURL(/login/);
  await logIn(page, email);
  await expect(page.getByRole('heading', { name: /^Welcome,/ })).toBeVisible();
  return { ctx, page };
}

export async function logOut(page: Page) {
  await page.locator('.user-trigger').click();
  await page.getByRole('button', { name: 'Log out' }).click();
}
