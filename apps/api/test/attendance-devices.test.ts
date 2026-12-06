import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deviceTime, parseAttlog } from '../src/hr/attendance-devices.controller.js';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

// Settings gap: attendance clock-in devices, by token (any device or middleware) or ZKTeco's ADMS push protocol.
let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function company(name: string) {
  const biz = await P.business(`${name} ${Date.now()}`, { confirm: true });
  const token = (
    await P.http.post('/auth/login').send({ email: biz.email, password: PASSWORD }).expect(200)
  ).body.accessToken as string;
  const emp = (
    await P.http
      .post('/hr/employees')
      .set(auth(token))
      .send({ staffNo: 'EMP-7', fullName: 'Musa Ibrahim', hireDate: '2026-01-05' })
      .expect(201)
  ).body;
  return { biz, token, emp };
}
const records = async (token: string, employeeId: string) =>
  (await P.http.get('/hr/attendance').query({ employeeId }).set(auth(token)).expect(200)).body
    .records as Array<{
    workDate: string;
    clockIn: string | null;
    clockOut: string | null;
    source: string;
    status: string;
  }>;

describe('reading what devices send', () => {
  it('takes Lagos local times and ZKTeco ATTLOG lines', () => {
    expect(deviceTime('2026-11-30 08:05:00')?.toISOString()).toBe('2026-11-30T07:05:00.000Z');
    expect(deviceTime('2026-11-30T08:05:00Z')?.toISOString()).toBe('2026-11-30T08:05:00.000Z');
    expect(deviceTime('not a time')).toBeNull();
    const p = parseAttlog(
      '7\t2026-11-30 08:05:00\t0\t1\t0\t0\n\nbad line\n8\t2026-11-30 17:01:12\t1\t1\r\n',
    );
    expect(p.map((x) => x.pin)).toEqual(['7', '8']);
  });
});

describe('attendance devices', () => {
  it('a push device sends punches: matched by staff number, first in and last out, repeats ignored', async () => {
    const { token, emp } = await company('Clock Co');
    const dev = (
      await P.http
        .post('/hr/attendance-devices')
        .set(auth(token))
        .send({ name: 'Front door', protocol: 'push' })
        .expect(201)
    ).body;
    expect(dev.token).toMatch(/^dvc_/);
    const punches = {
      punches: [
        { userId: 'emp-7', time: '2026-11-30 08:05:00' },
        { userId: 'EMP-7', time: '2026-11-30 12:30:00' },
        { userId: 'EMP-7', time: '2026-11-30 17:10:00' },
        { userId: '999', time: '2026-11-30 09:00:00' },
        { userId: 'EMP-7', time: 'whenever' },
      ],
    };
    const r = await P.http
      .post('/devices/attendance/punches')
      .set(auth(dev.token))
      .send(punches)
      .expect(200);
    expect(r.body).toMatchObject({ stored: 4, unmatched: 1, rejected: [4] });
    const again = await P.http
      .post('/devices/attendance/punches')
      .set(auth(dev.token))
      .send(punches)
      .expect(200);
    expect(again.body).toMatchObject({ stored: 0, duplicates: 4 });

    const day = (await records(token, emp.id)).find((x) => x.workDate === '2026-11-30')!;
    expect(day).toMatchObject({ source: 'device' });
    expect(new Date(day.clockIn!).toISOString()).toBe('2026-11-30T07:05:00.000Z');
    expect(new Date(day.clockOut!).toISOString()).toBe('2026-11-30T16:10:00.000Z');

    // the unknown user ID is kept and listed, and matched once an employee has that staff number
    const list = await P.http.get('/hr/attendance-devices').set(auth(token)).expect(200);
    expect(list.body.unmatched).toContainEqual(expect.objectContaining({ pin: '999', punches: 1 }));
    const other = (
      await P.http
        .post('/hr/employees')
        .set(auth(token))
        .send({ staffNo: '999', fullName: 'Zainab Bello', hireDate: '2026-01-05' })
        .expect(201)
    ).body;
    const re = await P.http.post('/hr/attendance-devices/rematch').set(auth(token)).expect(200);
    expect(re.body.matched).toBe(1);
    expect((await records(token, other.id)).map((x) => x.workDate)).toContain('2026-11-30');

    // a bad token, or a device switched off, is refused
    await P.http
      .post('/devices/attendance/punches')
      .set(auth(`${dev.token.slice(0, -2)}xx`))
      .send(punches)
      .expect(401);
    await P.http
      .patch(`/hr/attendance-devices/${dev.id}`)
      .set(auth(token))
      .send({ isActive: false })
      .expect(204);
    await P.http.post('/devices/attendance/punches').set(auth(dev.token)).send(punches).expect(401);
  });

  it('never overwrites a day HR entered by hand', async () => {
    const { token, emp } = await company('Manual Co');
    await P.http
      .post('/hr/attendance')
      .set(auth(token))
      .send({
        employeeId: emp.id,
        workDate: '2026-11-29',
        status: 'on_leave',
        note: 'Approved leave',
      })
      .expect(201);
    const dev = (
      await P.http
        .post('/hr/attendance-devices')
        .set(auth(token))
        .send({ name: 'Gate', protocol: 'push' })
        .expect(201)
    ).body;
    await P.http
      .post('/devices/attendance/punches')
      .set(auth(dev.token))
      .send({ punches: [{ userId: 'EMP-7', time: '2026-11-29 08:00:00' }] })
      .expect(200);
    const day = (await records(token, emp.id)).find((x) => x.workDate === '2026-11-29')!;
    expect(day).toMatchObject({ source: 'manual', status: 'on_leave' });
  });

  it('a ZKTeco device on ADMS is recognised by its serial number, which only one company can register', async () => {
    const { token, emp } = await company('Zk Co');
    const sn = `ZK${Date.now().toString().slice(-8)}`;
    await P.http
      .post('/hr/attendance-devices')
      .set(auth(token))
      .send({ name: 'Biometric reader', protocol: 'zkteco', serialNumber: sn.toLowerCase() })
      .expect(201);
    const elsewhere = await company('Zk Other');
    const dup = await P.http
      .post('/hr/attendance-devices')
      .set(auth(elsewhere.token))
      .send({ name: 'Copy', protocol: 'zkteco', serialNumber: sn })
      .expect(409);
    expect(dup.body.code).toBe('DEVICE_ALREADY_REGISTERED');

    const hello = await P.http.get('/iclock/cdata').query({ SN: sn, options: 'all' }).expect(200);
    expect(hello.text).toContain('ATTLOGStamp');
    await P.http.get('/iclock/getrequest').query({ SN: sn }).expect(200);
    const up = await P.http
      .post('/iclock/cdata')
      .query({ SN: sn, table: 'ATTLOG', Stamp: '9999' })
      .set('Content-Type', 'text/plain')
      .send('EMP-7\t2026-11-28 07:58:10\t0\t1\t0\t0\nEMP-7\t2026-11-28 16:02:00\t1\t1\t0\t0\n')
      .expect(200);
    expect(up.text).toBe('OK: 2');
    const day = (await records(token, emp.id)).find((x) => x.workDate === '2026-11-28')!;
    expect(day).toMatchObject({ source: 'device' });

    await P.http.get('/iclock/cdata').query({ SN: 'NOSUCHDEVICE1' }).expect(401);
    const status = await P.http.get('/hr/attendance-devices').set(auth(token)).expect(200);
    expect(status.body.devices[0].lastSeenAt).toBeTruthy();
  });
});
