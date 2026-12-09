import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PlatformStaffPerformanceService } from '../src/platform/admin/platform-staff-performance.service.js';
import { bootPlatform, type Platform } from './platform-helpers.js';

let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

describe('staff performance analytics', () => {
  it('loads for a date range, with and without a department', async () => {
    const { token } = await P.staff('super_admin');
    for (const q of [
      '',
      '?from=2026-12-01&to=2026-12-08',
      '?department=sales&from=2026-11-01&to=2026-12-08',
    ]) {
      const res = await P.get(token, `/admin/staff-performance${q}`);
      expect(res.status, `${q}: ${JSON.stringify(res.body).slice(0, 300)}`).toBe(200);
    }
  });

  it('keeps the performance department apart from the free-text profile department', async () => {
    const { token } = await P.staff('super_admin');
    const { s: rep } = await P.staff('super_admin', 'Profile Department');
    // the profile's department is free text and may be empty; neither breaks staff performance
    await P.pool.query(`UPDATE platform_users SET department = NULL WHERE id = $1`, [rep.id]);
    let res = await P.get(token, '/admin/staff-performance').expect(200);
    const dept = () =>
      (res.body.staffList as Array<{ id: string; department: string }>).find((x) => x.id === rep.id)
        ?.department;
    expect(dept()).toBe('operations');

    await P.http
      .patch(`/admin/staff-performance/staff/${rep.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ department: 'customer_service' })
      .expect(200);
    await P.pool.query(`UPDATE platform_users SET department = 'Head Office' WHERE id = $1`, [
      rep.id,
    ]);
    res = await P.get(token, '/admin/staff-performance?department=customer_service').expect(200);
    expect(dept()).toBe('customer_service');
    const profile = (
      await P.pool.query(`SELECT department FROM platform_users WHERE id = $1`, [rep.id])
    ).rows[0];
    expect(profile.department).toBe('Head Office');
  });

  it('exports to Excel and PDF', async () => {
    const { token } = await P.staff('super_admin');
    for (const kind of ['xlsx', 'pdf']) {
      const res = await P.get(
        token,
        `/admin/staff-performance/export.${kind}?from=2026-12-01&to=2026-12-08`,
      );
      expect(res.status, kind).toBe(200);
    }
  });

  it('accrues a commission to an active salesperson found by sales code', async () => {
    const { token } = await P.staff('super_admin');
    const { s: rep } = await P.staff('super_admin', 'Sales Rep');
    const code = `SP${P.stamp}`.slice(0, 20);
    await P.http
      .patch(`/admin/staff-performance/staff/${rep.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ department: 'sales', salesCode: code, commissionBps: 1000 })
      .expect(200);
    const biz = await P.business(`Commission Co ${P.stamp}`, { confirm: true });
    const paymentId = randomUUID();
    await P.app.get(PlatformStaffPerformanceService).accrueFromPayment({
      tenantId: biz.id,
      paymentId,
      grossAmountKobo: 1_000_000n,
      referralCode: code,
    });
    const row = (
      await P.pool.query(
        `SELECT staff_id, commission_amount_kobo::text AS amount FROM staff_sales_commissions WHERE payment_id = $1`,
        [paymentId],
      )
    ).rows[0];
    expect(row).toEqual({ staff_id: rep.id, amount: '100000' });

    // the same salesperson: a KPI target, an implementation, and paying out the commission
    const auth = { Authorization: `Bearer ${token}` };
    await P.http
      .post('/admin/staff-performance/targets')
      .set(auth)
      .send({
        staffId: rep.id,
        periodYear: 2026,
        periodMonth: 12,
        department: 'sales',
        salesTargetKobo: '5000000',
        customersTarget: 4,
      })
      .expect(200);
    await P.http
      .post('/admin/staff-performance/implementations')
      .set(auth)
      .send({ tenantId: biz.id, staffId: rep.id, status: 'in_progress', sessionsConducted: 2 })
      .expect(200);
    const commId = (
      await P.pool.query(`SELECT id FROM staff_sales_commissions WHERE payment_id = $1`, [
        paymentId,
      ])
    ).rows[0].id as string;
    await P.http
      .post(`/admin/staff-performance/commissions/${commId}/pay`)
      .set(auth)
      .send({ paidReference: 'TRF-001' })
      .expect(200);
    const paid = (
      await P.pool.query(`SELECT status FROM staff_sales_commissions WHERE id = $1`, [commId])
    ).rows[0];
    expect(paid.status).toBe('paid');
    await P.get(
      token,
      `/admin/staff-performance?staffId=${rep.id}&from=2026-12-01&to=2026-12-31`,
    ).expect(200);
  });
});
