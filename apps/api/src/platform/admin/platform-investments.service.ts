import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type {
  investmentProviderSchema,
  updateInvestmentProviderSchema,
  updateInvestmentReferralSchema,
  createInvestmentListingSchema,
  reviewInvestmentApplicationSchema,
  signOffInvestmentListingSchema,
} from '@barakah/contracts';
import { DomainError } from '../../common/domain-error.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { StaffProfile } from './platform-auth.service.js';
import { PlatformDbService } from './platform-db.service.js';
import { providerOut } from '../../amanah/investments.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

@Injectable()
export class PlatformInvestmentsService {
  constructor(
    @Inject(PlatformDbService) private readonly pdb: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  async listListings() {
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, title, description, listing_type, issuer, sector, geography,
                minimum_amount_kobo::text, target_amount_kobo::text, subscribed_amount_kobo::text,
                allow_oversubscription, expected_return_bps, risk_level, risk_disclosure,
                start_date::text, end_date::text, min_amanah_score, require_kyc,
                regulatory_signed_off, regulatory_signoff_ref, status, created_at::text
           FROM investment_listings
          ORDER BY created_at DESC`,
      );
      return { listings: rows };
    });
  }

  async createListing(
    staff: StaffProfile,
    input: z.infer<typeof createInvestmentListingSchema>,
    ip?: string,
  ) {
    return this.pdb.tx(async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO investment_listings (
           id, title, description, listing_type, issuer, sector, geography,
           minimum_amount_kobo, target_amount_kobo, allow_oversubscription,
           expected_return_bps, risk_level, risk_disclosure, start_date, end_date,
           min_amanah_score, require_kyc, prospectus_url, term_sheet_url, created_by
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8::bigint, $9::bigint, $10,
           $11, $12, $13, $14::date, $15::date, $16, $17, $18, $19, $20
         )`,
        [
          id,
          input.title,
          input.description,
          input.listingType,
          input.issuer,
          input.sector,
          input.geography,
          input.minimumAmountKobo,
          input.targetAmountKobo,
          input.allowOversubscription,
          input.expectedReturnBps,
          input.riskLevel,
          input.riskDisclosure,
          input.startDate,
          input.endDate,
          input.minAmanahScore,
          input.requireKyc,
          input.prospectusUrl ?? null,
          input.termSheetUrl ?? null,
          staff.id,
        ],
      );
      await this.audit.record(tx, staff, {
        action: 'investment_listing_created',
        entityType: 'investment_listing',
        entityId: id,
        summary: `Created investment listing: ${input.title}`,
        ip,
      });
      return { id, status: 'draft' };
    });
  }

  async signOffListing(
    staff: StaffProfile,
    id: string,
    input: z.infer<typeof signOffInvestmentListingSchema>,
    ip?: string,
  ) {
    return this.pdb.tx(async (tx) => {
      const r = await tx.query(
        `UPDATE investment_listings
            SET regulatory_signed_off = true,
                regulatory_signoff_ref = $2,
                regulatory_signed_off_by = $3,
                regulatory_signed_off_at = now(),
                updated_at = now()
          WHERE id = $1`,
        [id, input.regulatorySignoffRef, staff.id],
      );
      if (r.rowCount === 0) throw fail('NOT_FOUND', 404, 'Investment listing not found.');
      await this.audit.record(tx, staff, {
        action: 'investment_listing_signed_off',
        entityType: 'investment_listing',
        entityId: id,
        summary: `Regulatory compliance sign-off: ${input.regulatorySignoffRef}`,
        ip,
      });
      return { ok: true };
    });
  }

  async publishListing(staff: StaffProfile, id: string, ip?: string) {
    return this.pdb.tx(async (tx) => {
      const q = await tx.query<{ regulatory_signed_off: boolean; title: string }>(
        `SELECT regulatory_signed_off, title FROM investment_listings WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const l = q.rows[0];
      if (!l) throw fail('NOT_FOUND', 404, 'Investment listing not found.');
      if (!l.regulatory_signed_off) {
        throw fail(
          'REGULATORY_SIGNOFF_REQUIRED',
          409,
          'Regulatory compliance sign-off is mandatory before publishing an investment listing.',
        );
      }
      await tx.query(
        `UPDATE investment_listings SET status = 'open', updated_at = now() WHERE id = $1`,
        [id],
      );
      await this.audit.record(tx, staff, {
        action: 'investment_listing_published',
        entityType: 'investment_listing',
        entityId: id,
        summary: `Published investment listing: ${l.title}`,
        ip,
      });
      return { status: 'open' };
    });
  }

  async closeListing(staff: StaffProfile, id: string, ip?: string) {
    return this.pdb.tx(async (tx) => {
      const r = await tx.query(
        `UPDATE investment_listings SET status = 'closed', updated_at = now() WHERE id = $1`,
        [id],
      );
      if (r.rowCount === 0) throw fail('NOT_FOUND', 404, 'Investment listing not found.');
      await this.audit.record(tx, staff, {
        action: 'investment_listing_closed',
        entityType: 'investment_listing',
        entityId: id,
        summary: 'Closed investment listing',
        ip,
      });
      return { status: 'closed' };
    });
  }

  // ------------------------------------------------------------------ providers and referrals

  async listProviders() {
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, name, kind, regulator, licence_no, shariah_board, description, website, contact_email,
                products, integration_status, is_active, sort_order
           FROM investment_providers
          ORDER BY sort_order, lower(name)`,
      );
      return { providers: rows.map(providerOut) };
    });
  }

  async saveProvider(
    staff: StaffProfile,
    id: string | null,
    input:
      | z.infer<typeof investmentProviderSchema>
      | z.infer<typeof updateInvestmentProviderSchema>,
    ip?: string,
  ) {
    return this.pdb.tx(async (tx) => {
      const cur = id
        ? (await tx.query(`SELECT * FROM investment_providers WHERE id=$1 FOR UPDATE`, [id]))
            .rows[0]
        : null;
      if (id && !cur) throw fail('NOT_FOUND', 404, 'Provider not found.');
      const v = <T>(k: keyof typeof input, col: string, fallback: T): unknown =>
        input[k] !== undefined ? input[k] : cur ? cur[col] : fallback;
      const vals = [
        v('name', 'name', null),
        v('kind', 'kind', 'fund_manager'),
        v('regulator', 'regulator', null),
        v('licenceNo', 'licence_no', null),
        v('shariahBoard', 'shariah_board', null),
        v('description', 'description', null),
        v('website', 'website', null),
        v('contactEmail', 'contact_email', null),
        JSON.stringify(v('products', 'products', [])),
        v('integrationStatus', 'integration_status', 'directory'),
        v('isActive', 'is_active', true),
        v('sortOrder', 'sort_order', 0),
      ];
      let pid = id;
      try {
        if (id) {
          await tx.query(
            `UPDATE investment_providers
                SET name=$2, kind=$3, regulator=$4, licence_no=$5, shariah_board=$6, description=$7,
                    website=$8, contact_email=$9, products=$10::jsonb, integration_status=$11,
                    is_active=$12, sort_order=$13, updated_at=now()
              WHERE id=$1`,
            [id, ...vals],
          );
        } else {
          pid = randomUUID();
          await tx.query(
            `INSERT INTO investment_providers
               (id, name, kind, regulator, licence_no, shariah_board, description, website, contact_email,
                products, integration_status, is_active, sort_order)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13)`,
            [pid, ...vals],
          );
        }
      } catch (e) {
        if ((e as { code?: string }).code === '23505')
          throw fail('DUPLICATE_PROVIDER', 409, 'A provider with this name is already listed.');
        throw e;
      }
      await this.audit.record(tx, staff, {
        action: id ? 'investment_provider_updated' : 'investment_provider_created',
        entityType: 'investment_provider',
        entityId: pid!,
        summary: `${id ? 'Updated' : 'Listed'} investment provider ${String(vals[0])}`,
        ip,
      });
      return { id: pid };
    });
  }

  async listReferrals(status = 'all') {
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT r.id, r.tenant_id, t.name AS company_name, r.provider_id, p.name AS provider_name,
                r.product, r.amount_kobo::text, r.contact_name, r.contact_phone, r.contact_email,
                r.message, r.status, r.staff_note, r.created_at::text
           FROM investment_referrals r
           JOIN tenants t ON t.id = r.tenant_id
           JOIN investment_providers p ON p.id = r.provider_id
          WHERE ($1 = 'all' OR r.status = $1)
          ORDER BY r.created_at DESC
          LIMIT 500`,
        [status],
      );
      return { referrals: rows };
    });
  }

  async updateReferral(
    staff: StaffProfile,
    id: string,
    input: z.infer<typeof updateInvestmentReferralSchema>,
    ip?: string,
  ) {
    return this.pdb.tx(async (tx) => {
      const r = await tx.query(
        `UPDATE investment_referrals SET status=$2, staff_note=COALESCE($3, staff_note), updated_at=now()
          WHERE id=$1 RETURNING id`,
        [id, input.status, input.staffNote ?? null],
      );
      if (!r.rowCount) throw fail('NOT_FOUND', 404, 'Referral not found.');
      await this.audit.record(tx, staff, {
        action: 'investment_referral_updated',
        entityType: 'investment_referral',
        entityId: id,
        summary: `Investment referral marked ${input.status.replace(/_/g, ' ')}`,
        ip,
      });
      return { id, status: input.status };
    });
  }

  async listApplications(status = 'all') {
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT a.id, a.tenant_id, t.name AS company_name, a.listing_id, l.title AS listing_title,
                a.amount_kobo::text, a.status, a.reviewer_note, a.created_at::text
           FROM investment_applications a
           JOIN tenants t ON t.id = a.tenant_id
           JOIN investment_listings l ON l.id = a.listing_id
          WHERE ($1 = 'all' OR a.status = $1)
          ORDER BY a.created_at DESC`,
        [status],
      );
      return { applications: rows };
    });
  }

  async reviewApplication(
    staff: StaffProfile,
    id: string,
    input: z.infer<typeof reviewInvestmentApplicationSchema>,
    ip?: string,
  ) {
    return this.pdb.tx(async (tx) => {
      const q = await tx.query<{
        id: string;
        listing_id: string;
        amount_kobo: string;
        status: string;
      }>(
        `SELECT id, listing_id, amount_kobo::text, status FROM investment_applications WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const app = q.rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Investment application not found.');
      if (app.status === 'approved' || app.status === 'rejected' || app.status === 'withdrawn') {
        throw fail('INVALID_STATE', 409, `Application is already ${app.status}.`);
      }

      if (input.status === 'approved') {
        const lQ = await tx.query<{
          target_amount_kobo: string;
          subscribed_amount_kobo: string;
          allow_oversubscription: boolean;
        }>(
          `SELECT target_amount_kobo::text, subscribed_amount_kobo::text, allow_oversubscription
             FROM investment_listings WHERE id = $1 FOR UPDATE`,
          [app.listing_id],
        );
        const l = lQ.rows[0]!;
        const nextSub = BigInt(l.subscribed_amount_kobo) + BigInt(app.amount_kobo);
        const target = BigInt(l.target_amount_kobo);
        if (!l.allow_oversubscription && nextSub > target) {
          throw fail(
            'OVERSUBSCRIBED',
            409,
            'Approving this application would exceed the listing target amount.',
          );
        }
        const nextListingStatus =
          nextSub >= target && !l.allow_oversubscription ? 'fully_subscribed' : null;
        await tx.query(
          `UPDATE investment_listings
              SET subscribed_amount_kobo = $2::bigint,
                  status = COALESCE($3, status),
                  updated_at = now()
            WHERE id = $1`,
          [app.listing_id, nextSub.toString(), nextListingStatus],
        );
      }

      await tx.query(
        `UPDATE investment_applications
            SET status = $2, reviewer_note = COALESCE($3, reviewer_note), reviewed_by = $4, reviewed_at = now(), updated_at = now()
          WHERE id = $1`,
        [id, input.status, input.reviewerNote ?? null, staff.id],
      );

      await this.audit.record(tx, staff, {
        action: `investment_application_${input.status}`,
        entityType: 'investment_application',
        entityId: id,
        summary: `Investment application -> ${input.status}`,
        ip,
      });

      return { status: input.status };
    });
  }
}
