import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';
import { actor } from '../org/org.guards.js';
import { checkUpload } from '../files/upload-policy.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

/**
 * What can carry documents, the table that proves the record exists (and belongs to this company), and who may look or add.
 * New modules (HR, payroll) join by adding a line here.
 */
export const ATTACHABLE: Record<string, { table: string; read: string; write: string }> = {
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
};
export const MAX_ATTACHMENT_BASE64 = 7_200_000;

@Injectable()
export class AttachmentsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private rule(type: string, mode: 'read' | 'write') {
    const r = ATTACHABLE[type];
    if (!r) throw fail('UNKNOWN_ENTITY', 404, 'Documents cannot be attached to that');
    if (!actor().permissions.has(r[mode]))
      throw fail('FORBIDDEN', 403, 'You do not have permission to do this');
    return r;
  }

  async list(type: string, id: string) {
    const r = this.rule(type, 'read');
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const rows = (
        await tx.query(
          `SELECT t.id, t.file_name, t.mime, t.size_bytes, t.uploaded_at, u.name AS by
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
        })),
      };
    });
  }

  async add(type: string, id: string, file: { name: string; dataBase64: string }) {
    const r = this.rule(type, 'write');
    const a = actor();
    const content = Buffer.from(file.dataBase64, 'base64');
    const ok = checkUpload('attachment', { name: file.name, size: content.length, content });
    if (content.length > 5 * 1024 * 1024)
      throw fail('FILE_TOO_LARGE', 422, 'The file is too large. The limit is 5 MB');
    return this.db.forTenant(a.tenantId, async (tx) => {
      if (!(await tx.query(`SELECT 1 FROM ${r.table} WHERE id=$1`, [id])).rowCount)
        throw fail('NOT_FOUND', 404, 'That record was not found');
      const n = (
        await tx.query(
          `SELECT count(*)::int AS n FROM attachments WHERE entity_type=$1 AND entity_id=$2`,
          [type, id],
        )
      ).rows[0].n as number;
      if (n >= 20)
        throw fail('TOO_MANY_FILES', 422, 'Up to 20 documents can be attached to one record');
      const attId = randomUUID();
      await tx.query(
        `INSERT INTO attachments (id, tenant_id, entity_type, entity_id, file_name, mime, size_bytes, content, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [attId, a.tenantId, type, id, ok.safeName, ok.mime, content.length, content, a.userId],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'document_attached',
        entityType: type,
        entityId: id,
        summary: `Document ${ok.safeName} attached`,
      });
      return { id: attId, fileName: ok.safeName, mime: ok.mime, size: content.length };
    });
  }

  async download(type: string, id: string, attId: string) {
    const r = this.rule(type, 'read');
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const x = (
        await tx.query(
          `SELECT file_name, mime, content FROM attachments WHERE id=$1 AND entity_type=$2 AND entity_id=$3 AND EXISTS (SELECT 1 FROM ${r.table} WHERE id=$3)`,
          [attId, type, id],
        )
      ).rows[0];
      if (!x) throw fail('NOT_FOUND', 404, 'Document not found');
      return {
        fileName: x.file_name as string,
        mime: x.mime as string,
        content: x.content as Buffer,
      };
    });
  }

  async remove(type: string, id: string, attId: string) {
    const r = this.rule(type, 'write');
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      const d = await tx.query(
        `DELETE FROM attachments WHERE id=$1 AND entity_type=$2 AND entity_id=$3 AND EXISTS (SELECT 1 FROM ${r.table} WHERE id=$3) RETURNING file_name`,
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
    });
  }
}
