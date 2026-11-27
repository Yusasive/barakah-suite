import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  AllowWhenReadOnly,
  RequirePermission,
  TenantMember,
} from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { DbService } from '../db/db.service.js';
import { NotificationsService } from './notifications.service.js';

const listQuery = z.object({
  unread: z.enum(['true', 'false']).default('false'),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().max(200).optional(),
});
const readBody = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) });
const prefsBody = z.object({ email: z.record(z.string(), z.boolean()) });

function who() {
  const c = currentContext();
  if (!c?.userId || !c.tenantId)
    throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
  return { userId: c.userId, tenantId: c.tenantId };
}

/** Every route runs scoped to the signed-in person as well as the company, so nobody can read a colleague's notifications. */
@Controller('notifications')
export class NotificationsController {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(NotificationsService) private readonly svc: NotificationsService,
  ) {}

  @Get()
  @TenantMember()
  async list(@Query(new ZodValidationPipe(listQuery)) q: z.infer<typeof listQuery>) {
    const w = who();
    return this.db.forTenant(
      w.tenantId,
      async (tx) => ({
        ...(await this.svc.list(tx, {
          unreadOnly: q.unread === 'true',
          limit: q.limit,
          cursor: q.cursor,
        })),
        unreadCount: await this.svc.unreadCount(tx),
      }),
      { userId: w.userId },
    );
  }

  @Get('unread-count')
  @TenantMember()
  async unread() {
    const w = who();
    return {
      unreadCount: await this.db.forTenant(w.tenantId, (tx) => this.svc.unreadCount(tx), {
        userId: w.userId,
      }),
    };
  }

  @Post('read')
  @AllowWhenReadOnly() // marking notifications read is not a business change: allowed while view-only
  @HttpCode(200)
  @TenantMember()
  async read(@Body(new ZodValidationPipe(readBody)) b: z.infer<typeof readBody>) {
    const w = who();
    return {
      updated: await this.db.forTenant(w.tenantId, (tx) => this.svc.markRead(tx, b.ids), {
        userId: w.userId,
      }),
    };
  }

  @Post('read-all')
  @AllowWhenReadOnly() // marking notifications read is not a business change: allowed while view-only
  @HttpCode(200)
  @TenantMember()
  async readAll() {
    const w = who();
    return {
      updated: await this.db.forTenant(w.tenantId, (tx) => this.svc.markRead(tx, 'all'), {
        userId: w.userId,
      }),
    };
  }

  @Get('preferences')
  @TenantMember()
  prefs() {
    const w = who();
    return this.db.forTenant(w.tenantId, (tx) => this.svc.preferences(tx, w.userId), {
      userId: w.userId,
    });
  }

  @Put('preferences')
  @AllowWhenReadOnly() // marking notifications read is not a business change: allowed while view-only
  @HttpCode(204)
  @TenantMember()
  async setPrefs(@Body(new ZodValidationPipe(prefsBody)) b: z.infer<typeof prefsBody>) {
    const w = who();
    await this.db.forTenant(
      w.tenantId,
      (tx) => this.svc.setPreferences(tx, w.tenantId, w.userId, b.email),
      { userId: w.userId },
    );
  }
}

/** Delivery status of the company's e-mails (PRD NOTIF-002). Subjects and outcomes only, never bodies. */
@Controller('org/email-log')
export class EmailLogController {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  @Get()
  @RequirePermission('org:settings:read')
  async list(@Query('status') status?: string) {
    const w = who();
    return this.db.forTenant(w.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT id, to_email, kind, subject, status, attempts, last_error, created_at, sent_at FROM email_log WHERE ($1::text IS NULL OR status=$1) ORDER BY created_at DESC LIMIT 100`,
        [
          status && ['queued', 'sent', 'failed', 'dead', 'bounced'].includes(status)
            ? status
            : null,
        ],
      );
      return {
        data: r.rows.map((x) => ({
          id: x.id,
          to: x.to_email,
          kind: x.kind,
          subject: x.subject,
          status: x.status,
          attempts: x.attempts,
          error: x.last_error,
          createdAt: x.created_at,
          sentAt: x.sent_at,
        })),
      };
    });
  }
}
