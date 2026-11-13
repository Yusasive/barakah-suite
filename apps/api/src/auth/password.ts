import { hash, verify } from '@node-rs/argon2';

// Argon2id, OWASP-recommended minimum: 19 MiB memory, 2 iterations, 1 lane.
const OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string): Promise<string> => hash(password, OPTS);

/** False for an account with no password (one that signs in with Google), so a password can never open it. */
export async function verifyPassword(stored: string | null, password: string): Promise<boolean> {
  if (!stored) return false;
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}

/** Verified against when an account does not exist, so response time does not reveal which e-mails are registered. */
export const DUMMY_HASH = await hashPassword('this-account-does-not-exist');

const COMMON = new Set(
  `password password1 password12 password123 password1234 passw0rd12 qwertyuiop qwerty123456 qwerty12345 1234567890 123456789012 12345678910 0123456789 1q2w3e4r5t abcdefghij abcd123456 iloveyou123 welcome123 welcome1234 admin12345 administrator letmein1234 monkey12345 dragon12345 football123 baseball123 sunshine123 princess123 trustno1234 barakah123 barakah1234 barakahsuite nigeria1234 nigeria12345 lagos12345 abuja12345 kano123456 allahuakbar bismillah12 muhammad123 changeme123 default1234 test123456 testing1234 temp123456 p@ssw0rd123 p@ssword123`.split(
    /\s+/,
  ),
);

export type PasswordIssue =
  | 'TOO_SHORT'
  | 'TOO_COMMON'
  | 'NEEDS_LETTER_AND_DIGIT'
  | 'REPEATED'
  | 'CONTAINS_EMAIL';

/** PRD AUTH-005: at least 10 characters, not a common password. Also letters plus numbers, as the sign-up form promises. */
export function checkPasswordPolicy(password: string, email?: string): PasswordIssue[] {
  const issues: PasswordIssue[] = [];
  if (password.length < 10) issues.push('TOO_SHORT');
  if (COMMON.has(password.toLowerCase())) issues.push('TOO_COMMON');
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) issues.push('NEEDS_LETTER_AND_DIGIT');
  if (/^(.)\1+$/.test(password)) issues.push('REPEATED');
  const local = email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && password.toLowerCase().includes(local))
    issues.push('CONTAINS_EMAIL');
  return issues;
}
