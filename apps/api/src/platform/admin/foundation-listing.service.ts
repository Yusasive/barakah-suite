import { Inject, Injectable } from '@nestjs/common';
import { KYC_CRITERIA } from '@barakah/contracts';
import { DbService } from '../../db/db.service.js';
import type { StaffProfile } from './platform-auth.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformDbService } from './platform-db.service.js';

/** what a KYC decision meant for the organisation's place among the foundations businesses remit Zakah to */
export type ListingOutcome =
  | { listing: 'listed'; foundationId: string }
  | { listing: 'delisted' }
  | { listing: 'not_a_foundation' | 'kyc_incomplete' | 'unchanged' }
  | { listing: 'needs_bank_account'; message: string };

/**
 * A Zakah & Waqf organisation (a plan with the foundation module) is listed for businesses as soon as every mandatory
 * KYC check is approved: verified by Barakah is what businesses rely on when they remit Zakah. A rejected or revoked
 * check takes the listing down again. The organisation's own details are read in its own tenant (row-level security
 * keeps them there); the listing is the platform's record, written with the platform's connection.
 */
@Injectable()
export class FoundationListingService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PlatformDbService) private readonly pdb: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  async syncFromKyc(
    tenantId: string,
    staff: StaffProfile,
    decision: string,
    ip?: string,
  ): Promise<ListingOutcome> {
    const mandatory = KYC_CRITERIA.filter((c) => c.mandatory).map((c) => c.key as string);
    const facts = await this.db.forTenant(tenantId, async (tx) => {
      const org = (
        await tx.query<{
          name: string;
          email: string | null;
          phone: string | null;
          state: string | null;
        }>(`SELECT name, email, phone, state FROM tenants WHERE id = $1`, [tenantId])
      ).rows[0];
      const modules =
        (
          await tx.query<{ modules: string[] }>(
            `SELECT p.modules FROM subscriptions s
               JOIN plan_versions pv ON pv.id = s.plan_version_id
               JOIN plans p ON p.id = pv.plan_id
              WHERE s.tenant_id = $1`,
            [tenantId],
          )
        ).rows[0]?.modules ?? [];
      const kyc = (
        await tx.query<{
          criterion: string;
          status: string;
          reference_no: string | null;
          current: boolean;
        }>(
          `SELECT criterion, status, reference_no,
                  (expires_at IS NULL OR expires_at >= (now() AT TIME ZONE 'Africa/Lagos')::date) AS current
             FROM kyc_verifications WHERE tenant_id = $1`,
          [tenantId],
        )
      ).rows;
      // the account businesses pay Zakah into: the default bank account, else the first active one with a number
      const bank = (
        await tx.query<{
          bank_name: string | null;
          account_number: string;
          account_holder: string | null;
        }>(
          `SELECT bank_name, account_number, account_holder FROM bank_accounts
            WHERE tenant_id = $1 AND is_active AND account_number IS NOT NULL
            ORDER BY is_default DESC, created_at ASC LIMIT 1`,
          [tenantId],
        )
      ).rows[0];
      return { org, modules, kyc, bank };
    });

    if (!facts.org || !facts.modules.includes('foundation')) return { listing: 'not_a_foundation' };

    const approved = (k: string) =>
      facts.kyc.some((r) => r.criterion === k && r.status === 'approved' && r.current);
    const complete = mandatory.every(approved);

    return this.pdb.tx(async (tx) => {
      const existing = (
        await tx.query<{ id: string; status: string }>(
          `SELECT id, status FROM zakah_foundations WHERE organisation_tenant_id = $1 FOR UPDATE`,
          [tenantId],
        )
      ).rows[0];

      if (!complete) {
        // only a decision against it takes a listing down; a check still waiting for review leaves things as they are
        if (existing?.status === 'active' && (decision === 'rejected' || decision === 'revoked')) {
          await tx.query(`UPDATE zakah_foundations SET status = 'inactive' WHERE id = $1`, [
            existing.id,
          ]);
          await this.audit.record(tx, staff, {
            action: 'foundation.delisted',
            entityType: 'zakah_foundation',
            entityId: existing.id,
            summary: `Took ${facts.org!.name} off the foundation list: a KYC check was ${decision}.`,
            ip,
          });
          return { listing: 'delisted' };
        }
        return { listing: 'kyc_incomplete' };
      }

      if (existing) {
        // already listed (perhaps with details from an accreditation request): keep them, make sure it is on
        if (existing.status === 'active') return { listing: 'unchanged' };
        await tx.query(
          `UPDATE zakah_foundations SET status = 'active', approved_at = now(), approved_by = $2 WHERE id = $1`,
          [existing.id, staff.id],
        );
        await this.audit.record(tx, staff, {
          action: 'foundation.listed',
          entityType: 'zakah_foundation',
          entityId: existing.id,
          summary: `Listed ${facts.org!.name} again among the foundations: KYC is complete.`,
          ip,
        });
        return { listing: 'listed', foundationId: existing.id };
      }

      if (!facts.bank)
        return {
          listing: 'needs_bank_account',
          message: `${facts.org!.name} has completed KYC but has no bank account with a number in Banking, so businesses would have nowhere to send Zakah. It is listed as soon as one is added and KYC is reviewed again, or when it applies for accreditation.`,
        };

      const cac = facts.kyc.find((r) => r.criterion === 'cac_registration')?.reference_no ?? null;
      const id = (
        await tx.query<{ id: string }>(
          `INSERT INTO zakah_foundations
             (name, registration_no, email, phone, bank_name, bank_account_no, bank_account_name, focus,
              location, status, approved_at, approved_by, organisation_tenant_id)
           VALUES ($1, $2, $3, $4, $5, $6, COALESCE($10, $1), 'zakah_waqf', $7, 'active', now(), $8, $9)
           RETURNING id`,
          [
            facts.org!.name,
            cac,
            facts.org!.email,
            facts.org!.phone,
            facts.bank.bank_name ?? 'Bank',
            facts.bank.account_number,
            facts.org!.state,
            staff.id,
            tenantId,
            // the name the bank holds the account in, when the bank lookup gave one
            facts.bank.account_holder,
          ],
        )
      ).rows[0]!.id;
      await this.audit.record(tx, staff, {
        action: 'foundation.listed',
        entityType: 'zakah_foundation',
        entityId: id,
        summary: `Listed ${facts.org!.name} among the foundations businesses remit Zakah to: KYC is complete.`,
        ip,
      });
      return { listing: 'listed', foundationId: id };
    });
  }
}
