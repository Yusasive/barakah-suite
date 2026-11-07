import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { DEFAULT_PLANS } from './plans.js';

/**
 * Inserts the default catalogue if it is missing. Needs a database role that may write plans (the owner or the platform
 * role). Safe to run repeatedly. Production plans are created in the admin console instead (BILL-001).
 */
export async function seedPlans(connectionString: string): Promise<number> {
  const c = new pg.Client({ connectionString });
  await c.connect();
  let created = 0;
  try {
    await c.query('BEGIN');
    for (const [i, p] of DEFAULT_PLANS.entries()) {
      const planId = randomUUID();
      const ins = await c.query(
        `INSERT INTO plans (id, key, name, tier, description, user_limit, modules, features, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (key) DO NOTHING RETURNING id`,
        [
          planId,
          p.key,
          p.name,
          p.tier,
          p.description,
          p.userLimit,
          p.modules,
          JSON.stringify(p.features),
          i,
        ],
      );
      if (!ins.rowCount) continue;
      created++;
      await c.query(
        `INSERT INTO plan_versions (id, plan_id, version, monthly_price, yearly_price, partner_monthly_price, partner_yearly_price) VALUES ($1,$2,1,$3,$4,$5,$6)`,
        [
          randomUUID(),
          planId,
          p.monthly.toString(),
          p.yearly.toString(),
          (p.monthly / 3n).toString(),
          (p.yearly / 3n).toString(),
        ],
      );
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
  return created;
}
