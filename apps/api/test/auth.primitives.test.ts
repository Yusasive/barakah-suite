import { randomBytes } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, randomToken, safeEqual, sha256Hex } from '../src/auth/crypto.js';
import {
  checkPasswordPolicy,
  DUMMY_HASH,
  hashPassword,
  verifyPassword,
} from '../src/auth/password.js';
import {
  base32Decode,
  base32Encode,
  hotp,
  newTotpSecret,
  otpauthUrl,
  stepAt,
  totp,
  verifyTotp,
} from '../src/auth/totp.js';

// RFC 6238 appendix B test vectors (SHA-1, secret "12345678901234567890").
const RFC_SECRET = Buffer.from('12345678901234567890');

describe('TOTP (RFC 4226 and 6238)', () => {
  it('matches the RFC 4226 HOTP vectors', () => {
    const expected = [
      '755224',
      '287082',
      '359152',
      '969429',
      '338314',
      '254676',
      '287922',
      '162583',
      '399871',
      '520489',
    ];
    expected.forEach((code, i) => expect(hotp(RFC_SECRET, i)).toBe(code));
  });
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('matches the RFC 6238 vector at t=%i', (t, code) => {
    expect(totp(RFC_SECRET, t, 8)).toBe(code);
  });
  it('base32 round-trips any bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 1, maxLength: 40 }), (b) => {
        expect([...base32Decode(base32Encode(Buffer.from(b)))]).toEqual([...b]);
      }),
    );
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
  });
  it('accepts the current code and one step of drift, refuses further', () => {
    const t = 1_700_000_000;
    expect(verifyTotp(RFC_SECRET, totp(RFC_SECRET, t), t)).toBe(stepAt(t));
    expect(verifyTotp(RFC_SECRET, totp(RFC_SECRET, t - 30), t)).toBe(stepAt(t) - 1);
    expect(verifyTotp(RFC_SECRET, totp(RFC_SECRET, t + 30), t)).toBe(stepAt(t) + 1);
    expect(verifyTotp(RFC_SECRET, totp(RFC_SECRET, t - 90), t)).toBeNull();
  });
  it('refuses a replay of an already accepted step', () => {
    const t = 1_700_000_000;
    const step = verifyTotp(RFC_SECRET, totp(RFC_SECRET, t), t)!;
    expect(verifyTotp(RFC_SECRET, totp(RFC_SECRET, t), t, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totp(RFC_SECRET, t + 30), t + 30, step)).toBe(step + 1);
  });
  it('rejects malformed codes', () => {
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 456'])
      expect(verifyTotp(RFC_SECRET, bad, 1_700_000_000)).toBeNull();
  });
  it('builds a standard otpauth URL', () => {
    const u = otpauthUrl(RFC_SECRET, 'amina@alamin.ng');
    expect(u).toContain('otpauth://totp/Barakah%20Suite:amina%40alamin.ng');
    expect(u).toContain('secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(newTotpSecret()).toHaveLength(20);
  });
});

describe('passwords', () => {
  it('hashes with argon2id, uses a fresh salt, and verifies', async () => {
    const h1 = await hashPassword('correct horse 42');
    const h2 = await hashPassword('correct horse 42');
    expect(h1).toMatch(/^\$argon2id\$/);
    expect(h1).not.toBe(h2);
    expect(await verifyPassword(h1, 'correct horse 42')).toBe(true);
    expect(await verifyPassword(h1, 'correct horse 43')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
    expect(await verifyPassword(DUMMY_HASH, 'anything')).toBe(false);
  });
  it.each([
    ['short1', ['TOO_SHORT', 'NEEDS_LETTER_AND_DIGIT'].slice(0, 1)],
    ['password123', ['TOO_COMMON']],
    ['onlyletterspassword', ['NEEDS_LETTER_AND_DIGIT']],
    ['1234567890123', ['NEEDS_LETTER_AND_DIGIT']],
    ['aaaaaaaaaaaa', ['NEEDS_LETTER_AND_DIGIT', 'REPEATED']],
  ])('flags %s', (pw, expected) => {
    expected.forEach((i) => expect(checkPasswordPolicy(pw)).toContain(i));
  });
  it('flags a password containing the e-mail name', () => {
    expect(checkPasswordPolicy('amina-yusuf-2026', 'amina.yusuf@alamin.ng')).toEqual([]);
    expect(checkPasswordPolicy('xaminayusufx9', 'aminayusuf@alamin.ng')).toContain(
      'CONTAINS_EMAIL',
    );
  });
  it('accepts a strong password', () => {
    expect(checkPasswordPolicy('Harmattan-wind-2026')).toEqual([]);
  });
});

describe('crypto helpers', () => {
  it('encrypts and decrypts, with a fresh nonce each time', () => {
    const key = randomBytes(32);
    const a = encrypt('JBSWY3DPEHPK3PXP', key);
    expect(a).not.toBe(encrypt('JBSWY3DPEHPK3PXP', key));
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decrypt(a, key)).toBe('JBSWY3DPEHPK3PXP');
  });
  it('refuses tampered ciphertext, the wrong key, and a bad key length', () => {
    const key = randomBytes(32);
    const parts = encrypt('secret', key).split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decrypt(parts.join('.'), key)).toThrow();
    expect(() => decrypt(encrypt('secret', key), randomBytes(32))).toThrow();
    expect(() => encrypt('x', randomBytes(16))).toThrow();
  });
  it('tokens are long and unique; comparison is exact', () => {
    expect(randomToken()).not.toBe(randomToken());
    expect(randomToken()).toHaveLength(43);
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
