import { bootstrap, ROLES, type RoleName } from './bootstrap.js';

const url = process.env.DATABASE_ADMIN_URL;
if (!url) throw new Error('DATABASE_ADMIN_URL is not set');
const passwords = Object.fromEntries(
  ROLES.map((r) => [r, process.env[`${r.toUpperCase()}_PASSWORD`] ?? '']),
) as Record<RoleName, string>;
const r = await bootstrap(url, passwords);
console.log(
  `Roles created: ${r.created.join(', ') || 'none'}. Passwords refreshed: ${r.updated.join(', ') || 'none'}.`,
);
for (const n of r.notes) console.log(n);
