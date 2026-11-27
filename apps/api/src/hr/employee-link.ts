import { randomUUID } from 'node:crypto';
import type { Tx } from '../db/db.service.js';

/**
 * Every member of a company is one of its employees. Called in the same transaction that adds the member, so the two never
 * disagree. An employee record HR already made with the person's e-mail is linked rather than duplicated; otherwise a new one
 * is made with the next EMP- number, which HR can complete (department, manager, shift) later.
 * People who are not users, such as factory workers, are still added by hand in HR.
 */
export async function ensureEmployeeForUser(
  tx: Tx,
  m: { tenantId: string; userId: string; branchIds?: string[] | null; hireDate: string },
): Promise<string> {
  const linked = await tx.query(`SELECT id FROM employees WHERE user_id=$1 LIMIT 1`, [m.userId]);
  if (linked.rows[0]) return linked.rows[0].id as string;
  const u = (await tx.query(`SELECT name, email FROM users WHERE id=$1`, [m.userId])).rows[0];
  if (!u) throw new Error('user not found');
  const byEmail = await tx.query(
    `SELECT id FROM employees WHERE user_id IS NULL AND email IS NOT NULL AND lower(btrim(email)) = lower($1)
      ORDER BY created_at LIMIT 1 FOR UPDATE`,
    [u.email],
  );
  if (byEmail.rows[0]) {
    await tx.query(`UPDATE employees SET user_id=$2, updated_at=now() WHERE id=$1`, [
      byEmail.rows[0].id,
      m.userId,
    ]);
    return byEmail.rows[0].id as string;
  }
  const id = randomUUID();
  const name = String(u.name ?? '').trim();
  await tx.query(
    `INSERT INTO employees (id, tenant_id, staff_no, user_id, full_name, email, branch_id, employment_type, status, hire_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'full_time','active',$8)`,
    [
      id,
      m.tenantId,
      await nextStaffNo(tx),
      m.userId,
      name.length >= 2 ? name.slice(0, 160) : String(u.email).split('@')[0],
      u.email,
      m.branchIds?.length === 1 ? m.branchIds[0] : null,
      m.hireDate,
    ],
  );
  return id;
}

/** The next EMP-0001 style number, after the highest one the company has. */
export async function nextStaffNo(tx: Tx): Promise<string> {
  // two people joining at once must not be given the same number: the second waits for the first to commit
  await tx.query(
    `SELECT pg_advisory_xact_lock(hashtext('staff_no:' || current_setting('app.tenant_id', true)))`,
  );
  const r = await tx.query(
    `SELECT COALESCE(MAX((substring(staff_no FROM '(?i)^emp-(\\d+)$'))::bigint), 0) AS n FROM employees`,
  );
  return `EMP-${String(Number(r.rows[0].n) + 1).padStart(4, '0')}`;
}
