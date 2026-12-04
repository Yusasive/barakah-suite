import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { BlobStorage } from '../files/blob-storage.js';
import { MalwareScanner } from '../files/malware-scanner.js';
import { actor } from '../org/org.guards.js';
import { checkUpload } from '../files/upload-policy.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

/**
 * What can carry documents, the table that proves the record exists (and belongs to this company), and who may look or add.
 * New modules (HR, payroll) join by adding a line here.
 */
export interface Attachable {
  table: string;
  read: string;
  write: string;
  /**
   * Who else may use it without the permission, decided per record: an employee's own KPI evidence, or their line manager's
   * view of it. Runs inside the company's transaction.
   */
  guard?: (tx: Tx, a: { userId: string }, id: string, mode: 'read' | 'write') => Promise<boolean>;
}

/** The employee is the signed-in person, or the person they report to. */
const ownOrManaged = (table: string) => async (tx: Tx, a: { userId: string }, id: string) =>
  Boolean(
    (
      await tx.query(
        `SELECT 1 FROM ${table} x JOIN employees e ON e.id = x.employee_id
           LEFT JOIN employees m ON m.id = e.manager_id
          WHERE x.id = $1 AND (e.user_id = $2 OR m.user_id = $2)`,
        [id, a.userId],
      )
    ).rowCount,
  );

export const ATTACHABLE: Record<string, Attachable> = {
  invoice: {
    table: 'sales_invoices',
    read: 'accounting:invoice:read',
    write: 'accounting:invoice:edit',
  },
  bill: { table: 'bills', read: 'accounting:bill:read', write: 'accounting:bill:edit' },
  requisition: {
    table: 'requisitions',
    read: 'accounting:requisition:read',
    write: 'accounting:requisition:create',
  },
  expense: {
    table: 'expense_claims',
    read: 'accounting:expense:read',
    write: 'accounting:expense:create',
  },
  supplier_payment: {
    table: 'supplier_payments',
    read: 'accounting:payment:read',
    write: 'accounting:payment:create',
  },
  employee: {
    table: 'employees',
    read: 'hr:employee:read',
    write: 'hr:employee:edit',
  },
  fixed_asset: {
    table: 'fixed_assets',
    read: 'assets:asset:read',
    write: 'assets:asset:edit',
  },
  project: {
    table: 'projects',
    read: 'projects:project:read',
    write: 'projects:project:edit',
  },
  item: {
    table: 'items',
    read: 'inventory:item:read',
    write: 'inventory:item:edit',
  },
  kyc: {
    table: 'kyc_verifications',
    read: 'funding:readiness:read',
    write: 'org:settings:edit',
  },
  // an applicant's CV, and their other documents: uploaded from the public application page, read by recruitment staff
  job_application_cv: {
    table: 'job_applications',
    read: 'hr:recruitment:read',
    write: 'hr:recruitment:edit',
  },
  job_application: {
    table: 'job_applications',
    read: 'hr:recruitment:read',
    write: 'hr:recruitment:edit',
  },
  // evidence for a KPI: added by the employee, seen by them, their line manager and HR
  appraisal_kpi: {
    table: 'appraisal_kpis',
    read: 'hr:appraisal:read',
    write: 'hr:appraisal:edit',
    guard: ownOrManaged('appraisal_kpis'),
  },
  funding_application: {
    table: 'funding_applications',
    read: 'funding:application:read',
    write: 'funding:application:create',
  },
};
export const MAX_ATTACHMENT_BASE64 = 14_000_000;

@Injectable()
export class AttachmentsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(BlobStorage) private readonly storage: BlobStorage,
    @Inject(MalwareScanner) private readonly scanner: MalwareScanner,
  ) {}

  private rule(type: string, mode: 'read' | 'write') {
    const r = ATTACHABLE[type];
    if (!r) throw fail('UNKNOWN_ENTITY', 404, 'Documents cannot be attached to that');
    if (!actor().permissions.has(r[mode]) && !r.guard)
      throw fail('FORBIDDEN', 403, 'You do not have permission to do this');
    return r;
  }

  /** For records with a per-record rule: refuses unless the permission is held or the rule lets this person in. */
  private async allowed(tx: Tx, r: Attachable, id: string, mode: 'read' | 'write') {
    const a = actor();
    if (a.permissions.has(r[mode])) return;
    if (r.guard && (await r.guard(tx, a, id, mode))) return;
    throw fail('FORBIDDEN', 403, 'You do not have permission to do this');
  }

  async list(type: string, id: string) {
    const r = this.rule(type, 'read');
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.allowed(tx, r, id, 'read');
      const rows = (
        await tx.query(
          `SELECT t.id, t.file_name, t.mime, t.size_bytes, t.uploaded_at,
                  t.scan_status, t.scan_result, u.name AS by
             FROM attachments t LEFT JOIN users u ON u.id = t.uploaded_by
            WHERE t.entity_type=$1 AND t.entity_id=$2 AND EXISTS (SELECT 1 FROM ${r.table} WHERE id=$2) ORDER BY t.uploaded_at`,
          [type, id],
        )
      ).rows;
      return {
        attachments: rows.map((x) => ({
          id: x.id as string,
          fileName: x.file_name as string,
          mime: x.mime as string,
          size: x.size_bytes as number,
          uploadedAt: x.uploaded_at as string,
          uploadedBy: (x.by as string | null) ?? null,
          scanStatus: (x.scan_status as 'pending' | 'clean' | 'infected' | 'failed') ?? 'clean',
          scanResult: (x.scan_result as string | null) ?? null,
        })),
      };
    });
  }

  async add(type: string, id: string, file: { name: string; dataBase64: string }) {
    const r = this.rule(type, 'write');
    const a = actor();
    return this.addFor({ tenantId: a.tenantId, userId: a.userId }, type, id, file, {
      check: (tx) => this.allowed(tx, r, id, 'write'),
    });
  }

  /**
   * Stores a file against a record without the caller's permission check: for code that has already decided the upload is
   * allowed (an applicant on the public application page, who has no account). Same type, size and malware rules.
   */
  async addFor(
    scope: { tenantId: string; userId: string | null },
    type: string,
    id: string,
    file: { name: string; dataBase64: string },
    opts: { check?: (tx: Tx) => Promise<void>; maxFiles?: number; maxBytes?: number } = {},
  ) {
    const r = ATTACHABLE[type];
    if (!r) throw fail('UNKNOWN_ENTITY', 404, 'Documents cannot be attached to that');
    const a = scope;
    const content = Buffer.from(file.dataBase64, 'base64');
    const ok = checkUpload('attachment', { name: file.name, size: content.length, content });
    const max = opts.maxBytes ?? 10 * 1024 * 1024;
    if (content.length > max)
      throw fail(
        'FILE_TOO_LARGE',
        422,
        `The file is too large. The limit is ${Math.round(max / 1024 / 1024)} MB`,
      );

    const attId = randomUUID();
    const useS3 = this.storage.provider === 's3';
    const storageKey = useS3 ? this.storage.buildKey(a.tenantId, type, id, attId, ok.ext) : null;
    if (useS3 && storageKey) {
      await this.storage.put(storageKey, content, ok.mime);
    }

    const scanStatus = this.scanner.enabled ? 'pending' : 'clean';
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        if (!(await tx.query(`SELECT 1 FROM ${r.table} WHERE id=$1`, [id])).rowCount)
          throw fail('NOT_FOUND', 404, 'That record was not found');
        if (opts.check) await opts.check(tx);
        const n = (
          await tx.query(
            `SELECT count(*)::int AS n FROM attachments WHERE entity_type=$1 AND entity_id=$2`,
            [type, id],
          )
        ).rows[0].n as number;
        const most = opts.maxFiles ?? 20;
        if (n >= most)
          throw fail(
            'TOO_MANY_FILES',
            422,
            `Up to ${most} document${most === 1 ? '' : 's'} can be attached here`,
          );
        await tx.query(
          `INSERT INTO attachments
             (id, tenant_id, entity_type, entity_id, file_name, mime, size_bytes, content,
              storage_provider, storage_key, scan_status, scanned_at, uploaded_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            attId,
            a.tenantId,
            type,
            id,
            ok.safeName,
            ok.mime,
            content.length,
            useS3 ? null : content,
            this.storage.provider,
            storageKey,
            scanStatus,
            scanStatus === 'clean' ? new Date().toISOString() : null,
            a.userId,
          ],
        );
        if (scanStatus === 'pending') {
          await tx.query(
            `INSERT INTO outbox_events (tenant_id, event_type, aggregate_type, aggregate_id, payload)
             VALUES ($1, 'attachment.uploaded', 'attachment', $2, $3::jsonb)`,
            [
              a.tenantId,
              attId,
              JSON.stringify({
                attachmentId: attId,
                entityType: type,
                entityId: id,
                fileName: ok.safeName,
                uploadedBy: a.userId,
              }),
            ],
          );
        }
        await this.audit.record(tx, {
          module: 'accounting',
          action: 'document_attached',
          entityType: type,
          entityId: id,
          summary: `Document ${ok.safeName} attached`,
        });
        return {
          id: attId,
          fileName: ok.safeName,
          mime: ok.mime,
          size: content.length,
          scanStatus,
        };
      });
    } catch (err) {
      if (useS3 && storageKey) {
        await this.storage.delete(storageKey).catch(() => {});
      }
      throw err;
    }
  }

  async download(type: string, id: string, attId: string) {
    const r = this.rule(type, 'read');
    const a = actor();
    return this.downloadInternal(a.tenantId, type, id, attId, r.table, (tx) =>
      this.allowed(tx, r, id, 'read'),
    );
  }

  /** Used by authorised platform staff reviewers (e.g. funding review) to stream a tenant attachment safely. */
  async downloadForTenant(tenantId: string, type: string, id: string, attId: string) {
    const r = ATTACHABLE[type];
    if (!r) throw fail('UNKNOWN_ENTITY', 404, 'Documents cannot be attached to that');
    return this.downloadInternal(tenantId, type, id, attId, r.table);
  }

  private async downloadInternal(
    tenantId: string,
    type: string,
    id: string,
    attId: string,
    table: string,
    check?: (tx: Tx) => Promise<void>,
  ) {
    const meta = await this.db.forTenant(tenantId, async (tx) => {
      if (check) await check(tx);
      const x = (
        await tx.query(
          `SELECT file_name, mime, content, storage_provider, storage_key, scan_status
             FROM attachments
            WHERE id=$1 AND entity_type=$2 AND entity_id=$3 AND EXISTS (SELECT 1 FROM ${table} WHERE id=$3)`,
          [attId, type, id],
        )
      ).rows[0];
      if (!x) throw fail('NOT_FOUND', 404, 'Document not found');
      if (x.scan_status === 'infected') {
        throw fail(
          'FILE_QUARANTINED',
          409,
          'This file was quarantined because malware was detected',
        );
      }
      if (x.scan_status === 'pending') {
        throw fail(
          'FILE_SCAN_PENDING',
          423,
          'This file is still being scanned for malware. Please try again in a moment.',
        );
      }
      if (x.scan_status === 'failed') {
        throw fail('FILE_SCAN_FAILED', 503, 'Malware scanning failed for this file');
      }
      return {
        fileName: x.file_name as string,
        mime: x.mime as string,
        content: x.content as Buffer | null,
        storageProvider: (x.storage_provider as 'db' | 's3') ?? 'db',
        storageKey: (x.storage_key as string | null) ?? null,
      };
    });
    const content =
      meta.storageProvider === 's3' && meta.storageKey
        ? await this.storage.get(meta.storageKey)
        : meta.content;
    if (!content) throw fail('NOT_FOUND', 404, 'Document content is no longer available');
    return { fileName: meta.fileName, mime: meta.mime, content };
  }

  async remove(type: string, id: string, attId: string) {
    const r = this.rule(type, 'write');
    const a = actor();
    const deleted = await this.db.forTenant(a.tenantId, async (tx) => {
      await this.allowed(tx, r, id, 'write');
      const d = await tx.query(
        `DELETE FROM attachments
          WHERE id=$1 AND entity_type=$2 AND entity_id=$3 AND EXISTS (SELECT 1 FROM ${r.table} WHERE id=$3)
          RETURNING file_name, storage_provider, storage_key`,
        [attId, type, id],
      );
      if (!d.rowCount) throw fail('NOT_FOUND', 404, 'Document not found');
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'document_removed',
        entityType: type,
        entityId: id,
        summary: `Document ${d.rows[0].file_name} removed`,
      });
      return d.rows[0] as {
        file_name: string;
        storage_provider: string | null;
        storage_key: string | null;
      };
    });
    if (deleted.storage_provider === 's3' && deleted.storage_key) {
      await this.storage.delete(deleted.storage_key).catch(() => {});
    }
  }

  /**
   * Scans a pending attachment inside a tenant transaction (called by the outbox worker on `attachment.uploaded`).
   * Clean files are marked `clean`; infected files are quarantined (bytes deleted) and audited (DOC-002).
   */
  async scanIn(
    tx: Tx,
    attachmentId: string,
  ): Promise<{
    status: 'clean' | 'infected' | 'skipped';
    signature: string | null;
    fileName?: string;
    uploadedBy?: string | null;
  }> {
    const row = (
      await tx.query(
        `SELECT id, file_name, entity_type, entity_id, content, storage_provider, storage_key, scan_status, uploaded_by
           FROM attachments WHERE id=$1 FOR UPDATE`,
        [attachmentId],
      )
    ).rows[0];
    if (!row || row.scan_status !== 'pending') {
      return { status: 'skipped', signature: null };
    }
    const bytes =
      row.storage_provider === 's3' && row.storage_key
        ? await this.storage.get(row.storage_key as string)
        : (row.content as Buffer | null);
    if (!bytes) {
      await tx.query(
        `UPDATE attachments SET scan_status='failed', scan_result='Missing blob', scanned_at=now() WHERE id=$1`,
        [attachmentId],
      );
      return { status: 'skipped', signature: null };
    }
    const outcome = await this.scanner.scan(bytes);
    if (outcome.clean) {
      await tx.query(
        `UPDATE attachments SET scan_status='clean', scan_result='OK', scanned_at=now() WHERE id=$1`,
        [attachmentId],
      );
      return {
        status: 'clean',
        signature: null,
        fileName: row.file_name as string,
        uploadedBy: (row.uploaded_by as string | null) ?? null,
      };
    }
    // Quarantine infected file: wipe bytes from DB & S3 and record security audit event
    await tx.query(
      `UPDATE attachments
          SET scan_status='infected', scan_result=$2, content=NULL, scanned_at=now()
        WHERE id=$1`,
      [attachmentId, outcome.signature ?? 'Malware detected'],
    );
    if (row.storage_provider === 's3' && row.storage_key) {
      await this.storage.delete(row.storage_key as string).catch(() => {});
    }
    await this.audit.record(tx, {
      module: 'security',
      action: 'attachment_quarantined',
      category: 'security',
      entityType: row.entity_type as string,
      entityId: row.entity_id as string,
      summary: `Quarantined infected file ${row.file_name} (${outcome.signature ?? 'malware'})`,
    });
    return {
      status: 'infected',
      signature: outcome.signature,
      fileName: row.file_name as string,
      uploadedBy: (row.uploaded_by as string | null) ?? null,
    };
  }
}
