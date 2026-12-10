import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '../../common/domain-error.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { StaffProfile } from './platform-auth.service.js';
import { PlatformDbService, type PTx } from './platform-db.service.js';

export interface TermsDraftInput {
  title: string;
  lead?: string | null;
  body: string;
}

interface Row {
  id: string;
  version: string | null;
  status: 'draft' | 'published' | 'superseded';
  title: string;
  lead: string | null;
  body: string;
  change_note: string | null;
  updated_at: string;
  published_at: string | null;
  editor_name: string | null;
  publisher_name: string | null;
  consent_count: number;
}

const SELECT = `
  SELECT v.id, v.version, v.status, v.title, v.lead, v.body, v.change_note,
         v.updated_at::text, v.published_at::text,
         eu.name AS editor_name, pu.name AS publisher_name,
         (SELECT COUNT(*)::int FROM tenants t
           WHERE t.funding_financial_consent AND t.funding_consent_version = v.version) AS consent_count
    FROM funding_terms_versions v
    LEFT JOIN platform_users eu ON eu.id = COALESCE(v.updated_by, v.created_by)
    LEFT JOIN platform_users pu ON pu.id = v.published_by`;

const view = (r: Row) => ({
  id: r.id,
  version: r.version,
  status: r.status,
  title: r.title,
  lead: r.lead,
  body: r.body,
  changeNote: r.change_note,
  updatedAt: r.updated_at,
  updatedBy: r.editor_name,
  publishedAt: r.published_at,
  publishedBy: r.publisher_name,
  /** businesses whose consent currently stands on this version */
  consentCount: r.consent_count,
});

/** The Funding Terms and Conditions, as staff edit and publish them. */
@Injectable()
export class FundingTermsService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  /** The version in force, the draft being edited (if any), and every earlier version. */
  async overview() {
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<Row>(
        `${SELECT} ORDER BY v.status = 'draft' DESC, v.published_at DESC NULLS LAST`,
      );
      return {
        published: rows.find((r) => r.status === 'published')
          ? view(rows.find((r) => r.status === 'published')!)
          : null,
        draft: rows.find((r) => r.status === 'draft')
          ? view(rows.find((r) => r.status === 'draft')!)
          : null,
        history: rows
          .filter((r) => r.status !== 'draft')
          .map((r) => {
            const { body: _b, lead: _l, ...rest } = view(r);
            return rest;
          }),
      };
    });
  }

  async version(version: string) {
    return this.db.tx(async (tx) => {
      const r = (await tx.query<Row>(`${SELECT} WHERE v.version = $1`, [version])).rows[0];
      if (!r) throw new DomainError('NOT_FOUND', 404, 'That version of the terms was not found.');
      return view(r);
    });
  }

  /** Saves the draft, starting one if there is none. */
  async saveDraft(staff: StaffProfile, input: TermsDraftInput, ip?: string) {
    return this.db.tx(async (tx) => {
      const cur = await this.lockedDraft(tx);
      const lead = input.lead?.trim() || null;
      if (cur) {
        await tx.query(
          `UPDATE funding_terms_versions
              SET title = $2, lead = $3, body = $4, updated_by = $5, updated_at = now()
            WHERE id = $1`,
          [cur.id, input.title.trim(), lead, input.body.trim(), staff.id],
        );
      } else {
        await tx.query(
          `INSERT INTO funding_terms_versions (status, title, lead, body, created_by, updated_by)
           VALUES ('draft', $1, $2, $3, $4, $4)`,
          [input.title.trim(), lead, input.body.trim(), staff.id],
        );
        await this.audit.record(tx, staff, {
          action: 'funding_terms.draft_started',
          entityType: 'funding_terms',
          summary: 'Started a new draft of the Funding Terms and Conditions',
          ip,
        });
      }
      const r = (await tx.query<Row>(`${SELECT} WHERE v.status = 'draft'`)).rows[0]!;
      return view(r);
    });
  }

  async discardDraft(staff: StaffProfile, ip?: string) {
    return this.db.tx(async (tx) => {
      const cur = await this.lockedDraft(tx);
      if (!cur) throw new DomainError('NOT_FOUND', 404, 'There is no draft to discard.');
      await tx.query(`DELETE FROM funding_terms_versions WHERE id = $1`, [cur.id]);
      await this.audit.record(tx, staff, {
        action: 'funding_terms.draft_discarded',
        entityType: 'funding_terms',
        summary: 'Discarded the draft of the Funding Terms and Conditions',
        ip,
      });
      return { ok: true };
    });
  }

  /**
   * Puts the draft in force. The version it replaces is kept, unchanged, as superseded: businesses
   * that agreed to it keep that agreement, and anyone agreeing from now on agrees to this one.
   */
  async publish(staff: StaffProfile, changeNote: string, ip?: string) {
    return this.db.tx(async (tx) => {
      const cur = await this.lockedDraft(tx);
      if (!cur) throw new DomainError('NOT_FOUND', 404, 'There is no draft to publish.');
      const prev = (
        await tx.query<{
          id: string;
          version: string;
          body: string;
          title: string;
          lead: string | null;
        }>(
          `SELECT id, version, body, title, lead FROM funding_terms_versions
            WHERE status = 'published' FOR UPDATE`,
        )
      ).rows[0];
      if (prev && prev.body === cur.body && prev.title === cur.title && prev.lead === cur.lead) {
        throw new DomainError(
          'NOTHING_CHANGED',
          409,
          'The draft is the same as the published terms. Change something, or discard the draft.',
        );
      }

      const version = await this.nextVersion(tx);
      if (prev) {
        await tx.query(`UPDATE funding_terms_versions SET status = 'superseded' WHERE id = $1`, [
          prev.id,
        ]);
      }
      await tx.query(
        `UPDATE funding_terms_versions
            SET status = 'published', version = $2, change_note = $3,
                published_at = now(), published_by = $4, updated_at = now()
          WHERE id = $1`,
        [cur.id, version, changeNote.trim(), staff.id],
      );
      await this.audit.record(tx, staff, {
        action: 'funding_terms.published',
        entityType: 'funding_terms',
        entityId: version,
        summary: `Published Funding Terms and Conditions ${version}${
          prev ? ` (replacing ${prev.version})` : ''
        }: ${changeNote.trim()}`,
        ip,
      });
      return { version };
    });
  }

  private async lockedDraft(tx: PTx) {
    return (
      await tx.query<{ id: string; body: string; title: string; lead: string | null }>(
        `SELECT id, body, title, lead FROM funding_terms_versions WHERE status = 'draft' FOR UPDATE`,
      )
    ).rows[0];
  }

  /** "2026.12-v3": the year and month published, and how many versions there have been. */
  private async nextVersion(tx: PTx): Promise<string> {
    const n = (
      await tx.query<{ n: number }>(
        `SELECT COUNT(*)::int + 1 AS n FROM funding_terms_versions WHERE status <> 'draft'`,
      )
    ).rows[0]!.n;
    const d = new Date();
    const stem = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}-v`;
    let k = n;
    // never reuse a name, even if versions were ever numbered by hand
    while (
      (await tx.query(`SELECT 1 FROM funding_terms_versions WHERE version = $1`, [`${stem}${k}`]))
        .rowCount
    )
      k++;
    return `${stem}${k}`;
  }
}
