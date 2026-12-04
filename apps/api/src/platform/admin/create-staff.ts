import { randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { encrypt } from '../../auth/crypto.js';
import { checkPasswordPolicy, hashPassword } from '../../auth/password.js';
import { base32Encode, newTotpSecret, otpauthUrl } from '../../auth/totp.js';

export const STAFF_ROLES = ['super_admin', 'support', 'kyc_reviewer', 'finance'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

/** A password that passes the policy: 20 characters from a set with no look-alikes, always with a letter and a digit. */
export function generatePassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const all = letters + digits;
  const pick = (set: string) => set[randomBytes(1)[0]! % set.length]!;
  const chars = [pick(letters), pick(digits), ...Array.from({ length: 18 }, () => pick(all))];
  return chars.sort(() => randomBytes(1)[0]! - 128).join('');
}

/**
 * Creates (or, with reset, re-keys) a platform staff account. Staff do not sign themselves up: the first one comes from here,
 * run by whoever holds the platform database credentials. Returns what the person needs once; none of it is stored in the clear.
 */
export async function createStaff(
  pool: Pick<pg.Pool, 'query'>,
  totpKey: Buffer,
  i: { email: string; name: string; role: StaffRole; reset?: boolean; password?: string },
): Promise<{ created: boolean; password?: string; secret?: string; otpauthUrl?: string }> {
  const email = i.email.trim().toLowerCase();
  const existing = (
    await pool.query(`SELECT id FROM platform_users WHERE lower(email)=$1`, [email])
  ).rows[0];
  if (existing && !i.reset) return { created: false };
  const password = i.password ?? generatePassword();
  const issues = checkPasswordPolicy(password, email);
  if (issues.length) throw new Error(`That password is not allowed: ${issues.join(', ')}`);
  const secret = newTotpSecret();
  const hash = await hashPassword(password);
  const enc = encrypt(base32Encode(secret), totpKey);
  if (existing)
    await pool.query(
      `UPDATE platform_users SET password_hash=$2, totp_secret_enc=$3, totp_last_step=NULL, failed_attempts=0, locked_until=NULL, status='active', name=$4, role=$5 WHERE id=$1`,
      [existing.id, hash, enc, i.name, i.role],
    );
  else
    await pool.query(
      `INSERT INTO platform_users (id, email, name, password_hash, role, totp_secret_enc) VALUES ($1,$2,$3,$4,$5,$6)`,
      [randomUUID(), email, i.name, hash, i.role, enc],
    );
  return {
    created: true,
    password,
    secret: base32Encode(secret),
    otpauthUrl: otpauthUrl(secret, email, 'Barakah Suite Admin'),
  };
}
