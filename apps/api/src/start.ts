import { fileURLToPath } from 'node:url';
import { migrate } from './db/migrate.js';

/**
 * Start command for hosts with no pre-deploy step (Render's free plan): apply any new database migrations, then start the API.
 * It is one plain `node dist/start.js`, so there is no `sh -c "a && b"` for a platform to quote wrongly. If a migration fails
 * this throws before the API listens, so a bad release never serves traffic against a half-migrated database.
 * Where there IS a pre-deploy step (the paid layout), use that and start with `node dist/main.js` instead.
 */
// Say WHICH setting is wrong, and why it usually is, before the database library fails with a bare "Invalid URL".
// The value itself is never printed: it contains a password.
for (const name of [
  'DATABASE_MIGRATOR_URL',
  'DATABASE_APP_URL',
  'DATABASE_WORKER_URL',
  'DATABASE_PLATFORM_URL',
]) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  try {
    const u = new URL(v);
    if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname || !u.pathname.slice(1))
      throw new Error('shape');
  } catch {
    throw new Error(
      `${name} is not a valid database address. It must look like postgresql://USER:PASSWORD@HOST/DATABASE. ` +
        'Usual causes: placeholder text such as <PW1> or fill-in-later left in, quotes or spaces around it, ' +
        'or a password containing / @ : ? # + = (use letters and digits only, for example from `openssl rand -hex 24`).',
    );
  }
}
const url = process.env.DATABASE_MIGRATOR_URL!;
const dir = fileURLToPath(new URL('../db/migrations', import.meta.url));
const applied = await migrate(url, dir);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date');
await import('./main.js');
