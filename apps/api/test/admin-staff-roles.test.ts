import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, type Platform } from './platform-helpers.js';

let P: Platform;
let su: { token: string; s: { id: string } };
beforeAll(async () => {
  P = await bootPlatform();
  su = await P.staff('super_admin', 'Rola Roles');
});
afterAll(async () => {
  await P.close();
});

const patch = (id: string, body: object) =>
  P.http
    .patch(`/admin/staff/${id}`)
    .set({ Authorization: `Bearer ${su.token}` })
    .send(body);
const roleOf = async (id: string) =>
  (await P.pool.query<{ role: string }>(`SELECT role FROM platform_users WHERE id = $1`, [id]))
    .rows[0]!.role;

describe('staff roles', () => {
  it('a role made on the Permissions page can be given on invitation, and a role can be changed later', async () => {
    const key = `cs_lead_${P.stamp}`.slice(0, 40);
    await P.post(su.token, '/admin/roles', {
      key,
      name: `Customer Service Lead ${P.stamp}`,
      permissions: ['support:read'],
    }).expect(201);
    expect(
      (
        (await P.get(su.token, '/admin/roles').expect(200)).body.roles as Array<{ key: string }>
      ).map((r) => r.key),
    ).toContain(key);

    const made = (
      await P.post(su.token, '/admin/staff', {
        email: `role.${P.stamp}@barakah.test`,
        name: 'Remi Role',
        role: key,
      }).expect(201)
    ).body as { id: string };
    expect(await roleOf(made.id)).toBe(key);

    await patch(made.id, { role: 'finance' }).expect(200);
    expect(await roleOf(made.id)).toBe('finance');
  });

  it('refuses a role that does not exist or is switched off, in words, and changes nothing', async () => {
    const made = (
      await P.post(su.token, '/admin/staff', {
        email: `role2.${P.stamp}@barakah.test`,
        name: 'Rio Role',
        role: 'support',
      }).expect(201)
    ).body as { id: string };
    const unknown = await patch(made.id, { role: 'no_such_role' }).expect(400);
    expect(unknown.body.code).toBe('UNKNOWN_ROLE');
    await P.post(su.token, '/admin/staff', {
      email: `role3.${P.stamp}@barakah.test`,
      name: 'Ria Role',
      role: 'no_such_role',
    }).expect(400);

    const off = `off_${P.stamp}`.slice(0, 40);
    await P.post(su.token, '/admin/roles', {
      key: off,
      name: `Off ${P.stamp}`,
      permissions: [],
    }).expect(201);
    await P.pool.query(`UPDATE platform_roles SET is_active = false WHERE key = $1`, [off]);
    const inactive = await patch(made.id, { role: off }).expect(400);
    expect(inactive.body.code).toBe('ROLE_INACTIVE');
    expect(await roleOf(made.id)).toBe('support');
  });

  it('nobody changes their own role', async () => {
    const res = await patch(su.s.id, { role: 'support' }).expect(409);
    expect(res.body.code).toBe('FORBIDDEN_SELF_CHANGE');
  });
});
