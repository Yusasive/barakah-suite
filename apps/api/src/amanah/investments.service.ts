import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type {
  createInvestmentApplicationSchema,
  createInvestmentReferralSchema,
} from '@barakah/contracts';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService } from '../db/db.service.js';
import { AmanahService } from './amanah.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

@Injectable()
export class InvestmentsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AmanahService) private readonly amanah: AmanahService,
  ) {}

  async listOpenListings(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const snap = await this.amanah.computeAndPersistSnapshot(
        tx,
        tenantId,
        new Date().toISOString().slice(0, 10),
      );
      const { rows } = await tx.query<{
        id: string;
        title: string;
        description: string;
        listing_type: string;
        issuer: string;
        sector: string;
        geography: string;
        minimum_amount_kobo: string;
        target_amount_kobo: string;
        subscribed_amount_kobo: string;
        allow_oversubscription: boolean;
        expected_return_bps: number;
        risk_level: string;
        risk_disclosure: string;
        currency: string;
        start_date: string;
        end_date: string;
        min_amanah_score: number;
        require_kyc: boolean;
        prospectus_url: string | null;
        term_sheet_url: string | null;
        status: string;
      }>(
        `SELECT id, title, description, listing_type, issuer, sector, geography,
                minimum_amount_kobo::text, target_amount_kobo::text, subscribed_amount_kobo::text,
                allow_oversubscription, expected_return_bps, risk_level, risk_disclosure,
                currency, start_date::text, end_date::text, min_amanah_score, require_kyc,
                prospectus_url, term_sheet_url, status
           FROM investment_listings
          WHERE status = 'open'
          ORDER BY created_at DESC`,
      );

      return {
        listings: rows.map((l) => {
          const reasons: string[] = [];
          if (l.require_kyc && !snap.result.mandatoryKycComplete) {
            reasons.push('Mandatory KYC verification must be approved.');
          }
          if (snap.result.effectiveScore < l.min_amanah_score) {
            reasons.push(`Requires minimum Amanah Index of ${l.min_amanah_score}.`);
          }
          return {
            ...l,
            eligible: reasons.length === 0,
            ineligibleReasons: reasons,
          };
        }),
      };
    });
  }

  /** The ethical investment providers Barakah lists, for any business to browse. */
  async listProviders(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, name, kind, regulator, licence_no, shariah_board, description, website, contact_email,
                products, integration_status, is_active, sort_order
           FROM investment_providers
          WHERE is_active
          ORDER BY sort_order, lower(name)`,
      );
      return { providers: rows.map(providerOut) };
    });
  }

  async listMyReferrals(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT r.id, r.provider_id, p.name AS provider_name, r.product, r.amount_kobo::text,
                r.status, r.staff_note, r.created_at::text
           FROM investment_referrals r
           JOIN investment_providers p ON p.id = r.provider_id
          ORDER BY r.created_at DESC
          LIMIT 200`,
      );
      return { referrals: rows };
    });
  }

  /**
   * A business asks to invest with a provider. Barakah staff pass it on and follow it up; nothing is invested from
   * here, and no money moves.
   */
  async refer(
    tenantId: string,
    userId: string,
    input: z.infer<typeof createInvestmentReferralSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const p = (
        await tx.query(
          `SELECT id, name, integration_status FROM investment_providers WHERE id=$1 AND is_active`,
          [input.providerId],
        )
      ).rows[0];
      if (!p) throw fail('NOT_FOUND', 404, 'That provider is not listed.');
      if (p.integration_status === 'directory')
        throw fail(
          'NOT_TAKING_REFERRALS',
          409,
          `${p.name as string} is listed for information only. Contact them directly through their website.`,
        );
      const id = randomUUID();
      await tx.query(
        `INSERT INTO investment_referrals
           (id, tenant_id, provider_id, product, amount_kobo, contact_name, contact_phone, contact_email,
            message, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          id,
          tenantId,
          input.providerId,
          input.product ?? null,
          input.amountKobo ?? null,
          input.contactName,
          input.contactPhone ?? null,
          input.contactEmail ?? null,
          input.message ?? null,
          userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'funding',
        action: 'investment_referral_sent',
        entityType: 'investment_referral',
        entityId: id,
        summary: `Asked to invest with ${p.name as string}`,
      });
      return { id, status: 'sent' };
    });
  }

  async listMyApplications(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT a.id, a.listing_id, l.title AS listing_title, l.listing_type, l.issuer,
                a.amount_kobo::text, a.status, a.reviewer_note, a.created_at::text, a.reviewed_at::text
           FROM investment_applications a
           JOIN investment_listings l ON l.id = a.listing_id
          ORDER BY a.created_at DESC`,
      );
      return { applications: rows };
    });
  }

  async apply(
    tenantId: string,
    userId: string,
    input: z.infer<typeof createInvestmentApplicationSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const snap = await this.amanah.computeAndPersistSnapshot(
        tx,
        tenantId,
        new Date().toISOString().slice(0, 10),
      );
      const lQ = await tx.query<{
        id: string;
        title: string;
        status: string;
        minimum_amount_kobo: string;
        target_amount_kobo: string;
        subscribed_amount_kobo: string;
        allow_oversubscription: boolean;
        min_amanah_score: number;
        require_kyc: boolean;
      }>(`SELECT * FROM investment_listings WHERE id = $1`, [input.listingId]);
      const listing = lQ.rows[0];
      if (!listing) throw fail('NOT_FOUND', 404, 'Investment listing not found.');
      if (listing.status !== 'open') {
        throw fail('INVALID_STATE', 409, 'This investment listing is not open for applications.');
      }
      if (listing.require_kyc && !snap.result.mandatoryKycComplete) {
        throw fail('INELIGIBLE', 409, 'Complete mandatory KYC checks before applying.');
      }
      if (snap.result.effectiveScore < listing.min_amanah_score) {
        throw fail(
          'INELIGIBLE',
          409,
          `Minimum Barakah Amanah Index of ${listing.min_amanah_score} is required for this listing.`,
        );
      }

      const amt = BigInt(input.amountKobo);
      const min = BigInt(listing.minimum_amount_kobo);
      if (amt < min) {
        throw fail('VALIDATION_ERROR', 400, 'Amount is below the minimum investment threshold.');
      }
      if (!listing.allow_oversubscription) {
        const remaining =
          BigInt(listing.target_amount_kobo) - BigInt(listing.subscribed_amount_kobo);
        if (amt > remaining) {
          throw fail(
            'OVERSUBSCRIBED',
            409,
            'Requested amount exceeds remaining target allocation.',
          );
        }
      }

      const id = randomUUID();
      await tx.query(
        `INSERT INTO investment_applications (
           id, tenant_id, listing_id, amount_kobo, status, risk_disclosure_acknowledged_at, submitted_by
         ) VALUES ($1, $2, $3, $4::bigint, 'submitted', now(), $5)`,
        [id, tenantId, input.listingId, amt.toString(), userId],
      );

      await this.audit.record(tx, {
        module: 'funding',
        action: 'investment.application_submitted',
        category: 'financial',
        entityType: 'investment_application',
        entityId: id,
        changes: { listingId: { to: input.listingId }, amountKobo: { to: amt.toString() } },
      });

      return { id, status: 'submitted' };
    });
  }
}

export function providerOut(r: Record<string, unknown>) {
  return {
    id: r.id as string,
    name: r.name as string,
    kind: r.kind as string,
    regulator: (r.regulator as string | null) ?? null,
    licenceNo: (r.licence_no as string | null) ?? null,
    shariahBoard: (r.shariah_board as string | null) ?? null,
    description: (r.description as string | null) ?? null,
    website: (r.website as string | null) ?? null,
    contactEmail: (r.contact_email as string | null) ?? null,
    products: (r.products as unknown[]) ?? [],
    integrationStatus: r.integration_status as 'directory' | 'referral' | 'connected',
    isActive: r.is_active as boolean,
    sortOrder: Number(r.sort_order ?? 0),
  };
}
