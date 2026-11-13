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
): Promise<{ created: RoleName[]; updated: RoleName[]; notes: string[] }> {
  for (const r of ROLES)
    if (!passwords[r] || passwords[r].length < 16)
      throw new Error(`The password for ${r} is missing or too short`);
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  const created: RoleName[] = [];
  const updated: RoleName[] = [];
  const notes: string[] = [];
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

    // Since PostgreSQL 15 only a schema's owner may create objects in it. On some managed databases `public` is owned by the
    // administrator, not by the database owner, so the migrator could not even create its bookkeeping table ("permission denied
    // for schema public"). Hand the schema over, or at least grant the right to create in it.
    const schemaOwner = async () =>
      (
        await client.query<{ o: string }>(
          `SELECT pg_get_userbyid(nspowner) AS o FROM pg_namespace WHERE nspname = 'public'`,
        )
      ).rows[0]!.o;
    // A GRANT that the administrator is not allowed to make only warns and changes nothing, so every attempt is checked by asking
    // the database whether the migrator can now create tables there.
    const migratorCanCreate = async () =>
      (
        await client.query<{ ok: boolean }>(
          `SELECT has_schema_privilege('barakah_migrator', 'public', 'CREATE') AS ok`,
        )
      ).rows[0]!.ok;
    if (!(await migratorCanCreate())) {
      const before = await schemaOwner();
      await client.query(`ALTER SCHEMA public OWNER TO barakah_migrator`).catch(() => undefined);
      if (!(await migratorCanCreate()))
        await client
          .query(`GRANT USAGE, CREATE ON SCHEMA public TO barakah_migrator`)
          .catch(() => undefined);
      if (!(await migratorCanCreate()))
        throw new Error(
          `barakah_migrator cannot create tables in schema "public" (owned by ${before}), and this administrator cannot change that. ` +
            `Connect as ${before} and run: ALTER SCHEMA public OWNER TO barakah_migrator;`,
        );
      notes.push(
        (await schemaOwner()) === 'barakah_migrator'
          ? `Schema "public" was owned by ${before}; it now belongs to barakah_migrator.`
          : `Schema "public" is owned by ${before}; barakah_migrator was granted the right to create in it.`,
      );
    }
  } finally {
    await client.end();
  }
  return { created, updated, notes };
}
