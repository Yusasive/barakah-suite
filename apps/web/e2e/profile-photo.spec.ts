import { deflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { expectAccessible, signUpAndLogIn } from './helpers';

/** A real PNG, wider than tall, so the app has something to crop. */
function wideSwatch(w = 320, h = 200): Buffer {
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) {
      let x = (c ^ b) & 0xff;
      for (let k = 0; k < 8; k++) x = x & 1 ? 0xedb88320 ^ (x >>> 1) : x >>> 1;
      c = (c >>> 8) ^ x;
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x55)]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('a person can add, change and remove their profile picture', async ({ page }) => {
  await signUpAndLogIn(page, { business: 'Portrait Co', owner: 'Pia Portrait' });
  await page.locator('.user-trigger').click();
  await page.getByRole('link', { name: 'Profile and security' }).click();
  await expect(page.getByRole('heading', { name: 'Profile and security' })).toBeVisible();

  const card = page
    .locator('section, .card')
    .filter({ has: page.getByRole('heading', { name: 'Your photo' }) })
    .first();
  // no picture yet: the initials show, in the top bar and on the profile
  await expect(page.locator('.user-trigger .avatar')).toContainText('PP');
  await expect(page.locator('.user-trigger .avatar img')).toHaveCount(0);

  // something that is not a picture is turned away in plain words, and nothing is sent
  await card.locator('input[type=file]').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('not a picture'),
  });
  await expect(page.getByText(/Choose a picture/)).toBeVisible();
  await expect(page.locator('.user-trigger .avatar img')).toHaveCount(0);

  // a wide picture: cropped to a square and shrunk to 256 pixels before it is sent
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/me/avatar') && r.request().method() === 'PUT',
  );
  await card.locator('input[type=file]').setInputFiles({
    name: 'me.png',
    mimeType: 'image/png',
    buffer: wideSwatch(),
  });
  const res = await saved;
  expect(res.status()).toBe(200);
  const sent = JSON.parse(res.request().postData()!) as { dataBase64: string };
  const bytes = Buffer.from(sent.dataBase64, 'base64');
  expect(bytes[0]).toBe(0xff); // a JPEG, whatever was chosen
  expect(bytes.length).toBeLessThan(100 * 1024);
  await expect(page.getByText('Photo saved')).toBeVisible();

  // the picture replaces the initials everywhere, and is a square 256 pixels wide
  const topbar = page.locator('.user-trigger .avatar img');
  await expect(topbar).toBeVisible();
  await expect
    .poll(() => topbar.evaluate((i: HTMLImageElement) => `${i.naturalWidth}x${i.naturalHeight}`))
    .toBe('256x256');
  await expect(page.locator('.profile-hero .avatar img')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove' })).toBeVisible();
  await expectAccessible(page);

  // still there after a full reload (it comes back from the server, not from this page's memory)
  await page.reload();
  await expect(page.locator('.user-trigger .avatar img')).toBeVisible();

  // remove it: asked first, then back to initials
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Keep it' }).click();
  await expect(page.locator('.user-trigger .avatar img')).toBeVisible();
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Remove photo' }).click();
  await expect(page.getByText('Photo removed')).toBeVisible();
  await expect(page.locator('.user-trigger .avatar img')).toHaveCount(0);
  await expect(page.locator('.user-trigger .avatar')).toContainText('PP');
});
