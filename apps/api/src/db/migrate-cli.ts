import { fileURLToPath } from 'node:url';
import { migrate } from './migrate.js';

const url = process.env.DATABASE_MIGRATOR_URL;
if (!url) throw new Error('DATABASE_MIGRATOR_URL is not set');
const dir = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const applied = await migrate(url, dir);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date');
