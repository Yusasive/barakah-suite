import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_FUNDING_CONFIG,
  FUNDING_CATEGORIES,
  FUNDING_DISCRETION_NOTICE,
  FUNDING_PRODUCTS,
  computeMurabahaEstimatedCost,
  productMetaOf,
  requestedAmountForProduct,
  validateProductAnswers,
  FUNDING_DOCUMENT_FIELDS,
  type FundingDocumentRef,
  type FundingApplicationStatus,
  type FundingConfig,
  type FundingProductKey,
} from '@barakah/contracts';
import type { PoolClient } from 'pg';
import { AmanahService } from '../amanah/amanah.service.js';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PlatformAuditService } from '../platform/admin/platform-audit.service.js';
import { PlatformDbService } from '../platform/admin/platform-db.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

interface AppRow {
  id: string;
  tenant_id: string;
  reference: string | null;
  product_key: FundingProductKey;
  category_key: string;
  status: FundingApplicationStatus;
  applicant_profile: Record<string, unknown>;
  answers: Record<string, unknown>;
  requested_amount_kobo: string;
  vendor_id: string | null;
  vendor_product_id: string | null;
  goods_summary: string | null;
  quantity: string | null;
  unit_price_kobo: string | null;
  estimated_cost_kobo: string | null;
  price_source: 'vendor_catalogue' | 'supplier_quotation' | null;
  quotation_reference: string | null;
  supplier_verification: Record<string, unknown>;
  eligibility_snapshot_id: string | null;
  eligibility_score: string | null;
  eligibility_band: string | null;
  eligibility_checked_at: string | null;
  eligibility_result: Record<string, unknown>;
  info_request_message: string | null;
  applicant_response: string | null;
  applicant_responded_at: string | null;
  material_correction_pending: boolean;
  material_correction_summary: string | null;
  material_correction_confirmed_at: string | null;
  decision_reason: string | null;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  decided_at: string | null;
  submitted_at: string | null;
  withdrawn_at: string | null;
  created_at: string;
  updated_at: string;
  company_name?: string;
  vendor_name?: string | null;
  vendor_code?: string | null;
  submitting_user_name?: string | null;
  submitting_user_email?: string | null;
}

@Injectable()
export class FundingService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PlatformDbService) private readonly pdb: PlatformDbService,
    @Inject(AmanahService) private readonly amanah: AmanahService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PlatformAuditService) private readonly platformAudit: PlatformAuditService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  // ===================================================================== Shared helpers

  async getConfig(tx?: PoolClient): Promise<FundingConfig> {
    const query = async (q: PoolClient) => {
      const r = await q.query<{
        micro_murabaha_max_kobo: string;
        micro_murabaha_simplified: boolean;
        ijarah_lease_durations: number[];
        allow_withdrawal_statuses: FundingApplicationStatus[];
        review_stages: string[];
        approval_roles: string[];
      }>(`SELECT * FROM funding_config WHERE key = 'default'`);
      const row = r.rows[0];
      if (!row) return DEFAULT_FUNDING_CONFIG;
      return {
        microMurabahaMaxKobo: Number(row.micro_murabaha_max_kobo),
        microMurabahaSimplified: row.micro_murabaha_simplified,
        ijarahLeaseDurations:
          row.ijarah_lease_durations ?? DEFAULT_FUNDING_CONFIG.ijarahLeaseDurations,
        allowWithdrawalStatuses:
          row.allow_withdrawal_statuses ?? DEFAULT_FUNDING_CONFIG.allowWithdrawalStatuses,
        reviewStages: row.review_stages ?? DEFAULT_FUNDING_CONFIG.reviewStages,
        approvalRoles: row.approval_roles ?? DEFAULT_FUNDING_CONFIG.approvalRoles,
      };
    };
    if (tx) return query(tx);
    return this.db.withoutTenant(query);
  }

  private mapApplication(r: AppRow) {
    return {
      id: r.id,
      tenantId: r.tenant_id,
      companyName: r.company_name ?? null,
      reference: r.reference,
      productKey: r.product_key,
      productName: productMetaOf(r.product_key)?.name ?? r.product_key,
      categoryKey: r.category_key,
      status: r.status,
      applicantProfile: r.applicant_profile ?? {},
      answers: r.answers ?? {},
      requestedAmountKobo: Number(r.requested_amount_kobo ?? 0),
      vendorId: r.vendor_id,
      vendorName: r.vendor_name ?? null,
      vendorCode: r.vendor_code ?? null,
      vendorProductId: r.vendor_product_id,
      goodsSummary: r.goods_summary,
      quantity: r.quantity !== null ? Number(r.quantity) : null,
      unitPriceKobo: r.unit_price_kobo !== null ? Number(r.unit_price_kobo) : null,
      estimatedCostKobo: r.estimated_cost_kobo !== null ? Number(r.estimated_cost_kobo) : null,
      priceSource: r.price_source,
      quotationReference: r.quotation_reference,
      supplierVerification: r.supplier_verification ?? {},
      eligibilitySnapshotId: r.eligibility_snapshot_id,
      eligibilityScore: r.eligibility_score !== null ? Number(r.eligibility_score) : null,
      eligibilityBand: r.eligibility_band,
      eligibilityCheckedAt: r.eligibility_checked_at,
      eligibilityResult: r.eligibility_result ?? {},
      infoRequestMessage: r.info_request_message,
      applicantResponse: r.applicant_response,
      applicantRespondedAt: r.applicant_responded_at,
      materialCorrectionPending: r.material_correction_pending,
      materialCorrectionSummary: r.material_correction_summary,
      materialCorrectionConfirmedAt: r.material_correction_confirmed_at,
      decisionReason: r.decision_reason,
      reviewedBy: r.reviewed_by,
      reviewedByName: r.reviewed_by_name,
      decidedAt: r.decided_at,
      submittingUserName: r.submitting_user_name ?? null,
      submittingUserEmail: r.submitting_user_email ?? null,
      submittedAt: r.submitted_at,
      withdrawnAt: r.withdrawn_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  private async logEvent(
    tx: PoolClient,
    params: {
      tenantId: string;
      applicationId: string;
      eventType: string;
      actorKind: 'tenant' | 'staff' | 'system';
      actorId: string | null;
      actorName: string;
      isInternal?: boolean;
      isMaterialChange?: boolean;
      message?: string | null;
      payload?: Record<string, unknown>;
    },
  ) {
    await tx.query(
      `INSERT INTO funding_application_events
         (id, tenant_id, application_id, event_type, actor_kind, actor_id, actor_name, is_internal, is_material_change, message, payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
      [
        randomUUID(),
        params.tenantId,
        params.applicationId,
        params.eventType,
        params.actorKind,
        params.actorId,
        params.actorName,
        Boolean(params.isInternal),
        Boolean(params.isMaterialChange),
        params.message ?? null,
        JSON.stringify(params.payload ?? {}),
      ],
    );
  }

  private async notifyApplicantUsers(
    tenantId: string,
    title: string,
    body: string,
    link: string,
    sourceId: string,
  ) {
    await this.db.forTenant(tenantId, async (tx) => {
      const recipients = (
        await tx.query<{ user_id: string; email: string }>(
          `SELECT DISTINCT u.id AS user_id, u.email
             FROM tenant_users tu
             JOIN users u ON u.id = tu.user_id
             JOIN roles r ON r.id = tu.role_id
            WHERE tu.status = 'active'
              AND (r.key = 'owner' OR EXISTS (
                SELECT 1 FROM role_permissions rp
                 WHERE rp.role_id = r.id
                   AND rp.permission IN ('*', 'funding:*', 'funding:application:create', 'funding:application:read')
              ))
            LIMIT 10`,
        )
      ).rows;
      for (const u of recipients) {
        await this.notifications.create(tx, tenantId, {
          userId: u.user_id,
          email: u.email,
          category: 'approvals',
          title,
          body,
          link,
          data: { applicationId: sourceId },
        });
      }
    });
  }

  private async assertEligible(tenantId: string) {
    const summary = await this.amanah.getSummary(tenantId);
    // the thresholds live in the scoring (FUNDING_MIN_* settings); eligibleToApply already reflects them
    if (!summary.score.eligibleToApply) {
      const reasons = summary.score.lockReasons.length
        ? summary.score.lockReasons.join(' ')
        : 'Your business does not yet meet the funding eligibility requirements.';
      throw fail('FUNDING_NOT_ELIGIBLE', 403, reasons);
    }
    return summary;
  }

  private async buildPrefill(tx: Tx, tenantId: string, userId: string) {
    const t = (
      await tx.query<{
        id: string;
        name: string;
        category: string | null;
        address: string | null;
        state: string | null;
        country: string | null;
        phone: string | null;
        email: string | null;
      }>(
        `SELECT id, name, category, address, state, country, phone, email
           FROM tenants
          WHERE id = $1`,
        [tenantId],
      )
    ).rows[0];

    const u = (
      await tx.query<{ id: string; name: string; email: string }>(
        `SELECT id, name, email FROM users WHERE id = $1`,
        [userId],
      )
    ).rows[0];

    const kycRows = (
      await tx.query<{ criterion: string; status: string; reference_no: string | null }>(
        `SELECT criterion, status, reference_no FROM kyc_verifications`,
      )
    ).rows;

    const perf = (
      await tx.query<{ revenue_kobo: string; expenses_kobo: string }>(
        `SELECT
           COALESCE((SELECT SUM(total) FROM sales_invoices WHERE status = 'issued' AND issue_date >= CURRENT_DATE - INTERVAL '90 days'), 0)::text AS revenue_kobo,
           (
             COALESCE((SELECT SUM(total) FROM bills WHERE status = 'posted' AND bill_date >= CURRENT_DATE - INTERVAL '90 days'), 0) +
             COALESCE((SELECT SUM(amount) FROM expense_claims WHERE status = 'posted' AND expense_date >= CURRENT_DATE - INTERVAL '90 days'), 0)
           )::text AS expenses_kobo`,
      )
    ).rows[0];

    return {
      businessId: tenantId,
      businessName: t?.name ?? '',
      businessCategory: t?.category ?? '',
      address: t?.address ?? '',
      state: t?.state ?? '',
      country: t?.country ?? 'NG',
      phone: t?.phone ?? '',
      email: t?.email ?? '',
      applicantUserId: userId,
      applicantName: u?.name ?? '',
      applicantEmail: u?.email ?? '',
      kycReferences: kycRows.map((k) => ({
        criterion: k.criterion,
        status: k.status,
        referenceNo: k.reference_no,
      })),
      recentFinancials: {
        periodDays: 90,
        revenueKobo: Number(perf?.revenue_kobo ?? 0),
        expensesKobo: Number(perf?.expenses_kobo ?? 0),
      },
    };
  }

  private async verifyVendorAndPrice(
    tx: Tx,
    vendorId: string,
    vendorProductId: string | null | undefined,
    quantity: number,
    submittedUnitPriceKobo: number,
  ) {
    const v = (
      await tx.query<{
        id: string;
        trading_name: string;
        vendor_code: string;
        category: string;
        verification_status: string;
        subscription_status: string;
        compliance_restricted: boolean;
        published: boolean;
      }>(
        `SELECT id, trading_name, vendor_code, category, verification_status,
                subscription_status, compliance_restricted, published
           FROM vendor_profiles
          WHERE id = $1`,
        [vendorId],
      )
    ).rows[0];

    if (
      !v ||
      v.verification_status !== 'approved' ||
      !v.published ||
      !['active', 'grace'].includes(v.subscription_status) ||
      v.compliance_restricted
    ) {
      throw fail(
        'UNVERIFIED_VENDOR',
        422,
        'Selected supplier must be an active, verified vendor in the Vendor Database.',
      );
    }

    let priceSource: 'vendor_catalogue' | 'supplier_quotation' = 'supplier_quotation';
    let unitPriceKobo = submittedUnitPriceKobo;
    let goodsSummary: string | null = null;
    let resolvedProductId: string | null = null;

    if (vendorProductId) {
      const vp = (
        await tx.query<{
          id: string;
          name: string;
          pricing_mode: string;
          unit_price: string | null;
          status: string;
          restricted: boolean;
        }>(
          `SELECT id, name, pricing_mode, unit_price, status, restricted
             FROM vendor_products
            WHERE id = $1 AND vendor_id = $2`,
          [vendorProductId, vendorId],
        )
      ).rows[0];

      if (!vp || vp.status !== 'published' || vp.restricted) {
        throw fail('INVALID_VENDOR_PRODUCT', 422, 'Selected vendor catalogue item is not active.');
      }
      resolvedProductId = vp.id;
      goodsSummary = vp.name;
      if (vp.pricing_mode === 'fixed' && vp.unit_price !== null) {
        unitPriceKobo = Number(vp.unit_price);
        priceSource = 'vendor_catalogue';
      }
    }

    const estimatedCostKobo = computeMurabahaEstimatedCost(quantity, unitPriceKobo);
    return {
      vendor: v,
      vendorProductId: resolvedProductId,
      goodsSummary,
      unitPriceKobo,
      estimatedCostKobo,
      priceSource,
    };
  }

  private computeCalculations(app: AppRow) {
    const ans = app.answers ?? {};
    const qty = Number(ans.quantity ?? app.quantity ?? 0);
    const unitPrice = Number(ans.unitPriceKobo ?? app.unit_price_kobo ?? 0);
    if (app.product_key === 'murabaha' || app.product_key === 'micro_murabaha') {
      const total = computeMurabahaEstimatedCost(qty, unitPrice);
      return {
        kind: 'murabaha_cost',
        quantity: qty,
        unitPriceKobo: unitPrice,
        estimatedCostKobo: total,
        priceSource: app.price_source ?? (ans.priceSource as string) ?? 'supplier_quotation',
      };
    }
    if (app.product_key === 'musharakah') {
      const totalCost = Number(ans.totalProjectCostKobo ?? 0);
      const applicantContrib = Number(ans.applicantCapitalContributionKobo ?? 0);
      const fundingReq = Number(ans.fundingRequestedKobo ?? 0);
      return {
        kind: 'musharakah_split',
        totalProjectCostKobo: totalCost,
        applicantCapitalContributionKobo: applicantContrib,
        fundingRequestedKobo: fundingReq,
        applicantSharePercent:
          totalCost > 0 ? Math.round((applicantContrib / totalCost) * 10000) / 100 : 0,
        bankSharePercent: totalCost > 0 ? Math.round((fundingReq / totalCost) * 10000) / 100 : 0,
      };
    }
    return {
      kind: 'standard',
      requestedAmountKobo: Number(app.requested_amount_kobo ?? 0),
    };
  }

  // ===================================================================== Tenant Endpoints

  async getCatalogue(tenantId: string, userId: string) {
    const eligibility = await this.amanah.getSummary(tenantId);
    const config = await this.getConfig();
    const prefill = await this.db.forTenant(tenantId, (tx) =>
      this.buildPrefill(tx, tenantId, userId),
    );
    return {
      notice: FUNDING_DISCRETION_NOTICE,
      categories: FUNDING_CATEGORIES,
      products: FUNDING_PRODUCTS,
      config,
      eligibility,
      prefill,
    };
  }

  async listVerifiedVendors(tenantId: string, search?: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const q = search?.trim() ? `%${search.trim()}%` : null;
      const vendors = (
        await tx.query<{
          id: string;
          vendor_code: string;
          trading_name: string;
          business_type: string;
          category: string;
          state: string | null;
        }>(
          `SELECT id, vendor_code, trading_name, business_type, category, state
             FROM vendor_profiles
            WHERE published = true
              AND verification_status = 'approved'
              AND subscription_status IN ('active', 'grace')
              AND compliance_restricted = false
              AND ($1::text IS NULL OR trading_name ILIKE $1 OR vendor_code ILIKE $1 OR category ILIKE $1)
            ORDER BY featured DESC, rating_avg DESC, trading_name ASC
            LIMIT 100`,
          [q],
        )
      ).rows;

      const vendorIds = vendors.map((v) => v.id);
      const productsByVendor = new Map<
        string,
        Array<{
          id: string;
          sku: string;
          name: string;
          pricingMode: string;
          unitPrice: number | null;
          unitLabel: string;
          availableQty: number;
          isService: boolean;
        }>
      >();

      if (vendorIds.length > 0) {
        const prodRows = (
          await tx.query<{
            id: string;
            vendor_id: string;
            sku: string;
            name: string;
            pricing_mode: string;
            unit_price: string | null;
            unit_label: string;
            available_qty: number;
            is_service: boolean;
          }>(
            `SELECT id, vendor_id, sku, name, pricing_mode, unit_price, unit_label, available_qty, is_service
               FROM vendor_products
              WHERE vendor_id = ANY($1::uuid[])
                AND status = 'published'
                AND restricted = false
                AND (is_service = true OR available_qty > 0)
              ORDER BY name ASC`,
            [vendorIds],
          )
        ).rows;

        for (const p of prodRows) {
          const list = productsByVendor.get(p.vendor_id) ?? [];
          list.push({
            id: p.id,
            sku: p.sku,
            name: p.name,
            pricingMode: p.pricing_mode,
            unitPrice: p.unit_price !== null ? Number(p.unit_price) : null,
            unitLabel: p.unit_label,
            availableQty: p.available_qty,
            isService: p.is_service,
          });
          productsByVendor.set(p.vendor_id, list);
        }
      }

      return {
        vendors: vendors.map((v) => ({
          id: v.id,
          vendorCode: v.vendor_code,
          tradingName: v.trading_name,
          businessType: v.business_type,
          category: v.category,
          state: v.state,
          products: productsByVendor.get(v.id) ?? [],
        })),
      };
    });
  }

  async hasApplication(tenantId: string, applicationId: string): Promise<boolean> {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(`SELECT 1 FROM funding_applications WHERE id = $1`, [applicationId]);
      return Boolean(r.rowCount);
    });
  }

  async listApplications(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const config = await this.getConfig(tx);
      const rows = (
        await tx.query<AppRow>(
          `SELECT fa.*, vp.trading_name AS vendor_name, vp.vendor_code
             FROM funding_applications fa
             LEFT JOIN vendor_profiles vp ON vp.id = fa.vendor_id
            ORDER BY fa.created_at DESC`,
        )
      ).rows;
      return {
        config,
        applications: rows.map((r) => this.mapApplication(r)),
      };
    });
  }

  async getApplication(tenantId: string, applicationId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const config = await this.getConfig(tx);
      const row = (
        await tx.query<AppRow>(
          `SELECT fa.*, vp.trading_name AS vendor_name, vp.vendor_code,
                  u.name AS submitting_user_name, u.email AS submitting_user_email
             FROM funding_applications fa
             LEFT JOIN vendor_profiles vp ON vp.id = fa.vendor_id
             LEFT JOIN users u ON u.id = fa.submitted_by
            WHERE fa.id = $1`,
          [applicationId],
        )
      ).rows[0];
      if (!row) throw fail('NOT_FOUND', 404, 'Funding application not found.');

      const events = (
        await tx.query<{
          id: string;
          event_type: string;
          actor_kind: string;
          actor_name: string;
          is_material_change: boolean;
          message: string | null;
          payload: Record<string, unknown>;
          created_at: string;
        }>(
          `SELECT id, event_type, actor_kind, actor_name, is_material_change, message, payload, created_at::text
             FROM funding_application_events
            WHERE application_id = $1 AND is_internal = false
            ORDER BY created_at ASC`,
          [applicationId],
        )
      ).rows;

      const attachments = (
        await tx.query<{
          id: string;
          file_name: string;
          mime: string;
          size_bytes: number;
          uploaded_at: string;
          scan_status: string;
        }>(
          `SELECT id, file_name, mime, size_bytes, uploaded_at::text, scan_status
             FROM attachments
            WHERE entity_type = 'funding_application' AND entity_id = $1
            ORDER BY uploaded_at ASC`,
          [applicationId],
        )
      ).rows;

      return {
        config,
        notice: FUNDING_DISCRETION_NOTICE,
        application: this.mapApplication(row),
        calculations: this.computeCalculations(row),
        attachments: attachments.map((a) => ({
          id: a.id,
          fileName: a.file_name,
          mime: a.mime,
          size: a.size_bytes,
          uploadedAt: a.uploaded_at,
          scanStatus: a.scan_status,
        })),
        events: events.map((e) => ({
          id: e.id,
          eventType: e.event_type,
          actorKind: e.actor_kind,
          actorName: e.actor_name,
          isMaterialChange: e.is_material_change,
          message: e.message,
          payload: e.payload,
          createdAt: e.created_at,
        })),
      };
    });
  }

  async createDraft(tenantId: string, userId: string, productKey: FundingProductKey) {
    const eligibility = await this.assertEligible(tenantId);
    const meta = productMetaOf(productKey);
    const id = randomUUID();

    await this.db.forTenant(tenantId, async (tx) => {
      const prefill = await this.buildPrefill(tx, tenantId, userId);
      const initialAnswers: Record<string, unknown> = {};
      if (productKey === 'musharakah' || productKey === 'mudarabah') {
        initialAnswers.businessProfileSummary = `${prefill.businessName}${prefill.businessCategory ? ` — ${prefill.businessCategory}` : ''}${prefill.state ? `, ${prefill.state}` : ''}`;
        initialAnswers.businessActivity = prefill.businessCategory || '';
        const perfText = `90-day posted revenue: ₦${(prefill.recentFinancials.revenueKobo / 100).toLocaleString('en-NG')}; posted expenses: ₦${(prefill.recentFinancials.expensesKobo / 100).toLocaleString('en-NG')}.`;
        if (productKey === 'musharakah') {
          initialAnswers.businessPerformanceSummary = perfText;
        } else {
          initialAnswers.existingPerformanceSummary = perfText;
        }
      } else if (productKey === 'qard_hasan') {
        initialAnswers.repaymentCapacitySummary = `Recent 90-day revenue ₦${(prefill.recentFinancials.revenueKobo / 100).toLocaleString('en-NG')} vs expenses ₦${(prefill.recentFinancials.expensesKobo / 100).toLocaleString('en-NG')}.`;
      }

      await tx.query(
        `INSERT INTO funding_applications (
           id, tenant_id, product_key, category_key, status,
           applicant_profile, answers,
           eligibility_snapshot_id, eligibility_score, eligibility_band, eligibility_checked_at, eligibility_result,
           created_by
         ) VALUES ($1,$2,$3,$4,'draft',$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11::jsonb,$12)`,
        [
          id,
          tenantId,
          productKey,
          meta.categoryKey,
          JSON.stringify(prefill),
          JSON.stringify(initialAnswers),
          eligibility.snapshotId,
          eligibility.score.effectiveScore,
          eligibility.score.readinessBand,
          eligibility.calculatedAt,
          JSON.stringify({
            snapshotId: eligibility.snapshotId,
            snapshotDate: eligibility.snapshotDate,
            calculatedAt: eligibility.calculatedAt,
            effectiveScore: eligibility.score.effectiveScore,
            readinessBand: eligibility.score.readinessBand,
            complianceClassification: eligibility.score.complianceClassification,
            eligibleToApply: eligibility.score.eligibleToApply,
            mandatoryKycComplete: eligibility.score.mandatoryKycComplete,
          }),
          userId,
        ],
      );

      await this.logEvent(tx, {
        tenantId,
        applicationId: id,
        eventType: 'draft_created',
        actorKind: 'tenant',
        actorId: userId,
        actorName: prefill.applicantName || prefill.applicantEmail || 'Applicant',
        message: `Started ${meta.name} draft application`,
      });
    });

    return this.getApplication(tenantId, id);
  }

  async updateDraft(
    tenantId: string,
    userId: string,
    applicationId: string,
    answers: Record<string, unknown>,
  ) {
    await this.db.forTenant(tenantId, async (tx) => {
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1 FOR UPDATE`, [
          applicationId,
        ])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      if (app.status !== 'draft') {
        throw fail('NOT_EDITABLE', 409, 'Only draft applications can be edited.');
      }

      const merged = { ...(app.answers ?? {}), ...answers };
      let vendorId: string | null = null;
      let vendorProductId: string | null = null;
      let quantity: number | null = null;
      let unitPriceKobo: number | null = null;
      let estimatedCostKobo: number | null = null;
      let priceSource: 'vendor_catalogue' | 'supplier_quotation' | null = null;
      let quotationReference: string | null = null;
      let goodsSummary: string | null = null;

      if (app.product_key === 'murabaha' || app.product_key === 'micro_murabaha') {
        quantity = Number(merged.quantity ?? 0) || null;
        quotationReference =
          typeof merged.quotationReference === 'string' && merged.quotationReference.trim()
            ? merged.quotationReference.trim()
            : null;
        goodsSummary =
          typeof merged.goodsOrAsset === 'string' && merged.goodsOrAsset.trim()
            ? merged.goodsOrAsset.trim()
            : null;

        const rawVendorId = typeof merged.vendorId === 'string' ? merged.vendorId.trim() : '';
        if (rawVendorId) {
          const rawProductId =
            typeof merged.vendorProductId === 'string' && merged.vendorProductId.trim()
              ? merged.vendorProductId.trim()
              : null;
          const resolved = await this.verifyVendorAndPrice(
            tx,
            rawVendorId,
            rawProductId,
            quantity ?? 0,
            Math.max(0, Math.round(Number(merged.unitPriceKobo ?? 0))),
          );
          vendorId = resolved.vendor.id;
          vendorProductId = resolved.vendorProductId;
          unitPriceKobo = resolved.unitPriceKobo;
          estimatedCostKobo = resolved.estimatedCostKobo;
          priceSource = resolved.priceSource;
          if (!goodsSummary && resolved.goodsSummary) {
            goodsSummary = resolved.goodsSummary;
            merged.goodsOrAsset = goodsSummary;
          }
          merged.unitPriceKobo = unitPriceKobo;
          merged.priceSource = priceSource;
          merged.estimatedCostKobo = estimatedCostKobo;
        }
      }

      const requestedAmountKobo = requestedAmountForProduct(app.product_key, merged);
      if (estimatedCostKobo === null && requestedAmountKobo > 0) {
        estimatedCostKobo = requestedAmountKobo;
      }

      await tx.query(
        `UPDATE funding_applications
            SET answers = $2::jsonb,
                requested_amount_kobo = $3,
                vendor_id = $4,
                vendor_product_id = $5,
                goods_summary = $6,
                quantity = $7,
                unit_price_kobo = $8,
                estimated_cost_kobo = $9,
                price_source = $10,
                quotation_reference = $11,
                updated_at = now()
          WHERE id = $1`,
        [
          applicationId,
          JSON.stringify(merged),
          requestedAmountKobo,
          vendorId,
          vendorProductId,
          goodsSummary,
          quantity,
          unitPriceKobo,
          estimatedCostKobo,
          priceSource,
          quotationReference,
        ],
      );

      await this.audit.record(tx, {
        actorId: userId,
        module: 'islamic',
        action: 'funding_draft_saved',
        entityType: 'funding_application',
        entityId: applicationId,
        summary: `Saved draft answers for ${productMetaOf(app.product_key).name}`,
      });
    });

    return this.getApplication(tenantId, applicationId);
  }

  async submit(
    tenantId: string,
    userId: string,
    applicationId: string,
    answersOverride?: Record<string, unknown>,
  ) {
    if (answersOverride && Object.keys(answersOverride).length > 0) {
      await this.updateDraft(tenantId, userId, applicationId, answersOverride);
    }

    const eligibility = await this.assertEligible(tenantId);

    await this.db.forTenant(tenantId, async (tx) => {
      const config = await this.getConfig(tx);
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1 FOR UPDATE`, [
          applicationId,
        ])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      if (app.status !== 'draft') {
        throw fail('ALREADY_SUBMITTED', 409, 'This application has already been submitted.');
      }

      const rawAnswers = { ...(app.answers ?? {}) };
      let vendorId: string | null = app.vendor_id;
      let vendorProductId: string | null = app.vendor_product_id;
      let priceSource: 'vendor_catalogue' | 'supplier_quotation' | null = app.price_source;
      let unitPriceKobo: number | null =
        app.unit_price_kobo !== null ? Number(app.unit_price_kobo) : null;
      let quantity: number | null = app.quantity !== null ? Number(app.quantity) : null;

      if (app.product_key === 'murabaha' || app.product_key === 'micro_murabaha') {
        const rawVendorId =
          typeof rawAnswers.vendorId === 'string' ? rawAnswers.vendorId.trim() : '';
        if (!rawVendorId) {
          throw fail(
            'VENDOR_REQUIRED',
            422,
            'Select an active, verified vendor from the Vendor Database or request supplier registration.',
          );
        }
        const resolved = await this.verifyVendorAndPrice(
          tx,
          rawVendorId,
          typeof rawAnswers.vendorProductId === 'string' ? rawAnswers.vendorProductId : null,
          Number(rawAnswers.quantity ?? 0),
          Math.max(0, Math.round(Number(rawAnswers.unitPriceKobo ?? 0))),
        );
        vendorId = resolved.vendor.id;
        vendorProductId = resolved.vendorProductId;
        unitPriceKobo = resolved.unitPriceKobo;
        priceSource = resolved.priceSource;
        quantity = Number(rawAnswers.quantity ?? 0);
        rawAnswers.vendorId = vendorId;
        rawAnswers.vendorProductId = vendorProductId;
        rawAnswers.unitPriceKobo = unitPriceKobo;
        rawAnswers.priceSource = priceSource;
        rawAnswers.estimatedCostKobo = resolved.estimatedCostKobo;

        if (priceSource === 'supplier_quotation') {
          const attCount = (
            await tx.query<{ cnt: number }>(
              `SELECT COUNT(*)::int AS cnt
                 FROM attachments
                WHERE entity_type = 'funding_application' AND entity_id = $1`,
              [applicationId],
            )
          ).rows[0]!.cnt;
          if (attCount === 0) {
            throw fail(
              'QUOTATION_REQUIRED',
              422,
              'Upload an authenticated supplier quotation document when catalogue pricing is unavailable.',
            );
          }
        }
      }

      const validated = validateProductAnswers(app.product_key, rawAnswers, config);
      if (!validated.ok) {
        throw fail(
          'VALIDATION_ERROR',
          422,
          validated.errors[0] ?? 'Please complete all required fields.',
        );
      }

      // a question answered with a document must point at a file uploaded to this application
      for (const f of FUNDING_DOCUMENT_FIELDS[app.product_key] ?? []) {
        const ref = validated.data[f.key] as FundingDocumentRef;
        const found = await tx.query(
          `SELECT 1 FROM attachments
            WHERE id = $1 AND entity_type = 'funding_application' AND entity_id = $2`,
          [ref.attachmentId, applicationId],
        );
        if (!found.rowCount) {
          throw fail(
            'VALIDATION_ERROR',
            422,
            `Upload the ${f.label.toLowerCase()} document again.`,
          );
        }
      }

      const cntRow = (
        await tx.query<{ value: string }>(
          `UPDATE platform_counters SET value = value + 1 WHERE name = 'funding_application' RETURNING value::text`,
        )
      ).rows[0]!;
      const reference = `FND-${String(cntRow.value).padStart(6, '0')}`;
      const prefill = await this.buildPrefill(tx, tenantId, userId);

      await tx.query(
        `UPDATE funding_applications
            SET reference = $2,
                status = 'submitted',
                applicant_profile = $3::jsonb,
                answers = $4::jsonb,
                requested_amount_kobo = $5,
                vendor_id = $6,
                vendor_product_id = $7,
                goods_summary = COALESCE($8, goods_summary),
                quantity = COALESCE($9, quantity),
                unit_price_kobo = COALESCE($10, unit_price_kobo),
                estimated_cost_kobo = $11,
                price_source = COALESCE($12, price_source),
                eligibility_snapshot_id = $13,
                eligibility_score = $14,
                eligibility_band = $15,
                eligibility_checked_at = $16,
                eligibility_result = $17::jsonb,
                submitted_by = $18,
                submitted_at = now(),
                updated_at = now()
          WHERE id = $1`,
        [
          applicationId,
          reference,
          JSON.stringify(prefill),
          JSON.stringify(validated.data),
          validated.estimatedCostKobo,
          vendorId,
          vendorProductId,
          typeof validated.data.goodsOrAsset === 'string'
            ? validated.data.goodsOrAsset
            : typeof validated.data.assetOrEquipment === 'string'
              ? validated.data.assetOrEquipment
              : typeof validated.data.itemOrProject === 'string'
                ? validated.data.itemOrProject
                : typeof validated.data.commodityOrProduce === 'string'
                  ? validated.data.commodityOrProduce
                  : null,
          quantity,
          unitPriceKobo,
          validated.estimatedCostKobo,
          priceSource,
          eligibility.snapshotId,
          eligibility.score.effectiveScore,
          eligibility.score.readinessBand,
          eligibility.calculatedAt,
          JSON.stringify({
            snapshotId: eligibility.snapshotId,
            snapshotDate: eligibility.snapshotDate,
            calculatedAt: eligibility.calculatedAt,
            effectiveScore: eligibility.score.effectiveScore,
            readinessBand: eligibility.score.readinessBand,
            complianceClassification: eligibility.score.complianceClassification,
            eligibleToApply: eligibility.score.eligibleToApply,
            mandatoryKycComplete: eligibility.score.mandatoryKycComplete,
          }),
          userId,
        ],
      );

      await this.logEvent(tx, {
        tenantId,
        applicationId,
        eventType: 'submitted',
        actorKind: 'tenant',
        actorId: userId,
        actorName: prefill.applicantName || prefill.applicantEmail || 'Applicant',
        message: `Submitted ${productMetaOf(app.product_key).name} application (${reference})`,
        payload: {
          reference,
          estimatedCostKobo: validated.estimatedCostKobo,
          eligibilityScore: eligibility.score.effectiveScore,
        },
      });

      await this.audit.record(tx, {
        actorId: userId,
        module: 'islamic',
        action: 'funding_application_submitted',
        category: 'financial',
        entityType: 'funding_application',
        entityId: applicationId,
        summary: `Submitted ${productMetaOf(app.product_key).name} application ${reference}`,
      });
    });

    await this.notifyApplicantUsers(
      tenantId,
      'Funding application submitted',
      `Your ${productMetaOf((await this.getApplication(tenantId, applicationId)).application.productKey).name} application has been received by the financing team.`,
      `/halal-finance/funding/applications/${applicationId}`,
      applicationId,
    );

    return this.getApplication(tenantId, applicationId);
  }

  async respondToInfoRequest(
    tenantId: string,
    userId: string,
    applicationId: string,
    responseText: string,
  ) {
    const clean = responseText.trim();
    if (clean.length < 2) {
      throw fail('VALIDATION_ERROR', 422, 'Provide a response message for the financing team.');
    }
    await this.db.forTenant(tenantId, async (tx) => {
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1 FOR UPDATE`, [
          applicationId,
        ])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      if (app.status !== 'additional_info_required') {
        throw fail(
          'INVALID_STATE',
          409,
          'Responses can only be submitted when additional information is requested.',
        );
      }
      const user = (
        await tx.query<{ name: string; email: string }>(
          `SELECT name, email FROM users WHERE id = $1`,
          [userId],
        )
      ).rows[0];

      await tx.query(
        `UPDATE funding_applications
            SET status = 'under_review',
                applicant_response = $2,
                applicant_responded_at = now(),
                updated_at = now()
          WHERE id = $1`,
        [applicationId, clean],
      );

      await this.logEvent(tx, {
        tenantId,
        applicationId,
        eventType: 'applicant_responded',
        actorKind: 'tenant',
        actorId: userId,
        actorName: user?.name || user?.email || 'Applicant',
        message: clean,
      });
    });
    return this.getApplication(tenantId, applicationId);
  }

  async confirmMaterialCorrection(tenantId: string, userId: string, applicationId: string) {
    await this.db.forTenant(tenantId, async (tx) => {
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1 FOR UPDATE`, [
          applicationId,
        ])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      if (!app.material_correction_pending) {
        throw fail('INVALID_STATE', 409, 'There are no pending material corrections to confirm.');
      }
      const user = (
        await tx.query<{ name: string; email: string }>(
          `SELECT name, email FROM users WHERE id = $1`,
          [userId],
        )
      ).rows[0];

      await tx.query(
        `UPDATE funding_applications
            SET material_correction_pending = false,
                material_correction_confirmed_at = now(),
                material_correction_confirmed_by = $2,
                updated_at = now()
          WHERE id = $1`,
        [applicationId, userId],
      );

      await this.logEvent(tx, {
        tenantId,
        applicationId,
        eventType: 'material_correction_confirmed',
        actorKind: 'tenant',
        actorId: userId,
        actorName: user?.name || user?.email || 'Applicant',
        isMaterialChange: true,
        message: `Applicant confirmed material correction: ${app.material_correction_summary ?? ''}`,
      });
    });
    return this.getApplication(tenantId, applicationId);
  }

  async withdraw(tenantId: string, userId: string, applicationId: string, reason?: string) {
    await this.db.forTenant(tenantId, async (tx) => {
      const config = await this.getConfig(tx);
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1 FOR UPDATE`, [
          applicationId,
        ])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      if (!config.allowWithdrawalStatuses.includes(app.status)) {
        throw fail(
          'WITHDRAWAL_NOT_ALLOWED',
          409,
          `Applications in "${app.status.replace(/_/g, ' ')}" status cannot be withdrawn.`,
        );
      }
      const user = (
        await tx.query<{ name: string; email: string }>(
          `SELECT name, email FROM users WHERE id = $1`,
          [userId],
        )
      ).rows[0];
      await tx.query(
        `UPDATE funding_applications
            SET status = 'withdrawn', withdrawn_at = now(), decision_reason = COALESCE($2, decision_reason), updated_at = now()
          WHERE id = $1`,
        [applicationId, reason?.trim() || null],
      );
      await this.logEvent(tx, {
        tenantId,
        applicationId,
        eventType: 'withdrawn',
        actorKind: 'tenant',
        actorId: userId,
        actorName: user?.name || user?.email || 'Applicant',
        message: reason?.trim() || 'Application withdrawn by applicant',
      });
    });
    return this.getApplication(tenantId, applicationId);
  }

  async requestSupplierRegistration(
    tenantId: string,
    userId: string,
    input: {
      applicationId?: string;
      supplierName: string;
      contactPerson?: string;
      phone?: string;
      email?: string;
      category: string;
      location?: string;
      notes?: string;
    },
  ) {
    const id = randomUUID();
    await this.db.forTenant(tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO supplier_registration_requests
           (id, tenant_id, application_id, supplier_name, contact_person, phone, email, category, location, notes, requested_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          id,
          tenantId,
          input.applicationId ?? null,
          input.supplierName.trim(),
          input.contactPerson?.trim() || null,
          input.phone?.trim() || null,
          input.email?.trim() || null,
          input.category.trim(),
          input.location?.trim() || null,
          input.notes?.trim() || null,
          userId,
        ],
      );
      await this.audit.record(tx, {
        actorId: userId,
        module: 'islamic',
        action: 'supplier_registration_requested',
        entityType: 'supplier_registration_request',
        entityId: id,
        summary: `Requested onboarding of supplier ${input.supplierName.trim()}`,
      });
    });
    return this.listSupplierRequestsForTenant(tenantId);
  }

  async listSupplierRequestsForTenant(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, application_id, supplier_name, contact_person, phone, email, category, location, notes, status, review_notes, created_at::text
           FROM supplier_registration_requests
          ORDER BY created_at DESC`,
      );
      return { requests: rows };
    });
  }

  // ===================================================================== Platform Staff Review Queue

  async adminGetConfig() {
    return this.pdb.tx((tx) => this.getConfig(tx));
  }

  async adminUpdateConfig(
    staff: { id: string; name: string },
    patch: Partial<FundingConfig>,
    ip?: string,
  ) {
    await this.pdb.tx(async (tx) => {
      const cur = await this.getConfig(tx);
      const next: FundingConfig = {
        microMurabahaMaxKobo: patch.microMurabahaMaxKobo ?? cur.microMurabahaMaxKobo,
        microMurabahaSimplified: patch.microMurabahaSimplified ?? cur.microMurabahaSimplified,
        ijarahLeaseDurations: patch.ijarahLeaseDurations?.length
          ? [...new Set(patch.ijarahLeaseDurations)].sort((a, b) => a - b)
          : cur.ijarahLeaseDurations,
        allowWithdrawalStatuses: patch.allowWithdrawalStatuses ?? cur.allowWithdrawalStatuses,
        reviewStages: patch.reviewStages ?? cur.reviewStages,
        approvalRoles: patch.approvalRoles?.length ? patch.approvalRoles : cur.approvalRoles,
      };
      await tx.query(
        `UPDATE funding_config
            SET micro_murabaha_max_kobo = $1,
                micro_murabaha_simplified = $2,
                ijarah_lease_durations = $3,
                allow_withdrawal_statuses = $4,
                review_stages = $5::jsonb,
                approval_roles = $6,
                updated_by = $7,
                updated_at = now()
          WHERE key = 'default'`,
        [
          next.microMurabahaMaxKobo,
          next.microMurabahaSimplified,
          next.ijarahLeaseDurations,
          next.allowWithdrawalStatuses,
          JSON.stringify(next.reviewStages),
          next.approvalRoles,
          staff.id,
        ],
      );
      await this.platformAudit.record(tx, staff, {
        action: 'funding_config_updated',
        entityType: 'funding_config',
        summary: `Updated funding configuration (Micro-Murabaha max ₦${(next.microMurabahaMaxKobo / 100).toLocaleString('en-NG')})`,
        ip,
      });
    });
    return this.adminGetConfig();
  }

  async adminListApplications(filters: {
    product?: string;
    status?: string;
    from?: string;
    to?: string;
    q?: string;
  }) {
    return this.pdb.tx(async (tx) => {
      const conds: string[] = [`fa.status <> 'draft'`];
      const args: unknown[] = [];

      if (filters.product && filters.product !== 'all') {
        args.push(filters.product);
        conds.push(`fa.product_key = $${args.length}`);
      }
      if (filters.status && filters.status !== 'all') {
        if (filters.status === 'draft') {
          conds.shift(); // allow explicit draft filtering if requested
        }
        args.push(filters.status);
        conds.push(`fa.status = $${args.length}`);
      }
      if (filters.from) {
        args.push(filters.from);
        conds.push(`fa.submitted_at::date >= $${args.length}::date`);
      }
      if (filters.to) {
        args.push(filters.to);
        conds.push(`fa.submitted_at::date <= $${args.length}::date`);
      }
      if (filters.q?.trim()) {
        args.push(`%${filters.q.trim()}%`);
        const idx = args.length;
        conds.push(
          `(fa.reference ILIKE $${idx} OR t.name ILIKE $${idx} OR u.name ILIKE $${idx} OR u.email ILIKE $${idx})`,
        );
      }

      const rows = (
        await tx.query<AppRow>(
          `SELECT fa.*, t.name AS company_name, vp.trading_name AS vendor_name, vp.vendor_code,
                  u.name AS submitting_user_name, u.email AS submitting_user_email
             FROM funding_applications fa
             JOIN tenants t ON t.id = fa.tenant_id
             LEFT JOIN vendor_profiles vp ON vp.id = fa.vendor_id
             LEFT JOIN users u ON u.id = fa.submitted_by
            WHERE ${conds.join(' AND ')}
            ORDER BY fa.submitted_at DESC NULLS LAST, fa.created_at DESC
            LIMIT 200`,
          args,
        )
      ).rows;

      return {
        applications: rows.map((r) => this.mapApplication(r)),
      };
    });
  }

  async adminGetApplication(applicationId: string) {
    return this.pdb.tx(async (tx) => {
      const config = await this.getConfig(tx);
      const row = (
        await tx.query<AppRow>(
          `SELECT fa.*, t.name AS company_name, vp.trading_name AS vendor_name, vp.vendor_code,
                  u.name AS submitting_user_name, u.email AS submitting_user_email
             FROM funding_applications fa
             JOIN tenants t ON t.id = fa.tenant_id
             LEFT JOIN vendor_profiles vp ON vp.id = fa.vendor_id
             LEFT JOIN users u ON u.id = fa.submitted_by
            WHERE fa.id = $1`,
          [applicationId],
        )
      ).rows[0];
      if (!row) throw fail('NOT_FOUND', 404, 'Funding application not found.');

      const vendor = row.vendor_id
        ? ((
            await tx.query(
              `SELECT id, vendor_code, trading_name, business_type, category, contact_phone, contact_email,
                      state, verification_status, subscription_status, published
                 FROM vendor_profiles WHERE id = $1`,
              [row.vendor_id],
            )
          ).rows[0] ?? null)
        : null;

      const attachments = (
        await tx.query<{
          id: string;
          file_name: string;
          mime: string;
          size_bytes: number;
          uploaded_at: string;
          scan_status: string;
        }>(
          `SELECT id, file_name, mime, size_bytes, uploaded_at::text, scan_status
             FROM attachments
            WHERE entity_type = 'funding_application' AND entity_id = $1
            ORDER BY uploaded_at ASC`,
          [applicationId],
        )
      ).rows;

      const events = (
        await tx.query<{
          id: string;
          event_type: string;
          actor_kind: string;
          actor_name: string;
          is_internal: boolean;
          is_material_change: boolean;
          message: string | null;
          payload: Record<string, unknown>;
          created_at: string;
        }>(
          `SELECT id, event_type, actor_kind, actor_name, is_internal, is_material_change, message, payload, created_at::text
             FROM funding_application_events
            WHERE application_id = $1
            ORDER BY created_at ASC`,
          [applicationId],
        )
      ).rows;

      return {
        config,
        application: this.mapApplication(row),
        calculations: this.computeCalculations(row),
        vendor,
        attachments: attachments.map((a) => ({
          id: a.id,
          fileName: a.file_name,
          mime: a.mime,
          size: a.size_bytes,
          uploadedAt: a.uploaded_at,
          scanStatus: a.scan_status,
        })),
        events: events.map((e) => ({
          id: e.id,
          eventType: e.event_type,
          actorKind: e.actor_kind,
          actorName: e.actor_name,
          isInternal: e.is_internal,
          isMaterialChange: e.is_material_change,
          message: e.message,
          payload: e.payload,
          createdAt: e.created_at,
        })),
      };
    });
  }

  async adminStartReview(staff: { id: string; name: string }, applicationId: string, ip?: string) {
    await this.pdb.tx(async (tx) => {
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1 FOR UPDATE`, [
          applicationId,
        ])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      if (app.status !== 'submitted') {
        throw fail('INVALID_STATE', 409, 'Only submitted applications can move into Under Review.');
      }
      await tx.query(
        `UPDATE funding_applications
            SET status = 'under_review', reviewed_by = $2, reviewed_by_name = $3, updated_at = now()
          WHERE id = $1`,
        [applicationId, staff.id, staff.name],
      );
      await this.logEvent(tx, {
        tenantId: app.tenant_id,
        applicationId,
        eventType: 'review_started',
        actorKind: 'staff',
        actorId: staff.id,
        actorName: staff.name,
        message: 'Application moved to Under Review',
      });
      await this.platformAudit.record(tx, staff, {
        action: 'funding_review_started',
        entityType: 'funding_application',
        entityId: applicationId,
        summary: `Started review for ${app.reference ?? applicationId}`,
        ip,
      });
    });
    return this.adminGetApplication(applicationId);
  }

  async adminRequestInfo(
    staff: { id: string; name: string },
    applicationId: string,
    message: string,
    ip?: string,
  ) {
    const clean = message.trim();
    if (clean.length < 3) {
      throw fail('VALIDATION_ERROR', 400, 'Specify what additional information is needed.');
    }
    const target = await this.pdb.tx(async (tx) => {
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1 FOR UPDATE`, [
          applicationId,
        ])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      if (!['submitted', 'under_review', 'additional_info_required'].includes(app.status)) {
        throw fail('INVALID_STATE', 409, 'Cannot request more information at this stage.');
      }
      await tx.query(
        `UPDATE funding_applications
            SET status = 'additional_info_required',
                info_request_message = $2,
                reviewed_by = $3,
                reviewed_by_name = $4,
                updated_at = now()
          WHERE id = $1`,
        [applicationId, clean, staff.id, staff.name],
      );
      await this.logEvent(tx, {
        tenantId: app.tenant_id,
        applicationId,
        eventType: 'info_requested',
        actorKind: 'staff',
        actorId: staff.id,
        actorName: staff.name,
        message: clean,
      });
      await this.platformAudit.record(tx, staff, {
        action: 'funding_info_requested',
        entityType: 'funding_application',
        entityId: applicationId,
        summary: `Requested additional information on ${app.reference ?? applicationId}`,
        ip,
      });
      return { tenantId: app.tenant_id, reference: app.reference };
    });

    await this.notifyApplicantUsers(
      target.tenantId,
      `Action needed on funding application ${target.reference ?? ''}`.trim(),
      clean,
      `/halal-finance/funding/applications/${applicationId}`,
      applicationId,
    );

    return this.adminGetApplication(applicationId);
  }

  async adminApprove(
    staff: { id: string; name: string; role: string },
    applicationId: string,
    note?: string,
    ip?: string,
  ) {
    const target = await this.pdb.tx(async (tx) => {
      const config = await this.getConfig(tx);
      if (config.approvalRoles.length > 0 && !config.approvalRoles.includes(staff.role)) {
        throw fail(
          'FORBIDDEN',
          403,
          'Your staff role is not configured to approve financing applications.',
        );
      }
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1 FOR UPDATE`, [
          applicationId,
        ])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      if (!['submitted', 'under_review', 'additional_info_required'].includes(app.status)) {
        throw fail('INVALID_STATE', 409, 'Only active review applications can be approved.');
      }
      if (app.material_correction_pending) {
        throw fail(
          'MATERIAL_CORRECTION_UNCONFIRMED',
          409,
          'Applicant must confirm pending material changes before approval.',
        );
      }

      await tx.query(
        `UPDATE funding_applications
            SET status = 'approved',
                decision_reason = COALESCE($2, decision_reason),
                reviewed_by = $3,
                reviewed_by_name = $4,
                decided_at = now(),
                updated_at = now()
          WHERE id = $1`,
        [applicationId, note?.trim() || null, staff.id, staff.name],
      );
      await this.logEvent(tx, {
        tenantId: app.tenant_id,
        applicationId,
        eventType: 'approved',
        actorKind: 'staff',
        actorId: staff.id,
        actorName: staff.name,
        message: note?.trim() || 'Application approved at review stage',
      });
      await this.platformAudit.record(tx, staff, {
        action: 'funding_approved',
        entityType: 'funding_application',
        entityId: applicationId,
        summary: `Approved ${app.reference ?? applicationId} (application-review stage)`,
        ip,
      });
      return { tenantId: app.tenant_id, reference: app.reference };
    });

    await this.notifyApplicantUsers(
      target.tenantId,
      `Funding application ${target.reference ?? ''} approved`.trim(),
      'Your application has passed the application-review stage. Bank review terms apply.',
      `/halal-finance/funding/applications/${applicationId}`,
      applicationId,
    );

    return this.adminGetApplication(applicationId);
  }

  async adminDecline(
    staff: { id: string; name: string; role: string },
    applicationId: string,
    reason: string,
    ip?: string,
  ) {
    const clean = reason.trim();
    if (clean.length < 3) {
      throw fail('VALIDATION_ERROR', 400, 'A decline reason is required.');
    }
    const target = await this.pdb.tx(async (tx) => {
      const config = await this.getConfig(tx);
      if (config.approvalRoles.length > 0 && !config.approvalRoles.includes(staff.role)) {
        throw fail(
          'FORBIDDEN',
          403,
          'Your staff role is not configured to decline financing applications.',
        );
      }
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1 FOR UPDATE`, [
          applicationId,
        ])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      if (!['submitted', 'under_review', 'additional_info_required'].includes(app.status)) {
        throw fail('INVALID_STATE', 409, 'Only active review applications can be declined.');
      }
      await tx.query(
        `UPDATE funding_applications
            SET status = 'declined',
                decision_reason = $2,
                reviewed_by = $3,
                reviewed_by_name = $4,
                decided_at = now(),
                updated_at = now()
          WHERE id = $1`,
        [applicationId, clean, staff.id, staff.name],
      );
      await this.logEvent(tx, {
        tenantId: app.tenant_id,
        applicationId,
        eventType: 'declined',
        actorKind: 'staff',
        actorId: staff.id,
        actorName: staff.name,
        message: clean,
      });
      await this.platformAudit.record(tx, staff, {
        action: 'funding_declined',
        entityType: 'funding_application',
        entityId: applicationId,
        summary: `Declined ${app.reference ?? applicationId}: ${clean}`,
        ip,
      });
      return { tenantId: app.tenant_id, reference: app.reference };
    });

    await this.notifyApplicantUsers(
      target.tenantId,
      `Funding application ${target.reference ?? ''} declined`.trim(),
      `Reason: ${clean}`,
      `/halal-finance/funding/applications/${applicationId}`,
      applicationId,
    );

    return this.adminGetApplication(applicationId);
  }

  async adminAddNote(
    staff: { id: string; name: string },
    applicationId: string,
    note: string,
    ip?: string,
  ) {
    const clean = note.trim();
    if (clean.length < 2) {
      throw fail('VALIDATION_ERROR', 400, 'Enter an internal note.');
    }
    await this.pdb.tx(async (tx) => {
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1`, [applicationId])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      await this.logEvent(tx, {
        tenantId: app.tenant_id,
        applicationId,
        eventType: 'internal_note',
        actorKind: 'staff',
        actorId: staff.id,
        actorName: staff.name,
        isInternal: true,
        message: clean,
      });
      await this.platformAudit.record(tx, staff, {
        action: 'funding_internal_note',
        entityType: 'funding_application',
        entityId: applicationId,
        summary: `Added internal note on ${app.reference ?? applicationId}`,
        ip,
      });
    });
    return this.adminGetApplication(applicationId);
  }

  async adminLogCorrection(
    staff: { id: string; name: string },
    applicationId: string,
    input: { summary: string; material: boolean; updatedAnswers?: Record<string, unknown> },
    ip?: string,
  ) {
    const summary = input.summary.trim();
    if (summary.length < 3) {
      throw fail('VALIDATION_ERROR', 400, 'Describe the correction made.');
    }
    const target = await this.pdb.tx(async (tx) => {
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1 FOR UPDATE`, [
          applicationId,
        ])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      const nextAnswers = input.updatedAnswers
        ? { ...(app.answers ?? {}), ...input.updatedAnswers }
        : app.answers;
      const nextReqAmount = requestedAmountForProduct(app.product_key, nextAnswers);

      await tx.query(
        `UPDATE funding_applications
            SET answers = $2::jsonb,
                requested_amount_kobo = $3::bigint,
                estimated_cost_kobo = CASE WHEN $3::bigint > 0 THEN $3::bigint ELSE estimated_cost_kobo END,
                material_correction_pending = CASE WHEN $4::boolean THEN true ELSE material_correction_pending END,
                material_correction_summary = CASE WHEN $4::boolean THEN $5::text ELSE material_correction_summary END,
                updated_at = now()
          WHERE id = $1`,
        [applicationId, JSON.stringify(nextAnswers), nextReqAmount, input.material, summary],
      );
      await this.logEvent(tx, {
        tenantId: app.tenant_id,
        applicationId,
        eventType: 'correction_logged',
        actorKind: 'staff',
        actorId: staff.id,
        actorName: staff.name,
        isMaterialChange: input.material,
        message: summary,
        payload: { updatedKeys: Object.keys(input.updatedAnswers ?? {}) },
      });
      await this.platformAudit.record(tx, staff, {
        action: 'funding_correction_logged',
        entityType: 'funding_application',
        entityId: applicationId,
        summary: `Logged ${input.material ? 'material ' : ''}correction on ${app.reference ?? applicationId}: ${summary}`,
        ip,
      });
      return { tenantId: app.tenant_id, reference: app.reference };
    });

    if (input.material) {
      await this.notifyApplicantUsers(
        target.tenantId,
        `Confirm change on application ${target.reference ?? ''}`.trim(),
        summary,
        `/halal-finance/funding/applications/${applicationId}`,
        applicationId,
      );
    }

    return this.adminGetApplication(applicationId);
  }

  async adminSupplierCheck(
    staff: { id: string; name: string },
    applicationId: string,
    checks: {
      quotationConfirmed: boolean;
      priceConfirmed: boolean;
      quantityConfirmed: boolean;
      stockAvailableConfirmed: boolean;
      supplierConfirmed: boolean;
      notes?: string;
    },
    ip?: string,
  ) {
    await this.pdb.tx(async (tx) => {
      const app = (
        await tx.query<AppRow>(`SELECT * FROM funding_applications WHERE id = $1 FOR UPDATE`, [
          applicationId,
        ])
      ).rows[0];
      if (!app) throw fail('NOT_FOUND', 404, 'Funding application not found.');
      const payload = {
        ...checks,
        notes: checks.notes?.trim() || '',
        checkedBy: staff.name,
        checkedAt: new Date().toISOString(),
      };
      await tx.query(
        `UPDATE funding_applications
            SET supplier_verification = $2::jsonb, updated_at = now()
          WHERE id = $1`,
        [applicationId, JSON.stringify(payload)],
      );
      await this.logEvent(tx, {
        tenantId: app.tenant_id,
        applicationId,
        eventType: 'supplier_check_updated',
        actorKind: 'staff',
        actorId: staff.id,
        actorName: staff.name,
        isInternal: true,
        message: `Updated Murabaha supplier/quotation confirmation`,
        payload,
      });
      await this.platformAudit.record(tx, staff, {
        action: 'funding_supplier_check',
        entityType: 'funding_application',
        entityId: applicationId,
        summary: `Recorded supplier & quotation check for ${app.reference ?? applicationId}`,
        ip,
      });
    });
    return this.adminGetApplication(applicationId);
  }

  async adminListSupplierRequests(status = 'all') {
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT s.*, t.name AS company_name
           FROM supplier_registration_requests s
           JOIN tenants t ON t.id = s.tenant_id
          WHERE ($1 = 'all' OR s.status = $1)
          ORDER BY s.created_at DESC
          LIMIT 200`,
        [status],
      );
      return { requests: rows };
    });
  }

  async adminReviewSupplierRequest(
    staff: { id: string; name: string },
    id: string,
    input: { status: 'invited' | 'verified' | 'rejected'; reviewNotes?: string },
    ip?: string,
  ) {
    await this.pdb.tx(async (tx) => {
      const res = await tx.query(
        `UPDATE supplier_registration_requests
            SET status = $2, reviewed_by = $3, review_notes = $4, updated_at = now()
          WHERE id = $1 RETURNING supplier_name`,
        [id, input.status, staff.id, input.reviewNotes?.trim() || null],
      );
      if (!res.rowCount) throw fail('NOT_FOUND', 404, 'Supplier registration request not found.');
      await this.platformAudit.record(tx, staff, {
        action: 'supplier_request_reviewed',
        entityType: 'supplier_registration_request',
        entityId: id,
        summary: `Marked supplier request "${res.rows[0].supplier_name}" as ${input.status}`,
        ip,
      });
    });
    return { ok: true };
  }

  // ---- Customer-controlled Admin Console Financial Records Consent ----

  async getFinancialConsent(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query<{
        funding_financial_consent: boolean;
        funding_consent_version: string | null;
        funding_consent_granted_at: string | null;
        funding_consent_revoked_at: string | null;
      }>(
        `SELECT funding_financial_consent,
                funding_consent_version,
                funding_consent_granted_at::text,
                funding_consent_revoked_at::text
           FROM tenants
          WHERE id = $1`,
        [tenantId],
      );
      const r = rows[0];
      return {
        consentGranted: Boolean(r?.funding_financial_consent),
        version: r?.funding_consent_version ?? null,
        grantedAt: r?.funding_consent_granted_at ?? null,
        revokedAt: r?.funding_consent_revoked_at ?? null,
      };
    });
  }

  // ---- Funding Terms and Conditions (published by staff in the Admin Console) ----

  private async termsRow(version?: string) {
    return this.db.withoutTenant(async (tx) => {
      const r = await tx.query<{
        version: string;
        title: string;
        lead: string | null;
        body: string;
        published_at: string;
        status: string;
      }>(
        `SELECT version, title, lead, body, published_at::text, status
           FROM funding_terms_versions
          WHERE ${version ? 'version = $1' : "status = 'published'"}`,
        version ? [version] : [],
      );
      return r.rows[0] ?? null;
    });
  }

  /** The terms in force, or a past version by name: for the public terms page. */
  async publishedTerms(version?: string) {
    const r = await this.termsRow(version);
    if (!r || r.status === 'draft') {
      throw fail('NOT_FOUND', 404, 'Those funding terms were not found.');
    }
    return {
      version: r.version,
      title: r.title,
      lead: r.lead,
      body: r.body,
      publishedAt: r.published_at,
      current: r.status === 'published',
    };
  }

  /**
   * The version a business is agreeing to. The consent window says which version it shows; if
   * staff published a new one while it was open, the business has to read that one first.
   */
  async termsVersionToAgree(shown?: string): Promise<string> {
    const current = (await this.termsRow())?.version;
    if (!current) {
      throw fail('TERMS_UNAVAILABLE', 503, 'The funding terms are not available right now.');
    }
    if (shown && shown !== current) {
      throw fail(
        'TERMS_CHANGED',
        409,
        'The funding terms were updated while you were reading them. Please review the new version and agree again.',
      );
    }
    return current;
  }

  async setFinancialConsent(tenantId: string, userId: string, granted: boolean, version?: string) {
    if (granted && !version) version = await this.termsVersionToAgree();
    await this.db.forTenant(tenantId, async (tx) => {
      if (granted) {
        await tx.query(
          `UPDATE tenants
              SET funding_financial_consent = true,
                  funding_consent_version = $2,
                  funding_consent_granted_at = now(),
                  funding_consent_granted_by = $3,
                  funding_consent_revoked_at = NULL,
                  funding_consent_revoked_by = NULL
            WHERE id = $1`,
          [tenantId, version, userId],
        );
      } else {
        await tx.query(
          `UPDATE tenants
              SET funding_financial_consent = false,
                  funding_consent_revoked_at = now(),
                  funding_consent_revoked_by = $2
            WHERE id = $1`,
          [tenantId, userId],
        );
      }
      await this.audit.record(tx, {
        module: 'funding',
        action: granted ? 'financial_consent_granted' : 'financial_consent_revoked',
        category: 'security',
        entityType: 'tenant',
        entityId: tenantId,
        summary: granted
          ? `Accepted Funding Terms & Conditions (${version}) and enabled Admin Console financial records visibility`
          : 'Revoked Admin Console financial records visibility',
      });
    });
    // read back after the change is committed: a read inside would see the old state
    return this.getFinancialConsent(tenantId);
  }
}
