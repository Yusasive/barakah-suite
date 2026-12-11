import { FoundationListingService } from './foundation-listing.service.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  KYC_CRITERIA,
  kycCriterionSchema,
  moderateVendorReviewSchema,
  resolveVendorComplaintSchema,
  reviewKycSchema,
  updateVendorRankingConfigSchema,
} from '@barakah/contracts';
import { z } from 'zod';
import { AmanahService } from '../../amanah/amanah.service.js';
import { AttachmentsService } from '../../attachments/attachments.service.js';
import { DomainError } from '../../common/domain-error.js';
import { Public } from '../../common/public.decorator.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformDbService } from './platform-db.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need } from './staff-permissions.js';
import { paged, pageSql, readPage } from './paging.js';

const uuid = new ParseUUIDPipe();
const vendorReviewSchema = z.object({
  action: z.enum(['approve', 'reject', 'suspend', 'reactivate', 'feature', 'unfeature']),
  reason: z.string().trim().max(500).optional(),
});

@Controller('admin')
@Public()
@UseGuards(PlatformGuard)
export class PlatformKycVendorController {
  constructor(
    @Inject(PlatformDbService) private readonly pdb: PlatformDbService,
    @Inject(AmanahService) private readonly amanah: AmanahService,
    @Inject(AttachmentsService) private readonly attachments: AttachmentsService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(FoundationListingService) private readonly listing: FoundationListingService,
  ) {}

  @Get('kyc')
  async listKyc(
    @Req() req: StaffRequest,
    @Query('status') status = 'pending',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const page = readPage(limit, offset);
    need(req.staff!, 'kyc:review');
    const filterPending = status === 'pending';
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        tenant_id: string;
        company_name: string;
        criterion: string;
        status: string;
        reference_no: string | null;
        evidence_note: string | null;
        attachment_id: string | null;
        submitted_at: string | null;
        reviewed_at: string | null;
        review_reason: string | null;
        expires_at: string | null;
        documents: Array<{ id: string; fileName: string; mime: string; sizeBytes: number }>;
      }>(
        `SELECT count(*) OVER()::int AS total_count, k.id, k.tenant_id, t.name AS company_name, k.criterion, k.status,
                k.reference_no, k.evidence_note, k.attachment_id, k.submitted_at::text,
                k.reviewed_at::text, k.review_reason, k.expires_at::text,
                COALESCE((
                  SELECT json_agg(
                    json_build_object(
                      'id', a.id,
                      'fileName', a.file_name,
                      'mime', a.mime,
                      'sizeBytes', a.size_bytes
                    ) ORDER BY a.uploaded_at DESC
                  )
                  FROM attachments a
                  WHERE a.tenant_id = k.tenant_id
                    AND a.entity_type = 'kyc'
                    AND (a.entity_id = k.id OR (k.attachment_id IS NOT NULL AND a.id = k.attachment_id))
                ), '[]'::json) AS documents
           FROM kyc_verifications k
           JOIN tenants t ON t.id = k.tenant_id
          WHERE ($1::boolean = false OR k.tenant_id IN (
            SELECT DISTINCT tenant_id FROM kyc_verifications WHERE status = 'pending'
          ))
          ORDER BY t.name ASC, k.submitted_at ASC NULLS LAST
          ${pageSql(page)}`,
        [filterPending],
      );
      const pg = paged(rows, page);
      return { items: pg.rows, total: pg.total, limit: pg.limit, offset: pg.offset };
    });
  }

  /**
   * The KYC queue by business: each one's progress across every criterion, plus the counts behind the tabs.
   * tab: pending (something to review), rejected, expiring (approved, ends within 30 days), verified (all approved), all.
   */
  @Get('kyc/businesses')
  async listKycBusinesses(
    @Req() req: StaffRequest,
    @Query('tab') rawTab = 'pending',
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    need(req.staff!, 'kyc:review');
    const page = readPage(limit, offset);
    const tabs = ['pending', 'rejected', 'expiring', 'verified', 'all'] as const;
    const tab = (tabs as readonly string[]).includes(rawTab) ? rawTab : 'pending';
    const total = KYC_CRITERIA.length;
    const term = search?.trim() ? `%${search.trim().replace(/[\\%_]/g, (c) => '\\' + c)}%` : null;
    const SUMMARY = `
      WITH s AS (
        SELECT k.tenant_id, t.name AS company_name,
               count(*) FILTER (WHERE k.status = 'approved')::int AS approved,
               count(*) FILTER (WHERE k.status = 'pending')::int AS pending,
               count(*) FILTER (WHERE k.status IN ('rejected', 'revoked'))::int AS rejected,
               count(*) FILTER (WHERE k.status = 'expired'
                                   OR (k.status = 'approved' AND k.expires_at < current_date + 30))::int AS expiring,
               min(k.submitted_at) FILTER (WHERE k.status = 'pending') AS oldest_pending_at,
               max(k.submitted_at) AS last_submitted_at
          FROM kyc_verifications k JOIN tenants t ON t.id = k.tenant_id
         WHERE ($1::text IS NULL OR t.name ILIKE $1)
         GROUP BY k.tenant_id, t.name
      )`;
    const where = {
      pending: 's.pending > 0',
      rejected: 's.rejected > 0',
      expiring: 's.expiring > 0',
      verified: `s.approved >= ${total}`,
      all: 'true',
    }[tab as (typeof tabs)[number]];
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query(
        `${SUMMARY}
         SELECT count(*) OVER()::int AS total_count, s.tenant_id, s.company_name, s.approved, s.pending,
                s.rejected, s.expiring, s.oldest_pending_at::text, s.last_submitted_at::text
           FROM s WHERE ${where}
          ORDER BY ${tab === 'pending' ? 's.oldest_pending_at ASC NULLS LAST' : 'lower(s.company_name)'}
          ${pageSql(page)}`,
        [term],
      );
      const counts = (
        await tx.query(
          `${SUMMARY}
           SELECT count(*) FILTER (WHERE s.pending > 0)::int AS pending,
                  count(*) FILTER (WHERE s.rejected > 0)::int AS rejected,
                  count(*) FILTER (WHERE s.expiring > 0)::int AS expiring,
                  count(*) FILTER (WHERE s.approved >= ${total})::int AS verified,
                  count(*)::int AS all
             FROM s`,
          [term],
        )
      ).rows[0];
      const pg = paged(rows, page);
      return {
        items: pg.rows.map((r) => ({
          tenantId: r.tenant_id as string,
          companyName: r.company_name as string,
          approved: r.approved as number,
          pending: r.pending as number,
          rejected: r.rejected as number,
          expiring: r.expiring as number,
          totalCriteria: total,
          oldestPendingAt: (r.oldest_pending_at as string | null) ?? null,
          lastSubmittedAt: (r.last_submitted_at as string | null) ?? null,
        })),
        counts,
        total: pg.total,
        limit: pg.limit,
        offset: pg.offset,
      };
    });
  }

  /** One business's KYC: every criterion (submitted or not) with its reference, notes, review and documents. */
  @Get('kyc/businesses/:tenantId')
  async kycBusiness(@Req() req: StaffRequest, @Param('tenantId', uuid) tenantId: string) {
    need(req.staff!, 'kyc:review');
    return this.pdb.tx(async (tx) => {
      const company = (
        await tx.query<{ id: string; name: string }>(`SELECT id, name FROM tenants WHERE id = $1`, [
          tenantId,
        ])
      ).rows[0];
      if (!company) throw new DomainError('NOT_FOUND', 404, 'Business not found.');
      const { rows } = await tx.query(
        `SELECT k.id, k.criterion, k.status, k.reference_no, k.evidence_note, k.review_reason,
                k.submitted_at::text, k.reviewed_at::text, k.expires_at::text,
                COALESCE((
                  SELECT json_agg(json_build_object('id', a.id, 'fileName', a.file_name, 'mime', a.mime,
                                                    'sizeBytes', a.size_bytes) ORDER BY a.uploaded_at DESC)
                    FROM attachments a
                   WHERE a.tenant_id = k.tenant_id AND a.entity_type = 'kyc'
                     AND (a.entity_id = k.id OR (k.attachment_id IS NOT NULL AND a.id = k.attachment_id))
                ), '[]'::json) AS documents
           FROM kyc_verifications k
          WHERE k.tenant_id = $1`,
        [tenantId],
      );
      const byKey = new Map(rows.map((r) => [r.criterion as string, r]));
      return {
        company: { id: company.id, name: company.name },
        checks: KYC_CRITERIA.map((c) => {
          const r = byKey.get(c.key);
          return {
            criterion: c.key,
            label: c.label,
            mandatory: c.mandatory,
            id: (r?.id as string | undefined) ?? null,
            status: (r?.status as string | undefined) ?? 'not_submitted',
            referenceNo: (r?.reference_no as string | null | undefined) ?? null,
            evidenceNote: (r?.evidence_note as string | null | undefined) ?? null,
            reviewReason: (r?.review_reason as string | null | undefined) ?? null,
            submittedAt: (r?.submitted_at as string | null | undefined) ?? null,
            reviewedAt: (r?.reviewed_at as string | null | undefined) ?? null,
            expiresAt: (r?.expires_at as string | null | undefined) ?? null,
            documents:
              (r?.documents as
                | Array<{ id: string; fileName: string; mime: string; sizeBytes: number }>
                | undefined) ?? [],
          };
        }),
      };
    });
  }

  @Get('kyc/:tenantId/:kycId/documents/:attId')
  async downloadKycDocument(
    @Req() req: StaffRequest,
    @Param('tenantId', uuid) tenantId: string,
    @Param('kycId', uuid) kycId: string,
    @Param('attId', uuid) attId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    need(req.staff!, 'kyc:review');
    const file = await this.attachments.downloadForTenant(tenantId, 'kyc', kycId, attId);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(file.content);
  }

  @Post('kyc/:tenantId/:criterion/review')
  @HttpCode(200)
  async reviewKyc(
    @Req() req: StaffRequest,
    @Param('tenantId', uuid) tenantId: string,
    @Param('criterion') rawCriterion: string,
    @Body() body: unknown,
  ) {
    need(req.staff!, 'kyc:review');
    const criterion = kycCriterionSchema.safeParse(rawCriterion);
    if (!criterion.success) {
      throw new DomainError('VALIDATION_ERROR', 400, 'Invalid KYC criterion.');
    }
    const parsed = reviewKycSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid KYC review payload.',
      );
    }
    await this.amanah.reviewKyc(tenantId, req.staff!.id, criterion.data, parsed.data);
    // a Zakah & Waqf organisation is listed for businesses once its KYC is complete, and taken off if a check fails
    const listing = await this.listing.syncFromKyc(
      tenantId,
      req.staff!,
      parsed.data.decision,
      req.ip,
    );
    return { ok: true, ...listing };
  }

  @Get('vendors')
  async listVendors(
    @Req() req: StaffRequest,
    @Query('status') status = 'all',
    @Query('featured') featured = 'all',
    @Query('tier') tier = 'all',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('search') search?: string,
  ) {
    const page = readPage(limit, offset);
    need(req.staff!, 'vendors:manage');
    const term = search?.trim() ? `%${search.trim().replace(/[\\%_]/g, (c) => '\\' + c)}%` : null;
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        tenant_id: string;
        company_name: string;
        vendor_code: string;
        trading_name: string;
        business_type: string;
        category: string;
        state: string | null;
        tier: string;
        subscription_status: string;
        verification_status: string;
        compliance_restricted: boolean;
        restriction_reason: string | null;
        published: boolean;
        featured: boolean;
        badges: string[];
        rating_avg: string;
        review_count: number;
        product_count: number;
        created_at: string;
      }>(
        `SELECT count(*) OVER()::int AS total_count, vp.id, vp.tenant_id, t.name AS company_name, vp.vendor_code, vp.trading_name,
                vp.business_type, vp.category, vp.state, vp.tier, vp.subscription_status,
                vp.verification_status, vp.compliance_restricted, vp.restriction_reason,
                vp.published, vp.featured, vp.badges, vp.rating_avg::text, vp.review_count,
                vp.created_at::text,
                (SELECT COUNT(*)::int FROM vendor_products p WHERE p.vendor_id = vp.id) AS product_count
           FROM vendor_profiles vp
           JOIN tenants t ON t.id = vp.tenant_id
          WHERE ($1 = 'all'
                 OR ($1 IN ('restricted', 'suspended') AND vp.compliance_restricted = true)
                 OR ($1 NOT IN ('restricted', 'suspended') AND vp.verification_status = $1))
            AND ($2 = 'all'
                 OR ($2 = 'featured' AND vp.featured = true)
                 OR ($2 = 'not_featured' AND vp.featured = false))
            AND ($3 = 'all' OR LOWER(vp.tier) = LOWER($3))
            AND ($4::text IS NULL OR vp.trading_name ILIKE $4 OR t.name ILIKE $4 OR vp.vendor_code ILIKE $4)
          ORDER BY vp.created_at DESC
          ${pageSql(page)}`,
        [status, featured, tier, term],
      );
      const pg = paged(rows, page);
      return { vendors: pg.rows, total: pg.total, limit: pg.limit, offset: pg.offset };
    });
  }

  @Post('vendors/:vendorId/review')
  @HttpCode(200)
  async reviewVendor(
    @Req() req: StaffRequest,
    @Param('vendorId', uuid) vendorId: string,
    @Body() body: unknown,
  ) {
    need(req.staff!, 'vendors:manage');
    const parsed = vendorReviewSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 400, 'Invalid vendor review action.');
    }
    const { action, reason } = parsed.data;
    if ((action === 'reject' || action === 'suspend') && !reason?.trim()) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        'A reason is required to reject or suspend a vendor.',
      );
    }
    return this.pdb.tx(async (tx) => {
      let sql: string;
      let params: unknown[];
      if (action === 'approve') {
        sql = `UPDATE vendor_profiles
                  SET verification_status = 'approved', compliance_restricted = false,
                      restriction_reason = NULL,
                      badges = CASE WHEN NOT ('verified_kyc' = ANY(badges)) THEN array_append(badges, 'verified_kyc') ELSE badges END,
                      updated_at = now()
                WHERE id = $1 RETURNING id`;
        params = [vendorId];
      } else if (action === 'reject') {
        sql = `UPDATE vendor_profiles
                  SET verification_status = 'rejected', restriction_reason = $2, updated_at = now()
                WHERE id = $1 RETURNING id`;
        params = [vendorId, reason];
      } else if (action === 'suspend') {
        sql = `UPDATE vendor_profiles
                  SET compliance_restricted = true, restriction_reason = $2, updated_at = now()
                WHERE id = $1 RETURNING id`;
        params = [vendorId, reason];
      } else if (action === 'feature') {
        sql = `UPDATE vendor_profiles SET featured = true, updated_at = now() WHERE id = $1 RETURNING id`;
        params = [vendorId];
      } else if (action === 'unfeature') {
        sql = `UPDATE vendor_profiles SET featured = false, updated_at = now() WHERE id = $1 RETURNING id`;
        params = [vendorId];
      } else {
        sql = `UPDATE vendor_profiles
                  SET compliance_restricted = false, restriction_reason = NULL, updated_at = now()
                WHERE id = $1 RETURNING id`;
        params = [vendorId];
      }
      const res = await tx.query(sql, params);
      if (res.rowCount === 0) throw new DomainError('NOT_FOUND', 404, 'Vendor not found.');
      await this.audit.record(tx, req.staff!, {
        action: `vendor_${action}`,
        entityType: 'vendor_profile',
        entityId: vendorId,
        summary: `Vendor ${action}${reason ? `: ${reason}` : ''}`,
        ip: req.ip,
      });
      return { ok: true };
    });
  }

  @Get('vendors/complaints')
  async listComplaints(
    @Req() req: StaffRequest,
    @Query('status') status = 'all',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const page = readPage(limit, offset);
    need(req.staff!, 'vendors:manage');
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT count(*) OVER()::int AS total_count, c.id, c.vendor_id, vp.trading_name AS vendor_name, t.name AS complainant_name,
                c.category, c.description, c.evidence_reference, c.status,
                c.resolution_note, c.action_taken, c.created_at::text
           FROM vendor_complaints c
           JOIN vendor_profiles vp ON vp.id = c.vendor_id
           JOIN tenants t ON t.id = c.tenant_id
          WHERE ($1 = 'all' OR c.status = $1)
          ORDER BY (c.status IN ('open', 'investigating')) DESC, c.created_at ASC
          ${pageSql(page)}`,
        [status],
      );
      const pg = paged(rows, page);
      return { complaints: pg.rows, total: pg.total, limit: pg.limit, offset: pg.offset };
    });
  }

  @Post('vendors/complaints/:id/resolve')
  @HttpCode(200)
  async resolveComplaint(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    need(req.staff!, 'vendors:manage');
    const parsed = resolveVendorComplaintSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid complaint resolution.',
      );
    }
    return this.pdb.tx(async (tx) => {
      const q = await tx.query<{ vendor_id: string }>(
        `UPDATE vendor_complaints
            SET status = $2, resolution_note = $3, action_taken = $4,
                reviewed_by = $5, reviewed_at = now(), updated_at = now()
          WHERE id = $1
          RETURNING vendor_id`,
        [
          id,
          parsed.data.status,
          parsed.data.resolutionNote,
          parsed.data.actionTaken,
          req.staff!.id,
        ],
      );
      if (q.rowCount === 0) throw new DomainError('NOT_FOUND', 404, 'Complaint not found.');

      if (parsed.data.actionTaken === 'suspend_vendor') {
        await tx.query(
          `UPDATE vendor_profiles
              SET compliance_restricted = true, restriction_reason = $2, updated_at = now()
            WHERE id = $1`,
          [q.rows[0]!.vendor_id, parsed.data.resolutionNote],
        );
      }

      await this.audit.record(tx, req.staff!, {
        action: `vendor_complaint_${parsed.data.status}`,
        entityType: 'vendor_complaint',
        entityId: id,
        summary: `Resolved vendor complaint (${parsed.data.actionTaken}): ${parsed.data.resolutionNote}`,
        ip: req.ip,
      });
      return { ok: true };
    });
  }

  @Get('vendors/reviews')
  async listReviews(
    @Req() req: StaffRequest,
    @Query('status') status = 'all',
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const page = readPage(limit, offset);
    need(req.staff!, 'vendors:manage');
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT count(*) OVER()::int AS total_count, r.id, r.vendor_id, vp.trading_name AS vendor_name, t.name AS reviewer_name,
                r.source_type, r.overall_rating::text, r.comment, r.status,
                r.moderation_reason, r.created_at::text
           FROM vendor_reviews r
           JOIN vendor_profiles vp ON vp.id = r.vendor_id
           JOIN tenants t ON t.id = r.tenant_id
          WHERE ($1 = 'all' OR r.status = $1)
          ORDER BY r.created_at DESC
          ${pageSql(page)}`,
        [status],
      );
      const pg = paged(rows, page);
      return { reviews: pg.rows, total: pg.total, limit: pg.limit, offset: pg.offset };
    });
  }

  @Post('vendors/reviews/:id/moderate')
  @HttpCode(200)
  async moderateReview(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ) {
    need(req.staff!, 'vendors:manage');
    const parsed = moderateVendorReviewSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid review moderation.',
      );
    }
    return this.pdb.tx(async (tx) => {
      const q = await tx.query<{ vendor_id: string }>(
        `UPDATE vendor_reviews
            SET status = $2, moderation_reason = $3, moderated_by = $4, moderated_at = now()
          WHERE id = $1
          RETURNING vendor_id`,
        [id, parsed.data.status, parsed.data.reason, req.staff!.id],
      );
      if (q.rowCount === 0) throw new DomainError('NOT_FOUND', 404, 'Review not found.');

      const vendorId = q.rows[0]!.vendor_id;
      await tx.query(
        `UPDATE vendor_profiles vp
            SET rating_avg = COALESCE((SELECT ROUND(AVG(overall_rating), 2) FROM vendor_reviews r WHERE r.vendor_id = vp.id AND r.status = 'published'), 0),
                review_count = (SELECT COUNT(*)::int FROM vendor_reviews r WHERE r.vendor_id = vp.id AND r.status = 'published'),
                updated_at = now()
          WHERE vp.id = $1`,
        [vendorId],
      );

      await this.audit.record(tx, req.staff!, {
        action: `vendor_review_${parsed.data.status}`,
        entityType: 'vendor_review',
        entityId: id,
        summary: `Moderated review -> ${parsed.data.status}: ${parsed.data.reason}`,
        ip: req.ip,
      });
      return { ok: true };
    });
  }

  @Get('vendors/ranking-config')
  async getRankingConfig(@Req() req: StaffRequest) {
    need(req.staff!, 'vendors:manage');
    return this.pdb.tx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT relevance_weight, rating_weight, response_weight, reliability_weight,
                tier_weight, erp_loyalty_discount_bps, grace_period_days, updated_at::text
           FROM vendor_ranking_config WHERE id = 1`,
      );
      return { config: rows[0] ?? null };
    });
  }

  @Patch('vendors/ranking-config')
  async updateRankingConfig(@Req() req: StaffRequest, @Body() body: unknown) {
    need(req.staff!, 'vendors:manage');
    const parsed = updateVendorRankingConfigSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid ranking configuration.',
      );
    }
    const c = parsed.data;
    return this.pdb.tx(async (tx) => {
      await tx.query(
        `UPDATE vendor_ranking_config
            SET relevance_weight = $1,
                rating_weight = $2,
                response_weight = $3,
                reliability_weight = $4,
                tier_weight = $5,
                erp_loyalty_discount_bps = COALESCE($6, erp_loyalty_discount_bps),
                grace_period_days = COALESCE($7, grace_period_days),
                updated_by = $8,
                updated_at = now()
          WHERE id = 1`,
        [
          c.relevanceWeight,
          c.ratingWeight,
          c.responseWeight,
          c.reliabilityWeight,
          c.tierWeight,
          c.erpLoyaltyDiscountBps ?? null,
          c.gracePeriodDays ?? null,
          req.staff!.id,
        ],
      );
      await this.audit.record(tx, req.staff!, {
        action: 'vendor_ranking_config_updated',
        entityType: 'vendor_ranking_config',
        summary: `Updated ranking weights (${c.relevanceWeight}/${c.ratingWeight}/${c.responseWeight}/${c.reliabilityWeight}/${c.tierWeight})`,
        ip: req.ip,
      });
      return { ok: true };
    });
  }

  @Get('vendors/analytics')
  async getVendorAnalytics(@Req() req: StaffRequest) {
    need(req.staff!, 'vendors:manage');
    return this.pdb.tx(async (tx) => {
      const statsQ = await tx.query<{
        total_vendors: number;
        approved_vendors: number;
        pending_vendors: number;
        suspended_vendors: number;
        featured_vendors: number;
        total_products: number;
        synced_products: number;
        open_complaints: number;
        published_reviews: number;
        total_enquiries: number;
      }>(
        `SELECT
           (SELECT COUNT(*)::int FROM vendor_profiles) AS total_vendors,
           (SELECT COUNT(*)::int FROM vendor_profiles WHERE verification_status = 'approved') AS approved_vendors,
           (SELECT COUNT(*)::int FROM vendor_profiles WHERE verification_status = 'pending') AS pending_vendors,
           (SELECT COUNT(*)::int FROM vendor_profiles WHERE compliance_restricted = true) AS suspended_vendors,
           (SELECT COUNT(*)::int FROM vendor_profiles WHERE featured = true) AS featured_vendors,
           (SELECT COUNT(*)::int FROM vendor_products WHERE status = 'published') AS total_products,
           (SELECT COUNT(*)::int FROM vendor_products WHERE sync_from_inventory = true) AS synced_products,
           (SELECT COUNT(*)::int FROM vendor_complaints WHERE status IN ('open', 'investigating')) AS open_complaints,
           (SELECT COUNT(*)::int FROM vendor_reviews WHERE status = 'published') AS published_reviews,
           (SELECT COUNT(*)::int FROM vendor_enquiries) AS total_enquiries`,
      );
      return { analytics: statsQ.rows[0] };
    });
  }

  /** One vendor for the review panel: profile, contact, policies, products, recent reviews and complaints. */
  @Get('vendors/:vendorId')
  async vendorDetail(@Req() req: StaffRequest, @Param('vendorId', uuid) vendorId: string) {
    need(req.staff!, 'vendors:manage');
    return this.pdb.tx(async (tx) => {
      const profile = (
        await tx.query(
          `SELECT vp.id, vp.tenant_id, t.name AS company_name, vp.vendor_code, vp.trading_name, vp.business_type,
                  vp.category, vp.description, vp.contact_phone, vp.whatsapp_phone, vp.contact_email, vp.website,
                  vp.state, vp.lga, vp.address, vp.delivery_policy, vp.return_policy, vp.tier, vp.subscription_status,
                  vp.subscription_ends_at::text, vp.verification_status, vp.compliance_restricted, vp.restriction_reason,
                  vp.published, vp.featured, vp.rating_avg::text, vp.review_count, vp.profile_views,
                  vp.created_at::text,
                  (SELECT COUNT(*)::int FROM vendor_enquiries e WHERE e.vendor_id = vp.id) AS enquiry_count
             FROM vendor_profiles vp JOIN tenants t ON t.id = vp.tenant_id
            WHERE vp.id = $1`,
          [vendorId],
        )
      ).rows[0];
      if (!profile) throw new DomainError('NOT_FOUND', 404, 'Vendor not found.');
      const [products, reviews, complaints] = await Promise.all([
        tx.query(
          `SELECT id, name, sku, category, unit_price::text, currency, available_qty::text, is_service, status
             FROM vendor_products WHERE vendor_id = $1 ORDER BY name LIMIT 25`,
          [vendorId],
        ),
        tx.query(
          `SELECT id, overall_rating::text, comment, status, created_at::text
             FROM vendor_reviews WHERE vendor_id = $1 ORDER BY created_at DESC LIMIT 5`,
          [vendorId],
        ),
        tx.query(
          `SELECT id, category, description, status, created_at::text
             FROM vendor_complaints WHERE vendor_id = $1 ORDER BY created_at DESC LIMIT 10`,
          [vendorId],
        ),
      ]);
      return {
        vendor: profile,
        products: products.rows,
        reviews: reviews.rows,
        complaints: complaints.rows,
      };
    });
  }
}
