import pg from 'pg';

export const ROLES = [
  'barakah_migrator',
  'barakah_app',
  'barakah_worker',
  'barakah_platform',
] as const;
export type RoleName = (typeof ROLES)[number];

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

    const schemaOwner = async () =>
      (
        await client.query<{ o: string }>(
          `SELECT pg_get_userbyid(nspowner) AS o FROM pg_namespace WHERE nspname = 'public'`,
        )
      ).rows[0]!.o;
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
