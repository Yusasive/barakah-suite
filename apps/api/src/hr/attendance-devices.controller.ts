import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { Public } from '../common/public.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { AttendanceDevicesService, type Punch } from './attendance-devices.service.js';

const uuid = new ParseUUIDPipe();
const createSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    protocol: z.enum(['zkteco', 'push']),
    serialNumber: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{4,40}$/, 'Letters, digits and dashes, as printed on the device')
      .optional(),
  })
  .strict();
const updateSchema = z
  .object({ name: z.string().trim().min(1).max(80).optional(), isActive: z.boolean().optional() })
  .strict();

/** A time from a device: ISO with an offset, or "YYYY-MM-DD HH:mm:ss" in Lagos time, as most devices send. */
export function deviceTime(s: string): Date | null {
  const t = s.trim();
  const local = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/.exec(t);
  const d = local ? new Date(`${local[1]}T${local[2]}+01:00`) : new Date(t);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Lines of a ZKTeco ATTLOG upload: user ID, time, then status codes, separated by tabs. */
export function parseAttlog(body: string): Punch[] {
  const out: Punch[] = [];
  for (const line of body.split(/\r?\n/)) {
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const pin = parts[0]!.trim();
    const at = deviceTime(parts[1]!);
    if (!pin || pin.length > 40 || !at) continue;
    out.push({ pin, at, raw: line.slice(0, 300) });
  }
  return out;
}

const pushSchema = z
  .object({
    punches: z
      .array(
        z
          .object({
            userId: z.string().trim().min(1).max(40),
            time: z.string().max(40),
          })
          .strict(),
      )
      .min(1)
      .max(1000),
  })
  .strict();

/** Registering devices, in the company's settings (settings gap). */
@Controller('hr/attendance-devices')
@RequireModule('hr')
export class AttendanceDevicesController {
  constructor(
    @Inject(AttendanceDevicesService) private readonly devices: AttendanceDevicesService,
  ) {}

  @Get()
  @RequirePermission('hr:attendance:read')
  list() {
    return this.devices.list(actor().tenantId);
  }

  @Post()
  @RequirePermission('org:settings:edit')
  create(@Body(new ZodValidationPipe(createSchema)) b: z.infer<typeof createSchema>) {
    return this.devices.create(actor(), b);
  }

  @Patch(':id')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  async update(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateSchema)) b: z.infer<typeof updateSchema>,
  ) {
    await this.devices.update(actor().tenantId, id, b);
  }

  @Post(':id/token')
  @HttpCode(200)
  @RequirePermission('org:settings:edit')
  rotate(@Param('id', uuid) id: string) {
    return this.devices.rotateToken(actor().tenantId, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  async remove(@Param('id', uuid) id: string) {
    await this.devices.remove(actor().tenantId, id);
  }

  @Post('rematch')
  @HttpCode(200)
  @RequirePermission('hr:attendance:create')
  rematch() {
    return this.devices.rematch(actor().tenantId);
  }
}

/**
 * Where devices send punches. Neither route uses a member's sign-in: a push device presents its own token, and a
 * ZKTeco device on the ADMS protocol is recognised by its registered serial number.
 */
@Controller()
@Public()
export class DevicePunchesController {
  constructor(
    @Inject(AttendanceDevicesService) private readonly devices: AttendanceDevicesService,
  ) {}

  @Post('devices/attendance/punches')
  @HttpCode(200)
  @RateLimit({ name: 'device-punches', limit: 120, windowSeconds: 60, by: 'ip' })
  async push(
    @Req() req: Request,
    @Body(new ZodValidationPipe(pushSchema)) b: z.infer<typeof pushSchema>,
  ) {
    const token = req.header('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) throw new DomainError('INVALID_DEVICE_TOKEN', 401, 'Send the device token');
    const d = await this.devices.deviceByToken(token);
    const punches: Punch[] = [];
    const rejected: number[] = [];
    b.punches.forEach((p, i) => {
      const at = deviceTime(p.time);
      if (at && at.getTime() < Date.now() + 10 * 60_000) punches.push({ pin: p.userId, at });
      else rejected.push(i);
    });
    const r = await this.devices.ingest(d.tenantId, d.deviceId, punches);
    return { ...r, rejected };
  }

  // ---- ZKTeco ADMS ("push SDK"): the device's Cloud Server setting points at this API

  @Get('iclock/cdata')
  @Header('content-type', 'text/plain')
  @RateLimit({ name: 'iclock', limit: 120, windowSeconds: 60, by: 'ip' })
  async handshake(@Query('SN') sn: string | undefined, @Res({ passthrough: true }) res: Response) {
    const d = sn ? await this.devices.deviceBySerial(sn) : null;
    if (!d) {
      res.status(401);
      return 'Unknown device';
    }
    await this.devices.seen(d.tenantId, d.deviceId);
    return [
      `GET OPTION FROM: ${sn}`,
      'ATTLOGStamp=None',
      'OPERLOGStamp=9999',
      'ATTPHOTOStamp=None',
      'ErrorDelay=30',
      'Delay=10',
      'TransTimes=00:00;14:05',
      'TransInterval=1',
      'TransFlag=TransData AttLog',
      'TimeZone=1',
      'Realtime=1',
      'Encrypt=None',
    ].join('\n');
  }

  @Post('iclock/cdata')
  @HttpCode(200)
  @Header('content-type', 'text/plain')
  @RateLimit({ name: 'iclock', limit: 120, windowSeconds: 60, by: 'ip' })
  async upload(
    @Query('SN') sn: string | undefined,
    @Query('table') table: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const d = sn ? await this.devices.deviceBySerial(sn) : null;
    if (!d) {
      res.status(401);
      return 'Unknown device';
    }
    if (table !== 'ATTLOG') {
      // user lists, photos and operation logs are acknowledged and not kept
      await this.devices.seen(d.tenantId, d.deviceId);
      return 'OK';
    }
    const body = typeof req.body === 'string' ? req.body : '';
    const punches = parseAttlog(body).filter((p) => p.at.getTime() < Date.now() + 10 * 60_000);
    const r = await this.devices.ingest(d.tenantId, d.deviceId, punches);
    return `OK: ${r.received}`;
  }

  @Get('iclock/getrequest')
  @Header('content-type', 'text/plain')
  @RateLimit({ name: 'iclock', limit: 120, windowSeconds: 60, by: 'ip' })
  async poll(@Query('SN') sn: string | undefined, @Res({ passthrough: true }) res: Response) {
    const d = sn ? await this.devices.deviceBySerial(sn) : null;
    if (!d) {
      res.status(401);
      return 'Unknown device';
    }
    await this.devices.seen(d.tenantId, d.deviceId);
    return 'OK';
  }

  @Post('iclock/devicecmd')
  @HttpCode(200)
  @Header('content-type', 'text/plain')
  @RateLimit({ name: 'iclock', limit: 120, windowSeconds: 60, by: 'ip' })
  ack() {
    return 'OK';
  }
}
