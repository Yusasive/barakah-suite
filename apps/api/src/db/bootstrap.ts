import pg from 'pg';

/** The four database roles the application uses (TRD 5.3), none of which can bypass row-level security. */
export const ROLES = [
  'barakah_migrator',
  'barakah_app',
  'barakah_worker',
  'barakah_platform',
] as const;
export type RoleName = (typeof ROLES)[number];

/**
 * Creates the roles and hands the database to the migrator, so a managed database (where there is no superuser) can run
 * every migration. Safe to run again: existing roles keep their place and only get the password they are given.
 * Run by an administrator, once per environment, before the first migration. Never by the application.
 */
export async function bootstrap(
  adminUrl: string,
  passwords: Record<RoleName, string>,
): Promise<{ created: RoleName[]; updated: RoleName[] }> {
  for (const r of ROLES)
    if (!passwords[r] || passwords[r].length < 16)
      throw new Error(`The password for ${r} is missing or too short`);
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  const created: RoleName[] = [];
  const updated: RoleName[] = [];
  try {
    const db = (
      await client.query<{ db: string; me: string }>(
        `SELECT current_database() AS db, current_user AS me`,
      )
    ).rows[0]!;
    const ident = async (v: string) =>
      (await client.query<{ q: string }>(`SELECT quote_ident($1) AS q`, [v])).rows[0]!.q;
    const lit = async (v: string) =>
      (await client.query<{ q: string }>(`SELECT quote_literal($1) AS q`, [v])).rows[0]!.q;
    for (const role of ROLES) {
      const exists =
        (await client.query(`SELECT 1 FROM pg_roles WHERE rolname=$1`, [role])).rowCount === 1;
      const pw = await lit(passwords[role]);
      if (exists) {
        await client.query(`ALTER ROLE ${await ident(role)} WITH PASSWORD ${pw}`);
        updated.push(role);
      } else {
        await client.query(
          `CREATE ROLE ${await ident(role)} LOGIN PASSWORD ${pw} NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`,
        );
        created.push(role);
      }
    }
    // A managed database's administrator must belong to a role before it can give things to it.
    if (db.me !== 'barakah_migrator')
      await client.query(`GRANT barakah_migrator TO ${await ident(db.me)}`).catch(() => undefined);
    await client.query(`ALTER DATABASE ${await ident(db.db)} OWNER TO barakah_migrator`);
    await client.query(`REVOKE ALL ON DATABASE ${await ident(db.db)} FROM PUBLIC`);
    for (const r of ROLES)
      await client.query(`GRANT CONNECT ON DATABASE ${await ident(db.db)} TO ${await ident(r)}`);
  } finally {
    await client.end();
  }
  return { created, updated };
}
