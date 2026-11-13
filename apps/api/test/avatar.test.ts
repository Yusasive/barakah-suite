import { deflateSync } from 'node:zlib';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { loadEnv } from '../src/config/env.js';
import { imageSize } from '../src/files/avatar.js';
import { configureApp } from '../src/security/http.js';
import { testEnv } from './helpers.js';

const PASSWORD = 'Harmattan-wind-2026';
const mail = new MemoryEmailSender();
let app: INestApplication;
let http: ReturnType<typeof request>;
let n = 0;
const fresh = () => `av${Date.now()}${++n}@example.ng`;

beforeAll(async () => {
  Object.assign(process.env, testEnv());
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .compile();
  app = mod.createNestApplication();
  configureApp(app as never, loadEnv(testEnv())); // the request limits and headers production has
  await app.init();
  http = request(app.getHttpServer());
});
afterAll(async () => {
  await app.close();
});

// ---------------------------------------------------------------- pictures built in the test
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const b of buf) {
    let c = (crc ^ b) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
/** A real PNG (a flat colour). With pixels:false only the header is written: enough for the server's checks, and tiny whatever size it claims. */
function png(w: number, h: number, pixels = true): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const parts = [
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
  ];
  if (pixels) {
    const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x2f)]);
    parts.push(chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))));
  }
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}
/** A JPEG with a correct header and frame size (the server reads the header; it never decodes the picture). */
function jpeg(w: number, h: number): Buffer {
  const dim = Buffer.alloc(4);
  dim.writeUInt16BE(h, 0);
  dim.writeUInt16BE(w, 2);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    Buffer.from('JFIF\0', 'latin1'),
    Buffer.from([1, 1, 0, 0, 1, 0, 1, 0, 0]),
    Buffer.from([0xff, 0xc0, 0x00, 0x11, 8]),
    dim,
    Buffer.from([3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]),
    Buffer.from([0xff, 0xd9]),
  ]);
}
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64');

// ---------------------------------------------------------------- people
async function person(business = 'Avatar Co') {
  const email = fresh();
  const r = await http
    .post('/auth/register')
    .send({
      businessName: business,
      ownerName: 'Ada Owner',
      email,
      phone: '+234 803 000 0000',
      password: PASSWORD,
    })
    .expect(201);
  await http
    .post('/auth/verify-email')
    .send({ token: mail.last('verify_email', email)!.token })
    .expect(204);
  const l = await http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return {
    email,
    userId: r.body.userId as string,
    auth: { authorization: `Bearer ${l.body.accessToken}` },
  };
}
type P = Awaited<ReturnType<typeof person>>;
const put = (p: P, data: Buffer | string) =>
  http
    .put('/me/avatar')
    .set(p.auth)
    .send({ dataBase64: b64(data) });

describe('the picture header reader', () => {
  it('reads the size of a PNG and a JPEG, and says nothing for anything else', () => {
    expect(imageSize(png(64, 48))).toEqual({ width: 64, height: 48 });
    expect(imageSize(jpeg(200, 120))).toEqual({ width: 200, height: 120 });
    expect(imageSize(Buffer.from('not a picture at all, just words'))).toBeNull();
    expect(imageSize(Buffer.alloc(0))).toBeNull();
  });
});

describe('your own profile picture', () => {
  it('needs a signed-in person', async () => {
    await http
      .put('/me/avatar')
      .send({ dataBase64: b64(png(64, 64)) })
      .expect(401);
    await http.get('/me/avatar').expect(401);
    await http.delete('/me/avatar').expect(401);
  });

  it('starts empty, can be set and replaced, is served with its type, and is cheap to ask for again', async () => {
    const p = await person();
    expect((await http.get('/me').set(p.auth).expect(200)).body).toMatchObject({
      hasAvatar: false,
      avatarVersion: null,
    });
    await http.get('/me/avatar').set(p.auth).expect(404);

    const first = await put(p, png(64, 64)).expect(200);
    const me = (await http.get('/me').set(p.auth).expect(200)).body;
    expect(me.hasAvatar).toBe(true);
    expect(me.avatarVersion).toBe(first.body.avatarVersion);

    const got = await http.get('/me/avatar').set(p.auth).expect(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    expect(got.headers['cache-control']).toBe('private, no-cache');
    expect(Buffer.from(got.body).equals(png(64, 64))).toBe(true);
    // the same version again: "no change", no picture sent
    const etag = got.headers.etag as string;
    const again = await http.get('/me/avatar').set(p.auth).set('if-none-match', etag).expect(304);
    expect(again.body).toEqual({});

    await new Promise((r) => setTimeout(r, 5)); // so the new version is a later moment
    const second = await put(p, jpeg(256, 256)).expect(200);
    expect(second.body.avatarVersion).toBeGreaterThan(first.body.avatarVersion);
    const replaced = await http.get('/me/avatar').set(p.auth).expect(200);
    expect(replaced.headers['content-type']).toBe('image/jpeg');
    // the old version's tag no longer matches, so the new picture is sent
    await http.get('/me/avatar').set(p.auth).set('if-none-match', etag).expect(200);
  });

  it('can be removed, and removing twice is harmless', async () => {
    const p = await person();
    await put(p, png(64, 64)).expect(200);
    await http.delete('/me/avatar').set(p.auth).expect(204);
    await http.get('/me/avatar').set(p.auth).expect(404);
    expect((await http.get('/me').set(p.auth)).body.hasAvatar).toBe(false);
    await http.delete('/me/avatar').set(p.auth).expect(204);
  });

  describe('refuses what is not a good picture', () => {
    const code = (r: request.Response) => r.body.code as string;

    it('anything that is not a PNG or JPEG, whatever it is called', async () => {
      const p = await person();
      expect(code(await put(p, 'just some words, not a picture').expect(422))).toBe(
        'TYPE_NOT_ALLOWED',
      );
      expect(
        code(
          await put(
            p,
            Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
          ).expect(422),
        ),
      ).toBe('TYPE_NOT_ALLOWED');
      expect(
        code(await put(p, Buffer.from('GIF89a\u0001\u0000\u0001\u0000', 'latin1')).expect(422)),
      ).toBe('TYPE_NOT_ALLOWED');
      expect(code(await put(p, Buffer.from('%PDF-1.7 fake document')).expect(422))).toBe(
        'TYPE_NOT_ALLOWED',
      );
      expect((await http.get('/me').set(p.auth)).body.hasAvatar).toBe(false);
    });

    it('a picture that is too big, or enormous in pixels even though the file is tiny, or too small to be useful', async () => {
      const p = await person();
      const big = Buffer.concat([png(64, 64), Buffer.alloc(270 * 1024)]);
      expect(code(await put(p, big).expect(422))).toBe('FILE_TOO_LARGE');
      // a few hundred bytes that claim to be 20,000 x 20,000 pixels would be decoded by every browser that shows it
      expect(code(await put(p, png(20000, 20000, false)).expect(422))).toBe('IMAGE_DIMENSIONS');
      expect(code(await put(p, jpeg(4000, 4000)).expect(422))).toBe('IMAGE_DIMENSIONS');
      expect(code(await put(p, png(8, 8)).expect(422))).toBe('IMAGE_DIMENSIONS');
      expect((await http.get('/me').set(p.auth)).body.hasAvatar).toBe(false);
    });

    it('an empty body, bad base64 and extra fields', async () => {
      const p = await person();
      await http.put('/me/avatar').set(p.auth).send({}).expect(422);
      await http.put('/me/avatar').set(p.auth).send({ dataBase64: '' }).expect(422);
      await http
        .put('/me/avatar')
        .set(p.auth)
        .send({ dataBase64: b64(png(64, 64)), mime: 'image/png' })
        .expect(422);
      expect(
        code(await http.put('/me/avatar').set(p.auth).send({ dataBase64: '!!!' }).expect(422)),
      ).toBeTruthy();
    });

    it('a refused picture never replaces the one already there', async () => {
      const p = await person();
      const first = await put(p, png(64, 64)).expect(200);
      await put(p, 'not a picture').expect(422);
      expect((await http.get('/me').set(p.auth)).body.avatarVersion).toBe(first.body.avatarVersion);
    });
  });
});

describe('who can see a picture', () => {
  it('only its owner by default: other people have no way to ask for it', async () => {
    const a = await person('Alpha Co');
    const b = await person('Beta Co');
    await put(a, png(64, 64)).expect(200);
    await http.get('/me/avatar').set(b.auth).expect(404); // that is B's own (empty) picture, never A's
    // someone in another company cannot fetch it by guessing the person's id
    await http.get(`/org/users/${a.userId}/avatar`).set(b.auth).expect(404);
  });

  it('colleagues in the same company can, and the team list says who has one', async () => {
    const owner = await person('Gamma Co');
    // invite a second person into the owner's company
    const roles = await http.get('/org/roles').set(owner.auth).expect(200);
    const roleId = roles.body.roles.find((r: { key: string }) => r.key === 'accountant').id;
    const colleagueEmail = fresh();
    await http
      .post('/org/invitations')
      .set(owner.auth)
      .send({ email: colleagueEmail, roleId })
      .expect(201);
    await http
      .post('/org/invitations/accept')
      .send({
        token: mail.last('invitation', colleagueEmail)!.token,
        name: 'Colin Colleague',
        password: PASSWORD,
      })
      .expect(201);
    const l = await http
      .post('/auth/login')
      .send({ email: colleagueEmail, password: PASSWORD })
      .expect(200);
    const colleague: P = {
      email: colleagueEmail,
      userId: (await http.get('/me').set({ authorization: `Bearer ${l.body.accessToken}` })).body
        .id,
      auth: { authorization: `Bearer ${l.body.accessToken}` },
    };
    const sent = await put(colleague, jpeg(256, 256)).expect(200);

    const shown = await http
      .get(`/org/users/${colleague.userId}/avatar`)
      .set(owner.auth)
      .expect(200);
    expect(shown.headers['content-type']).toBe('image/jpeg');
    await http
      .get(`/org/users/${colleague.userId}/avatar`)
      .set(owner.auth)
      .set('if-none-match', shown.headers.etag as string)
      .expect(304);

    const list = (await http.get('/org/users').set(owner.auth).expect(200)).body.members as Array<{
      userId: string;
      avatarVersion: number | null;
    }>;
    expect(list.find((m) => m.userId === colleague.userId)!.avatarVersion).toBe(
      sent.body.avatarVersion,
    );
    expect(list.find((m) => m.userId === owner.userId)!.avatarVersion).toBeNull();

    // removing it takes it away from colleagues too
    await http.delete('/me/avatar').set(colleague.auth).expect(204);
    await http.get(`/org/users/${colleague.userId}/avatar`).set(owner.auth).expect(404);
  });
});
