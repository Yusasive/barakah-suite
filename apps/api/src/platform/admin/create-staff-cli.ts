import pg from 'pg';
import { loadEnv } from '../../config/env.js';
import { createStaff, STAFF_ROLES, type StaffRole } from './create-staff.js';

/**
 * pnpm --filter @barakah/api platform:create-staff -- --email you@company.com --name "Your Name" [--role super_admin] [--reset]
 * Prints a generated password and the authenticator secret once. They are not recoverable afterwards (use --reset to issue new ones).
 */
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

const env = loadEnv();
const email = arg('email');
const name = arg('name');
const role = (arg('role') ?? 'super_admin') as StaffRole;
if (!email || !name || !(STAFF_ROLES as readonly string[]).includes(role)) {
  console.error(
    `Usage: --email <address> --name "<full name>" [--role ${STAFF_ROLES.join('|')}] [--reset]`,
  );
  process.exit(1);
}
if (!env.DATABASE_PLATFORM_URL) {
  console.error('DATABASE_PLATFORM_URL is not set.');
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: env.DATABASE_PLATFORM_URL });
try {
  const r = await createStaff(pool, Buffer.from(env.TOTP_ENC_KEY, 'base64'), {
    email,
    name,
    role,
    reset: process.argv.includes('--reset'),
  });
  if (!r.created) {
    console.log(
      `${email} already exists. Nothing changed. Use --reset to issue a new password and authenticator secret.`,
    );
  } else {
    console.log(`\nStaff account ready for ${email} (${role}).\n`);
    console.log(`  Password:             ${r.password}`);
    console.log(`  Authenticator secret: ${r.secret}`);
    console.log(`  Or scan/open:         ${r.otpauthUrl}\n`);
    console.log(
      'Keep these safe: they are shown only now. Sign in at the admin console (http://localhost:3003).',
    );
  }
} finally {
  await pool.end();
}
