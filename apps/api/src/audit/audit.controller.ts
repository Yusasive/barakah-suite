import { Controller, Get, Header, Inject, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { auditExportSchema, auditQuerySchema } from '@barakah/contracts';
import { z } from 'zod';
import { RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { DbService } from '../db/db.service.js';
import { AuditService } from './audit.service.js';
import { csvRow } from './csv.js';

const tenant = () => {
  const t = currentContext()?.tenantId;
  if (!t) throw new DomainError('NO_COMPANY_SELECTED', 403, 'Choose a company to continue');
  return t;
};
const EXPORT_CAP = 100_000;

@Controller('org/audit-log')
export class AuditController {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermission('org:audit_log:read')
  list(@Query(new ZodValidationPipe(auditQuerySchema)) q: z.infer<typeof auditQuerySchema>) {
    return this.db
      .forTenant(tenant(), (tx) => this.audit.list(tx, q))
      .catch((e) => {
        if (e instanceof Error && e.message === 'bad cursor')
          throw new DomainError('VALIDATION_FAILED', 422, 'The page cursor is not valid');
        throw e;
      });
  }

  /** The areas and actions this business has recorded in the last year, for the log's filters. */
  @Get('filters')
  @RequirePermission('org:audit_log:read')
  filters() {
    return this.db.forTenant(tenant(), async (tx) => {
      const r = await tx.query<{ module: string; action: string }>(
        `SELECT DISTINCT module, action FROM audit_log
          WHERE created_at > now() - interval '365 days'
          ORDER BY module, action LIMIT 500`,
      );
      return {
        modules: [...new Set(r.rows.map((x) => x.module))],
        actions: r.rows.map((x) => ({ module: x.module, action: x.action })),
      };
    });
  }

  @Get('export')
  @RequirePermission('org:audit_log:export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(
    @Query(new ZodValidationPipe(auditExportSchema)) q: z.infer<typeof auditExportSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const rows = await this.db.forTenant(tenant(), async (tx) => {
      const out = [];
      let cursor: string | undefined;
      do {
        const page = await this.audit.list(tx, { ...q, limit: 200, cursor });
        out.push(...page.data);
        cursor = page.nextCursor ?? undefined;
      } while (cursor && out.length < EXPORT_CAP);
      await this.audit.record(tx, {
        module: 'org',
        action: 'export',
        category: 'security',
        entityType: 'audit_log',
        summary: `Exported the audit log from ${q.from} to ${q.to} (${out.length} entries)`,
      });
      return out;
    });
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="audit-log-${q.from}-to-${q.to}.csv"`,
    );
    return (
      csvRow([
        'time',
        'actor type',
        'actor id',
        'role',
        'module',
        'action',
        'category',
        'record type',
        'record id',
        'summary',
        'changes',
        'ip',
        'source',
        'request id',
      ]) +
      rows
        .map((r) =>
          csvRow([
            r.createdAt,
            r.actorType,
            r.actorId,
            r.actorRole,
            r.module,
            r.action,
            r.category,
            r.entityType,
            r.entityId,
            r.summary,
            r.changes,
            r.ip,
            r.source,
            r.requestId,
          ]),
        )
        .join('')
    );
  }
}
