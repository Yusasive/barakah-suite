import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

const MAX_BYTES = 5 * 1024 * 1024;

function safeFileName(name: string): string {
  return name.replace(/[^\w.\- ]+/g, '_').trim() || 'document.bin';
}

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, q: { folderId?: string; category?: string; search?: string }) {
    return this.db.forTenant(tenantId, async (tx) => {
      const [{ rows: folders }, { rows: documents }] = await Promise.all([
        tx.query(
          `SELECT id, name, parent_id, created_at::text
             FROM document_folders
            ORDER BY name ASC`,
        ),
        tx.query(
          `SELECT d.id, d.folder_id, f.name AS folder_name, d.title, d.file_name, d.mime_type,
                  d.size_bytes, d.category, d.tags, d.related_entity_type, d.related_entity_id,
                  d.version, d.storage_ref, d.created_at::text, d.updated_at::text
             FROM tenant_documents d
             LEFT JOIN document_folders f ON f.id = d.folder_id
            WHERE ($1::uuid IS NULL OR d.folder_id = $1)
              AND ($2::text IS NULL OR d.category = $2)
              AND ($3::text IS NULL OR d.title ILIKE '%' || $3 || '%' OR d.file_name ILIKE '%' || $3 || '%')
            ORDER BY d.updated_at DESC`,
          [q.folderId ?? null, q.category ?? null, q.search ?? null],
        ),
      ]);
      return { folders, documents };
    });
  }

  async createFolder(tenantId: string, userId: string, input: { name: string; parentId?: string }) {
    return this.db.forTenant(tenantId, async (tx) => {
      if (input.parentId) {
        const { rows: parent } = await tx.query(`SELECT id FROM document_folders WHERE id = $1`, [
          input.parentId,
        ]);
        if (!parent.length) throw fail('FOLDER_NOT_FOUND', 404, 'Parent folder not found');
      }
      const id = randomUUID();
      const { rows } = await tx.query(
        `INSERT INTO document_folders (id, tenant_id, name, parent_id, created_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, parent_id, created_at::text`,
        [id, tenantId, input.name, input.parentId ?? null, userId],
      );
      await this.audit.record(tx, {
        module: 'documents',
        action: 'folder.created',
        entityType: 'document_folder',
        entityId: id,
        summary: `Created document folder ${input.name}`,
      });
      return rows[0];
    });
  }

  async createDocument(
    tenantId: string,
    userId: string,
    input: {
      folderId?: string;
      title: string;
      fileName: string;
      mimeType: string;
      contentBase64: string;
      category?: string;
      tags?: string[];
      relatedEntityType?: string;
      relatedEntityId?: string;
    },
  ) {
    const cleanB64 = input.contentBase64.replace(/^data:[^;]+;base64,/, '').trim();
    const buf = Buffer.from(cleanB64, 'base64');
    if (buf.byteLength === 0) throw fail('EMPTY_FILE', 400, 'Document content cannot be empty');
    if (buf.byteLength > MAX_BYTES) {
      throw fail('FILE_TOO_LARGE', 400, 'Document exceeds the 5 MB limit');
    }

    return this.db.forTenant(tenantId, async (tx) => {
      if (input.folderId) {
        const { rows: f } = await tx.query(`SELECT id FROM document_folders WHERE id = $1`, [
          input.folderId,
        ]);
        if (!f.length) throw fail('FOLDER_NOT_FOUND', 404, 'Folder not found');
      }
      const id = randomUUID();
      const storageRef = `tenant/${tenantId}/${id}/${randomBytes(4).toString('hex')}-${safeFileName(input.fileName)}`;
      const { rows } = await tx.query(
        `INSERT INTO tenant_documents
           (id, tenant_id, folder_id, title, file_name, mime_type, size_bytes, category, tags,
            related_entity_type, related_entity_id, version, storage_ref, content_base64, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, $12, $13, $14)
         RETURNING id, folder_id, title, file_name, mime_type, size_bytes, category, tags,
                   related_entity_type, related_entity_id, version, storage_ref, created_at::text`,
        [
          id,
          tenantId,
          input.folderId ?? null,
          input.title,
          safeFileName(input.fileName),
          input.mimeType,
          buf.byteLength,
          input.category ?? 'general',
          input.tags ?? [],
          input.relatedEntityType ?? null,
          input.relatedEntityId ?? null,
          storageRef,
          buf.toString('base64'),
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'documents',
        action: 'document.uploaded',
        entityType: 'tenant_document',
        entityId: id,
        summary: `Uploaded document "${input.title}" (${buf.byteLength} bytes)`,
      });
      return rows[0];
    });
  }

  async uploadNewVersion(
    tenantId: string,
    userId: string,
    id: string,
    input: { fileName?: string; mimeType?: string; contentBase64: string },
  ) {
    const cleanB64 = input.contentBase64.replace(/^data:[^;]+;base64,/, '').trim();
    const buf = Buffer.from(cleanB64, 'base64');
    if (buf.byteLength === 0) throw fail('EMPTY_FILE', 400, 'Document content cannot be empty');
    if (buf.byteLength > MAX_BYTES) {
      throw fail('FILE_TOO_LARGE', 400, 'Document exceeds the 5 MB limit');
    }

    return this.db.forTenant(tenantId, async (tx) => {
      const { rows: existing } = await tx.query(
        `SELECT id, title, file_name, mime_type, version FROM tenant_documents WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (!existing.length) throw fail('DOCUMENT_NOT_FOUND', 404, 'Document not found');
      const nextVersion = Number(existing[0].version) + 1;
      const nextName = safeFileName(input.fileName ?? existing[0].file_name);
      const storageRef = `tenant/${tenantId}/${id}/v${nextVersion}-${nextName}`;

      const { rows } = await tx.query(
        `UPDATE tenant_documents
            SET file_name = $2,
                mime_type = $3,
                size_bytes = $4,
                version = $5,
                storage_ref = $6,
                content_base64 = $7,
                uploaded_by = $8,
                updated_at = now()
          WHERE id = $1
          RETURNING id, title, file_name, mime_type, size_bytes, version, storage_ref, updated_at::text`,
        [
          id,
          nextName,
          input.mimeType ?? existing[0].mime_type,
          buf.byteLength,
          nextVersion,
          storageRef,
          buf.toString('base64'),
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'documents',
        action: 'document.versioned',
        entityType: 'tenant_document',
        entityId: id,
        summary: `Uploaded v${nextVersion} of "${existing[0].title}"`,
      });
      return rows[0];
    });
  }

  async download(tenantId: string, id: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, title, file_name, mime_type, content_base64 FROM tenant_documents WHERE id = $1`,
        [id],
      );
      if (!rows.length) throw fail('DOCUMENT_NOT_FOUND', 404, 'Document not found');
      const row = rows[0];
      return {
        fileName: row.file_name as string,
        mimeType: row.mime_type as string,
        buffer: Buffer.from(row.content_base64 as string, 'base64'),
      };
    });
  }
}
