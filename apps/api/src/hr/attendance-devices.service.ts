import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { lagosDate } from '../accounting/shared.js';
import { AuditService } from '../audit/audit.service.js';
import { safeEqual, sha256Hex } from '../auth/crypto.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { PlatformDbService } from '../platform/admin/platform-db.service.js';
import { evaluateAttendance } from './hr.logic.js';
import { HrService } from './hr.service.js';

const fail = (code: string, status: number, message: string) =>
  new DomainError(code, status, message);
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

export interface Punch {
  pin: string;
  at: Date;
  raw?: string;
}

/** A push device's token: `dvc_` + the device and company ids + `.` + 32 random bytes. Only a hash is kept. */
const TOKEN = /^dvc_([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;
const hex = (uuid: string) => Buffer.from(uuid.replace(/-/g, ''), 'hex');
const uuidOf = (b: Buffer) => {
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
function makeToken(deviceId: string, tenantId: string) {
  const ids = Buffer.concat([hex(deviceId), hex(tenantId)]).toString('base64url');
  const token = `dvc_${ids}.${randomBytes(32).toString('base64url')}`;
  return { token, prefix: token.slice(0, 14) };
}

/**
 * Attendance clock-in devices (settings gap). Devices send punches; each is matched to an employee by the user ID
 * enrolled on the device, which is the employee's staff number. Every punch is kept, matched or not, and repeats
 * are ignored. A day's first punch is the clock-in and its last the clock-out; a record HR entered by hand is
 * never overwritten by a device.
 */
@Injectable()
export class AttendanceDevicesService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(HrService) private readonly hr: HrService,
    @Inject(ModuleRef) private readonly refs: ModuleRef,
  ) {}

  // ------------------------------------------------------------ management

  list(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const d = await tx.query(
        `SELECT d.*, (SELECT count(*) FROM attendance_punches p WHERE p.device_id = d.id AND p.employee_id IS NULL)::int AS unmatched,
                (SELECT count(*) FROM attendance_punches p WHERE p.device_id = d.id AND p.created_at > now() - interval '24 hours')::int AS today
           FROM attendance_devices d ORDER BY d.created_at`,
      );
      const pins = await tx.query(
        `SELECT p.pin, d.name AS device, count(*)::int AS punches, max(p.punched_at) AS last
           FROM attendance_punches p JOIN attendance_devices d ON d.id = p.device_id
          WHERE p.employee_id IS NULL
          GROUP BY p.pin, d.name ORDER BY max(p.punched_at) DESC LIMIT 50`,
      );
      return {
        devices: d.rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          protocol: x.protocol as 'zkteco' | 'push',
          serialNumber: (x.serial_number as string | null) ?? null,
          tokenPrefix: (x.token_prefix as string | null) ?? null,
          isActive: x.is_active as boolean,
          lastSeenAt: iso(x.last_seen_at),
          lastPunchAt: iso(x.last_punch_at),
          unmatched: x.unmatched as number,
          punchesToday: x.today as number,
        })),
        unmatched: pins.rows.map((x) => ({
          pin: x.pin as string,
          device: x.device as string,
          punches: x.punches as number,
          lastAt: iso(x.last),
        })),
      };
    });
  }

  create(
    a: { tenantId: string; userId: string },
    i: { name: string; protocol: 'zkteco' | 'push'; serialNumber?: string },
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const id = randomUUID();
      const t = i.protocol === 'push' ? makeToken(id, a.tenantId) : null;
      const serial = i.protocol === 'zkteco' ? i.serialNumber?.trim().toUpperCase() : null;
      if (i.protocol === 'zkteco' && !serial)
        throw fail('SERIAL_REQUIRED', 422, 'Enter the serial number shown on the device');
      try {
        await tx.query(
          `INSERT INTO attendance_devices (id, tenant_id, name, protocol, serial_number, token_hash, token_prefix, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            id,
            a.tenantId,
            i.name.trim(),
            i.protocol,
            serial,
            t ? sha256Hex(t.token) : null,
            t?.prefix ?? null,
            a.userId,
          ],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23505')
          throw fail(
            'DEVICE_ALREADY_REGISTERED',
            409,
            'A device with this serial number is already registered. Contact support if it is yours',
          );
        throw e;
      }
      await this.audit.record(tx, {
        module: 'hr',
        action: 'attendance_device_added',
        category: 'security',
        entityType: 'attendance_device',
        entityId: id,
        summary: `Attendance device "${i.name.trim()}" added`,
      });
      return { id, token: t?.token ?? null };
    });
  }

  update(tenantId: string, id: string, i: { name?: string; isActive?: boolean }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query<{ name: string }>(
        `UPDATE attendance_devices SET name = COALESCE($2, name), is_active = COALESCE($3, is_active)
          WHERE id = $1 RETURNING name`,
        [id, i.name?.trim() ?? null, i.isActive ?? null],
      );
      if (!r.rowCount) throw fail('NOT_FOUND', 404, 'That device was not found');
      await this.audit.record(tx, {
        module: 'hr',
        action: 'attendance_device_changed',
        category: 'security',
        entityType: 'attendance_device',
        entityId: id,
        summary: `Attendance device "${r.rows[0]!.name}" ${i.isActive === false ? 'switched off' : i.isActive ? 'switched on' : 'changed'}`,
      });
    });
  }

  rotateToken(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const d = (
        await tx.query(`SELECT name, protocol FROM attendance_devices WHERE id = $1`, [id])
      ).rows[0];
      if (!d) throw fail('NOT_FOUND', 404, 'That device was not found');
      if (d.protocol !== 'push')
        throw fail(
          'NO_TOKEN',
          409,
          'This device is recognised by its serial number and has no token',
        );
      const t = makeToken(id, tenantId);
      await tx.query(
        `UPDATE attendance_devices SET token_hash = $2, token_prefix = $3 WHERE id = $1`,
        [id, sha256Hex(t.token), t.prefix],
      );
      await this.audit.record(tx, {
        module: 'hr',
        action: 'attendance_device_token',
        category: 'security',
        entityType: 'attendance_device',
        entityId: id,
        summary: `New token issued for attendance device "${d.name}"`,
      });
      return { token: t.token };
    });
  }

  remove(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query<{ name: string }>(
        `DELETE FROM attendance_devices WHERE id = $1 RETURNING name`,
        [id],
      );
      if (!r.rowCount) throw fail('NOT_FOUND', 404, 'That device was not found');
      await this.audit.record(tx, {
        module: 'hr',
        action: 'attendance_device_removed',
        category: 'security',
        entityType: 'attendance_device',
        entityId: id,
        summary: `Attendance device "${r.rows[0]!.name}" removed`,
      });
    });
  }

  /** After HR corrects staff numbers, punches that matched nobody are matched again. */
  rematch(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query<{ employee_id: string; punched_at: Date }>(
        `UPDATE attendance_punches p SET employee_id = e.id
           FROM employees e
          WHERE p.employee_id IS NULL AND lower(btrim(e.staff_no)) = lower(btrim(p.pin))
          RETURNING p.employee_id, p.punched_at`,
      );
      const days = new Set(
        r.rows.map((x) => `${x.employee_id}|${lagosDate(new Date(x.punched_at))}`),
      );
      for (const k of days) {
        const [emp, day] = k.split('|');
        await this.applyDay(tx, tenantId, emp!, day!);
      }
      return { matched: r.rowCount ?? 0 };
    });
  }

  // ------------------------------------------------------------ receiving punches

  /** A push device, from its token. */
  async deviceByToken(token: string): Promise<{ tenantId: string; deviceId: string }> {
    const m = TOKEN.exec(token);
    const ids = m ? Buffer.from(m[1]!, 'base64url') : null;
    if (!ids || ids.length !== 32)
      throw fail('INVALID_DEVICE_TOKEN', 401, 'This device token is not valid');
    const deviceId = uuidOf(ids.subarray(0, 16));
    const tenantId = uuidOf(ids.subarray(16));
    const ok = await this.db.forTenant(tenantId, async (tx) => {
      const d = (
        await tx.query(
          `SELECT token_hash, is_active FROM attendance_devices WHERE id = $1 AND protocol = 'push'`,
          [deviceId],
        )
      ).rows[0];
      return Boolean(d?.is_active && d.token_hash && safeEqual(d.token_hash, sha256Hex(token)));
    });
    if (!ok)
      throw fail(
        'INVALID_DEVICE_TOKEN',
        401,
        'This device token is not valid or the device is off',
      );
    return { tenantId, deviceId };
  }

  /**
   * A ZKTeco device, from its serial number. Devices on the ADMS protocol send nothing else, so the serial number
   * is looked up across the platform; only a registered device that is switched on is accepted.
   */
  async deviceBySerial(serial: string): Promise<{ tenantId: string; deviceId: string } | null> {
    if (!/^[A-Za-z0-9-]{4,40}$/.test(serial)) return null;
    const platform = this.refs.get(PlatformDbService, { strict: false });
    if (!platform.enabled) return null;
    const d = await platform.tx(
      async (tx) =>
        (
          await tx.query<{ id: string; tenant_id: string }>(
            `SELECT id, tenant_id FROM attendance_devices
            WHERE upper(serial_number) = upper($1) AND protocol = 'zkteco' AND is_active`,
            [serial],
          )
        ).rows[0],
    );
    return d ? { tenantId: d.tenant_id, deviceId: d.id } : null;
  }

  async seen(tenantId: string, deviceId: string) {
    await this.db.forTenant(tenantId, (tx) =>
      tx.query(
        `UPDATE attendance_devices SET last_seen_at = now()
          WHERE id = $1 AND (last_seen_at IS NULL OR last_seen_at < now() - interval '1 minute')`,
        [deviceId],
      ),
    );
  }

  /** Stores punches and brings the attendance of each employee and day they touch up to date. */
  ingest(tenantId: string, deviceId: string, punches: Punch[]) {
    return this.db.forTenant(tenantId, async (tx) => {
      const staff = new Map(
        (
          await tx.query<{ id: string; staff_no: string }>(
            `SELECT id, staff_no FROM employees WHERE status <> 'exited'`,
          )
        ).rows.map((e) => [e.staff_no.trim().toLowerCase(), e.id]),
      );
      let stored = 0;
      let unmatched = 0;
      const days = new Set<string>();
      for (const p of punches) {
        const employeeId = staff.get(p.pin.trim().toLowerCase()) ?? null;
        const r = await tx.query(
          `INSERT INTO attendance_punches (id, tenant_id, device_id, pin, employee_id, punched_at, raw)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (device_id, pin, punched_at) DO NOTHING`,
          [
            randomUUID(),
            tenantId,
            deviceId,
            p.pin.trim(),
            employeeId,
            p.at.toISOString(),
            p.raw?.slice(0, 300) ?? null,
          ],
        );
        if (!r.rowCount) continue;
        stored++;
        if (employeeId) days.add(`${employeeId}|${lagosDate(p.at)}`);
        else unmatched++;
      }
      for (const k of days) {
        const [emp, day] = k.split('|');
        await this.applyDay(tx, tenantId, emp!, day!);
      }
      await tx.query(
        `UPDATE attendance_devices SET last_seen_at = now(), last_punch_at = GREATEST(COALESCE(last_punch_at, $2), $2) WHERE id = $1`,
        [
          deviceId,
          (punches.length
            ? new Date(Math.max(...punches.map((p) => p.at.getTime())))
            : new Date()
          ).toISOString(),
        ],
      );
      return { received: punches.length, stored, duplicates: punches.length - stored, unmatched };
    });
  }

  /** One employee's day from their punches: first is clock-in, last is clock-out. Hand-entered records win. */
  private async applyDay(tx: Tx, tenantId: string, employeeId: string, day: string) {
    const span = (
      await tx.query<{ first: Date; last: Date; n: number }>(
        `SELECT min(punched_at) AS first, max(punched_at) AS last, count(*)::int AS n
           FROM attendance_punches
          WHERE employee_id = $1 AND (punched_at AT TIME ZONE 'Africa/Lagos')::date = $2::date`,
        [employeeId, day],
      )
    ).rows[0];
    if (!span?.first) return;
    const existing = (
      await tx.query<{ source: string }>(
        `SELECT source FROM attendance_records WHERE employee_id = $1 AND work_date = $2 FOR UPDATE`,
        [employeeId, day],
      )
    ).rows[0];
    if (existing?.source === 'manual') return;
    const clockIn = new Date(span.first);
    const clockOut = span.n > 1 ? new Date(span.last) : null;
    const shift = await this.hr.shiftForEmployee(tx, tenantId, employeeId);
    const e = evaluateAttendance(shift.rule, clockIn, clockOut);
    await tx.query(
      `INSERT INTO attendance_records
         (id, tenant_id, employee_id, work_date, shift_id, clock_in, clock_out, status,
          late_minutes, overtime_minutes, worked_minutes, source, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'device', NULL)
       ON CONFLICT (tenant_id, employee_id, work_date) DO UPDATE
          SET shift_id = EXCLUDED.shift_id, clock_in = EXCLUDED.clock_in, clock_out = EXCLUDED.clock_out,
              status = EXCLUDED.status, late_minutes = EXCLUDED.late_minutes,
              overtime_minutes = EXCLUDED.overtime_minutes, worked_minutes = EXCLUDED.worked_minutes,
              source = 'device', updated_at = now()`,
      [
        randomUUID(),
        tenantId,
        employeeId,
        day,
        shift.id,
        clockIn.toISOString(),
        clockOut?.toISOString() ?? null,
        e.status,
        e.lateMinutes,
        e.overtimeMinutes,
        e.workedMinutes,
      ],
    );
  }
}
