import { fileURLToPath } from 'node:url';
import { migrate } from './db/migrate.js';

/**
 * Start command for hosts with no pre-deploy step (Render's free plan): apply any new database migrations, then start the API.
 * It is one plain `node dist/start.js`, so there is no `sh -c "a && b"` for a platform to quote wrongly. If a migration fails
 * this throws before the API listens, so a bad release never serves traffic against a half-migrated database.
 * Where there IS a pre-deploy step (the paid layout), use that and start with `node dist/main.js` instead.
 */
const url = process.env.DATABASE_MIGRATOR_URL;
if (!url) throw new Error('DATABASE_MIGRATOR_URL is not set');
const dir = fileURLToPath(new URL('../db/migrations', import.meta.url));
const applied = await migrate(url, dir);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date');
await import('./main.js');
