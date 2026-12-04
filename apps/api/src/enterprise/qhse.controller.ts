import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { TenantMember } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { QhseService } from './qhse.service.js';

const uuid = new ParseUUIDPipe();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

const createIncidentSchema = z
  .object({
    title: z.string().trim().min(3).max(160),
    incidentType: z.enum(['safety', 'health', 'environment', 'quality', 'security', 'near_miss']),
    severity: z.enum(['low', 'medium', 'high', 'critical']),
    occurredAt: isoDate,
    location: z.string().trim().min(2).max(160),
    description: z.string().trim().min(5).max(2000),
    peopleInvolved: z.string().trim().max(400).optional(),
    isRestricted: z.boolean().optional(),
  })
  .strict();

const updateIncidentSchema = z
  .object({
    status: z.enum(['reported', 'investigating', 'capa_assigned', 'closed']).optional(),
    rootCause: z.string().trim().max(1500).optional(),
    correctiveAction: z.string().trim().max(1500).optional(),
    actionOwner: z.string().trim().max(120).optional(),
    dueDate: isoDate.optional(),
  })
  .strict();

const createAuditSchema = z
  .object({
    title: z.string().trim().min(3).max(160),
    scope: z.string().trim().min(2).max(400),
    criteria: z.string().trim().min(2).max(400),
    auditorName: z.string().trim().min(2).max(120),
    auditDate: isoDate,
    dueDate: isoDate.optional(),
  })
  .strict();

const updateAuditSchema = z
  .object({
    status: z.enum(['planned', 'in_progress', 'completed', 'closed']).optional(),
    findings: z.string().trim().max(2000).optional(),
    nonConformitiesCount: z.coerce.number().int().min(0).max(500).optional(),
    correctivePlan: z.string().trim().max(2000).optional(),
    dueDate: isoDate.optional(),
  })
  .strict();

@Controller('qhse')
@TenantMember()
export class QhseController {
  constructor(@Inject(QhseService) private readonly svc: QhseService) {}

  @Get('incidents')
  listIncidents() {
    return this.svc.listIncidents(actor().tenantId);
  }

  @Post('incidents')
  createIncident(
    @Body(new ZodValidationPipe(createIncidentSchema)) body: z.infer<typeof createIncidentSchema>,
  ) {
    const a = actor();
    return this.svc.createIncident(a.tenantId, a.userId, body);
  }

  @Patch('incidents/:id')
  updateIncident(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateIncidentSchema)) body: z.infer<typeof updateIncidentSchema>,
  ) {
    return this.svc.updateIncident(actor().tenantId, id, body);
  }

  @Get('audits')
  listAudits() {
    return this.svc.listAudits(actor().tenantId);
  }

  @Post('audits')
  createAudit(
    @Body(new ZodValidationPipe(createAuditSchema)) body: z.infer<typeof createAuditSchema>,
  ) {
    const a = actor();
    return this.svc.createAudit(a.tenantId, a.userId, body);
  }

  @Patch('audits/:id')
  updateAudit(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateAuditSchema)) body: z.infer<typeof updateAuditSchema>,
  ) {
    return this.svc.updateAudit(actor().tenantId, id, body);
  }
}
