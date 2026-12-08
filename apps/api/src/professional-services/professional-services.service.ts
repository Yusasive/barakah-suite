import { Inject, Injectable } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { EmailSender } from '../auth/email-sender.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PlatformAuditService } from '../platform/admin/platform-audit.service.js';
import type { StaffProfile } from '../platform/admin/platform-auth.service.js';
import { PlatformDbService } from '../platform/admin/platform-db.service.js';

export type ProfessionalRole = 'accountant' | 'lawyer';
export type RequestStatus = 'pending' | 'assigned' | 'in_progress' | 'completed' | 'cancelled';

function makeReference(): string {
  const year = new Date().getFullYear();
  const hex = randomBytes(3).toString('hex').toUpperCase();
  return `PSR-${year}-${hex}`;
}

@Injectable()
export class ProfessionalServicesService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PlatformDbService) private readonly pdb: PlatformDbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PlatformAuditService) private readonly platformAudit: PlatformAuditService,
    @Inject(EmailSender) private readonly mail: EmailSender,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  // ---- Tenant (User-End) ----

  async listForTenant(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const tenant = (
        await tx.query<{ name: string; state: string | null }>(
          `SELECT name, state FROM tenants WHERE id = $1`,
          [tenantId],
        )
      ).rows[0];

      const { rows } = await tx.query(
        `SELECT r.id, r.reference, r.professional_type, r.business_name,
                r.contact_name, r.contact_email, r.contact_phone, r.location,
                r.service_type, r.description, r.status, r.admin_notes,
                r.assigned_at::text, r.created_at::text, r.updated_at::text,
                p.id AS assigned_professional_id,
                p.full_name AS assigned_professional_name,
                p.firm_name AS assigned_professional_firm,
                p.email AS assigned_professional_email,
                p.phone AS assigned_professional_phone,
                p.qualifications AS assigned_professional_qualifications
           FROM professional_service_requests r
           LEFT JOIN professionals p ON p.id = r.assigned_professional_id
          ORDER BY r.created_at DESC`,
      );

      return {
        businessName: tenant?.name ?? '',
        defaultLocation: tenant?.state ?? '',
        requests: rows,
      };
    });
  }

  async createRequest(
    tenantId: string,
    userId: string,
    input: {
      professionalType: ProfessionalRole;
      contactName: string;
      contactEmail: string;
      contactPhone: string;
      location: string;
      serviceType: string;
      description: string;
      preferredProfessionalId?: string;
    },
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const tenant = (
        await tx.query<{ name: string }>(`SELECT name FROM tenants WHERE id = $1`, [tenantId])
      ).rows[0];
      const businessName = tenant?.name ?? 'Business';
      const id = randomUUID();
      const reference = makeReference();

      await tx.query(
        `INSERT INTO professional_service_requests (
           id, tenant_id, reference, professional_type, business_name,
           contact_name, contact_email, contact_phone, location,
           service_type, description, preferred_professional_id, requested_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          id,
          tenantId,
          reference,
          input.professionalType,
          businessName,
          input.contactName.trim(),
          input.contactEmail.trim().toLowerCase(),
          input.contactPhone.trim(),
          input.location.trim(),
          input.serviceType.trim(),
          input.description.trim(),
          input.preferredProfessionalId ?? null,
          userId,
        ],
      );

      await this.audit.record(tx, {
        module: 'org',
        action: 'professional_service.requested',
        category: 'data',
        entityType: 'professional_service_request',
        entityId: id,
        summary: `Submitted ${input.professionalType} request ${reference} (${input.serviceType.trim()})`,
      });

      return { id, reference, status: 'pending' as const, businessName };
    });
  }

  async cancelRequest(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const res = await tx.query<{ id: string; status: string; reference: string }>(
        `SELECT id, status, reference FROM professional_service_requests WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const row = res.rows[0];
      if (!row) throw new DomainError('NOT_FOUND', 404, 'Service request not found.');
      if (row.status !== 'pending') {
        throw new DomainError(
          'INVALID_STATE',
          409,
          'Only pending requests can be cancelled directly. Contact support for assigned requests.',
        );
      }
      await tx.query(
        `UPDATE professional_service_requests SET status = 'cancelled', updated_at = now() WHERE id = $1`,
        [id],
      );
      return { ok: true, status: 'cancelled' as const };
    });
  }

  // ---- Super Admin ----

  async adminListRequests(filters: {
    professionalType?: ProfessionalRole;
    status?: RequestStatus;
    from?: string;
    to?: string;
  }) {
    return this.pdb.tx(async (tx) => {
      const conds: string[] = [];
      const params: unknown[] = [];
      if (filters.professionalType) {
        params.push(filters.professionalType);
        conds.push(`r.professional_type = $${params.length}`);
      }
      if (filters.status) {
        params.push(filters.status);
        conds.push(`r.status = $${params.length}`);
      }
      if (filters.from) {
        params.push(filters.from);
        conds.push(`r.created_at::date >= $${params.length}::date`);
      }
      if (filters.to) {
        params.push(filters.to);
        conds.push(`r.created_at::date <= $${params.length}::date`);
      }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const { rows } = await tx.query(
        `SELECT r.id, r.tenant_id, r.reference, r.professional_type, r.business_name,
                r.contact_name, r.contact_email, r.contact_phone, r.location,
                r.service_type, r.description, r.status, r.admin_notes,
                r.assigned_professional_id, r.assigned_at::text,
                r.created_at::text, r.updated_at::text,
                t.state AS tenant_state,
                p.full_name AS assigned_professional_name,
                p.firm_name AS assigned_professional_firm,
                p.email AS assigned_professional_email,
                p.phone AS assigned_professional_phone
           FROM professional_service_requests r
           JOIN tenants t ON t.id = r.tenant_id
           LEFT JOIN professionals p ON p.id = r.assigned_professional_id
           ${where}
          ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC
          LIMIT 200`,
        params,
      );
      return { requests: rows };
    });
  }

  async adminListProfessionals(roleType?: ProfessionalRole) {
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, role_type, full_name, firm_name, email, phone, location,
                qualifications, specialisations, bio, is_verified, is_active, created_at::text
           FROM professionals
          WHERE ($1::text IS NULL OR role_type = $1)
          ORDER BY is_active DESC, full_name ASC`,
        [roleType ?? null],
      );
      return { professionals: rows };
    });
  }

  async adminCreateProfessional(
    staff: StaffProfile,
    input: {
      roleType: ProfessionalRole;
      fullName: string;
      firmName?: string;
      email: string;
      phone?: string;
      location?: string;
      qualifications?: string;
      specialisations?: string[];
      bio?: string;
      isVerified?: boolean;
    },
    ip?: string,
  ) {
    return this.pdb.tx(async (tx) => {
      const id = randomUUID();
      try {
        await tx.query(
          `INSERT INTO professionals (
             id, role_type, full_name, firm_name, email, phone, location,
             qualifications, specialisations, bio, is_verified, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            id,
            input.roleType,
            input.fullName.trim(),
            input.firmName?.trim() || null,
            input.email.trim().toLowerCase(),
            input.phone?.trim() || null,
            input.location?.trim() || null,
            input.qualifications?.trim() || null,
            input.specialisations ?? [],
            input.bio?.trim() || null,
            input.isVerified ?? true,
            staff.id,
          ],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw new DomainError('CONFLICT', 409, 'A professional with that email already exists.');
        }
        throw e;
      }

      await this.platformAudit.record(tx, staff, {
        action: 'professional.created',
        entityType: 'professional',
        entityId: id,
        summary: `Added ${input.roleType} ${input.fullName.trim()} to the professional directory`,
        ip,
      });

      return { id };
    });
  }

  async adminUpdateProfessional(
    staff: StaffProfile,
    id: string,
    input: {
      fullName?: string;
      firmName?: string | null;
      phone?: string | null;
      location?: string | null;
      qualifications?: string | null;
      specialisations?: string[];
      bio?: string | null;
      isVerified?: boolean;
      isActive?: boolean;
    },
    ip?: string,
  ) {
    return this.pdb.tx(async (tx) => {
      const res = await tx.query<{ id: string; full_name: string }>(
        `UPDATE professionals
            SET full_name = COALESCE($2, full_name),
                firm_name = CASE WHEN $3::boolean THEN $4 ELSE firm_name END,
                phone = CASE WHEN $5::boolean THEN $6 ELSE phone END,
                location = CASE WHEN $7::boolean THEN $8 ELSE location END,
                qualifications = CASE WHEN $9::boolean THEN $10 ELSE qualifications END,
                specialisations = COALESCE($11, specialisations),
                bio = CASE WHEN $12::boolean THEN $13 ELSE bio END,
                is_verified = COALESCE($14, is_verified),
                is_active = COALESCE($15, is_active),
                updated_at = now()
          WHERE id = $1
          RETURNING id, full_name`,
        [
          id,
          input.fullName?.trim() || null,
          input.firmName !== undefined,
          input.firmName?.trim() || null,
          input.phone !== undefined,
          input.phone?.trim() || null,
          input.location !== undefined,
          input.location?.trim() || null,
          input.qualifications !== undefined,
          input.qualifications?.trim() || null,
          input.specialisations ?? null,
          input.bio !== undefined,
          input.bio?.trim() || null,
          input.isVerified ?? null,
          input.isActive ?? null,
        ],
      );
      if (res.rows.length === 0) throw new DomainError('NOT_FOUND', 404, 'Professional not found.');
      await this.platformAudit.record(tx, staff, {
        action: 'professional.updated',
        entityType: 'professional',
        entityId: id,
        summary: `Updated professional ${res.rows[0]!.full_name}`,
        ip,
      });
      return { ok: true };
    });
  }

  async adminAssignProfessional(
    staff: StaffProfile,
    requestId: string,
    input: { professionalId: string; adminNotes?: string },
    ip?: string,
  ) {
    const details = await this.pdb.tx(async (tx) => {
      const reqRow = (
        await tx.query<{
          id: string;
          tenant_id: string;
          reference: string;
          professional_type: ProfessionalRole;
          business_name: string;
          contact_name: string;
          contact_email: string;
          contact_phone: string;
          location: string;
          service_type: string;
          description: string;
          requested_by: string | null;
        }>(`SELECT * FROM professional_service_requests WHERE id = $1 FOR UPDATE`, [requestId])
      ).rows[0];
      if (!reqRow) throw new DomainError('NOT_FOUND', 404, 'Service request not found.');

      const prof = (
        await tx.query<{
          id: string;
          role_type: ProfessionalRole;
          full_name: string;
          firm_name: string | null;
          email: string;
          phone: string | null;
          is_active: boolean;
        }>(
          `SELECT id, role_type, full_name, firm_name, email, phone, is_active FROM professionals WHERE id = $1`,
          [input.professionalId],
        )
      ).rows[0];
      if (!prof || !prof.is_active) {
        throw new DomainError(
          'NOT_FOUND',
          404,
          'Selected professional is not active or not found.',
        );
      }

      await tx.query(
        `UPDATE professional_service_requests
            SET assigned_professional_id = $2,
                assigned_by = $3,
                assigned_at = now(),
                status = 'assigned',
                admin_notes = COALESCE($4, admin_notes),
                updated_at = now()
          WHERE id = $1`,
        [requestId, prof.id, staff.id, input.adminNotes?.trim() || null],
      );

      await this.platformAudit.record(tx, staff, {
        action: 'professional_service.assigned',
        entityType: 'professional_service_request',
        entityId: requestId,
        summary: `Assigned ${prof.full_name} (${prof.role_type}) to ${reqRow.reference} for ${reqRow.business_name}`,
        ip,
      });

      return { reqRow, prof };
    });

    const { reqRow, prof } = details;
    const roleLabel = prof.role_type === 'accountant' ? 'Accountant' : 'Lawyer';

    // 1. Automated email notification to the assigned Accountant / Lawyer
    await this.mail
      .send({
        to: prof.email,
        subject: `New Barakah Suite Client Assignment · ${reqRow.reference}`,
        text: [
          `Hello ${prof.full_name},`,
          '',
          `You have been assigned to a new ${roleLabel} service request on Barakah Suite.`,
          '',
          `Reference: ${reqRow.reference}`,
          `Business Name: ${reqRow.business_name}`,
          `Contact Person: ${reqRow.contact_name}`,
          `Email: ${reqRow.contact_email}`,
          `Phone: ${reqRow.contact_phone}`,
          `Location: ${reqRow.location}`,
          `Service Required: ${reqRow.service_type}`,
          `Description: ${reqRow.description}`,
          '',
          'Please reach out to the client directly to begin the engagement.',
        ].join('\n'),
        kind: 'notification',
        token: reqRow.reference,
      })
      .catch(() => undefined);

    // 2. Automated confirmation email to the requesting user
    await this.mail
      .send({
        to: reqRow.contact_email,
        subject: `${roleLabel} Assigned to Your Request · ${reqRow.reference}`,
        text: [
          `Hello ${reqRow.contact_name},`,
          '',
          `A verified ${roleLabel} has been assigned to your Barakah Suite request (${reqRow.reference}).`,
          '',
          `Assigned Professional: ${prof.full_name}${prof.firm_name ? ` (${prof.firm_name})` : ''}`,
          `Email: ${prof.email}`,
          prof.phone ? `Phone: ${prof.phone}` : '',
          `Service: ${reqRow.service_type}`,
          '',
          'You can track your request status anytime under Settings → Professional Services.',
        ]
          .filter(Boolean)
          .join('\n'),
        kind: 'notification',
        token: reqRow.reference,
      })
      .catch(() => undefined);

    // 3. In-app notification to the requesting user
    if (reqRow.requested_by) {
      await this.db
        .forTenant(reqRow.tenant_id, (tx) =>
          this.notifications.create(tx, reqRow.tenant_id, {
            userId: reqRow.requested_by!,
            email: reqRow.contact_email,
            category: 'system',
            title: `${roleLabel} assigned (${reqRow.reference})`,
            body: `${prof.full_name}${prof.firm_name ? ` (${prof.firm_name})` : ''} has been assigned to your ${reqRow.service_type} request.`,
            link: '/settings/professional-services',
          }),
        )
        .catch(() => undefined);
    }

    return { ok: true, status: 'assigned' as const, assignedTo: prof.full_name };
  }

  async adminUpdateStatus(
    staff: StaffProfile,
    requestId: string,
    input: { status: RequestStatus; adminNotes?: string },
    ip?: string,
  ) {
    return this.pdb.tx(async (tx) => {
      const res = await tx.query<{ id: string; reference: string }>(
        `UPDATE professional_service_requests
            SET status = $2,
                admin_notes = COALESCE($3, admin_notes),
                updated_at = now()
          WHERE id = $1
          RETURNING id, reference`,
        [requestId, input.status, input.adminNotes?.trim() || null],
      );
      const row = res.rows[0];
      if (!row) throw new DomainError('NOT_FOUND', 404, 'Service request not found.');

      await this.platformAudit.record(tx, staff, {
        action: 'professional_service.status_updated',
        entityType: 'professional_service_request',
        entityId: requestId,
        summary: `Updated professional service request ${row.reference} to ${input.status}`,
        ip,
      });

      return { ok: true, status: input.status };
    });
  }
}
