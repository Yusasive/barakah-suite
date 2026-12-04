import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

function seqNo(prefix: string): string {
  return `${prefix}-${new Date().getUTCFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

@Injectable()
export class QhseService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async listIncidents(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, incident_no, title, incident_type, severity, occurred_at::text, location,
                description, people_involved, is_restricted, root_cause, corrective_action,
                action_owner, due_date::text, status, closed_at::text, created_at::text
           FROM qhse_incidents
          ORDER BY occurred_at DESC, created_at DESC`,
      );
      return { incidents: rows };
    });
  }

  async createIncident(
    tenantId: string,
    userId: string,
    input: {
      title: string;
      incidentType: 'safety' | 'health' | 'environment' | 'quality' | 'security' | 'near_miss';
      severity: 'low' | 'medium' | 'high' | 'critical';
      occurredAt: string;
      location: string;
      description: string;
      peopleInvolved?: string;
      isRestricted?: boolean;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      const incidentNo = seqNo('INC');
      const { rows } = await tx.query(
        `INSERT INTO qhse_incidents
           (id, tenant_id, incident_no, title, incident_type, severity, occurred_at, location,
            description, people_involved, is_restricted, reported_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id, incident_no, title, incident_type, severity, occurred_at::text, location, status, created_at::text`,
        [
          id,
          tenantId,
          incidentNo,
          input.title,
          input.incidentType,
          input.severity,
          input.occurredAt,
          input.location,
          input.description,
          input.peopleInvolved ?? null,
          input.isRestricted ?? false,
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'qhse',
        action: 'incident.reported',
        entityType: 'qhse_incident',
        entityId: id,
        summary: `Reported QHSE incident ${incidentNo} (${input.severity}): ${input.title}`,
      });
      return rows[0];
    });
  }

  async updateIncident(
    tenantId: string,
    id: string,
    input: {
      status?: 'reported' | 'investigating' | 'capa_assigned' | 'closed';
      rootCause?: string;
      correctiveAction?: string;
      actionOwner?: string;
      dueDate?: string;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE qhse_incidents
            SET status = COALESCE($2, status),
                root_cause = COALESCE($3, root_cause),
                corrective_action = COALESCE($4, corrective_action),
                action_owner = COALESCE($5, action_owner),
                due_date = COALESCE($6::date, due_date),
                closed_at = CASE WHEN $2 = 'closed' THEN now() ELSE closed_at END,
                updated_at = now()
          WHERE id = $1
          RETURNING id, incident_no, title, status, root_cause, corrective_action, action_owner, due_date::text, closed_at::text`,
        [
          id,
          input.status ?? null,
          input.rootCause ?? null,
          input.correctiveAction ?? null,
          input.actionOwner ?? null,
          input.dueDate ?? null,
        ],
      );
      if (!rows.length) throw fail('INCIDENT_NOT_FOUND', 404, 'Incident not found');
      await this.audit.record(tx, {
        module: 'qhse',
        action: 'incident.updated',
        entityType: 'qhse_incident',
        entityId: id,
        summary: `Updated QHSE incident ${rows[0].incident_no} (${rows[0].status})`,
        changes: input,
      });
      return rows[0];
    });
  }

  async listAudits(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, audit_no, title, scope, criteria, auditor_name, audit_date::text,
                findings, non_conformities_count, corrective_plan, due_date::text, status, created_at::text
           FROM qhse_audits
          ORDER BY audit_date DESC, created_at DESC`,
      );
      return { audits: rows };
    });
  }

  async createAudit(
    tenantId: string,
    userId: string,
    input: {
      title: string;
      scope: string;
      criteria: string;
      auditorName: string;
      auditDate: string;
      dueDate?: string;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      const auditNo = seqNo('AUD');
      const { rows } = await tx.query(
        `INSERT INTO qhse_audits
           (id, tenant_id, audit_no, title, scope, criteria, auditor_name, audit_date, due_date, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, audit_no, title, scope, criteria, auditor_name, audit_date::text, status, created_at::text`,
        [
          id,
          tenantId,
          auditNo,
          input.title,
          input.scope,
          input.criteria,
          input.auditorName,
          input.auditDate,
          input.dueDate ?? null,
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'qhse',
        action: 'audit.created',
        entityType: 'qhse_audit',
        entityId: id,
        summary: `Scheduled QHSE audit ${auditNo}: ${input.title}`,
      });
      return rows[0];
    });
  }

  async updateAudit(
    tenantId: string,
    id: string,
    input: {
      status?: 'planned' | 'in_progress' | 'completed' | 'closed';
      findings?: string;
      nonConformitiesCount?: number;
      correctivePlan?: string;
      dueDate?: string;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE qhse_audits
            SET status = COALESCE($2, status),
                findings = COALESCE($3, findings),
                non_conformities_count = COALESCE($4, non_conformities_count),
                corrective_plan = COALESCE($5, corrective_plan),
                due_date = COALESCE($6::date, due_date),
                updated_at = now()
          WHERE id = $1
          RETURNING id, audit_no, title, status, findings, non_conformities_count, corrective_plan, due_date::text`,
        [
          id,
          input.status ?? null,
          input.findings ?? null,
          input.nonConformitiesCount ?? null,
          input.correctivePlan ?? null,
          input.dueDate ?? null,
        ],
      );
      if (!rows.length) throw fail('AUDIT_NOT_FOUND', 404, 'QHSE audit not found');
      await this.audit.record(tx, {
        module: 'qhse',
        action: 'audit.updated',
        entityType: 'qhse_audit',
        entityId: id,
        summary: `Updated QHSE audit ${rows[0].audit_no} (${rows[0].status})`,
        changes: input,
      });
      return rows[0];
    });
  }
}
