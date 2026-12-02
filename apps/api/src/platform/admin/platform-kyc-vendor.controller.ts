import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { kycCriterionSchema, reviewKycSchema } from '@barakah/contracts';
import { z } from 'zod';
import { AmanahService } from '../../amanah/amanah.service.js';
import { DomainError } from '../../common/domain-error.js';
import { Public } from '../../common/public.decorator.js';
import { PlatformDbService } from './platform-db.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';

const uuid = new ParseUUIDPipe();
const vendorReviewSchema = z.object({
  action: z.enum(['approve', 'reject', 'suspend', 'reactivate']),
  reason: z.string().trim().max(500).optional(),
});

@Controller('admin')
@Public()
@UseGuards(PlatformGuard)
export class PlatformKycVendorController {
  constructor(
    @Inject(PlatformDbService) private readonly pdb: PlatformDbService,
    @Inject(AmanahService) private readonly amanah: AmanahService,
  ) {}

  @Get('kyc')
  async listKyc(@Query('status') status = 'pending') {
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
        submitted_at: string | null;
        reviewed_at: string | null;
        review_reason: string | null;
        expires_at: string | null;
      }>(
        `SELECT k.id, k.tenant_id, t.name AS company_name, k.criterion, k.status,
                k.reference_no, k.evidence_note, k.submitted_at::text,
                k.reviewed_at::text, k.review_reason, k.expires_at::text
           FROM kyc_verifications k
           JOIN tenants t ON t.id = k.tenant_id
          WHERE ($1::boolean = false OR k.status = 'pending')
          ORDER BY k.submitted_at ASC NULLS LAST
          LIMIT 200`,
        [filterPending],
      );
      return { items: rows };
    });
  }

  @Post('kyc/:tenantId/:criterion/review')
  @HttpCode(200)
  async reviewKyc(
    @Req() req: StaffRequest,
    @Param('tenantId', uuid) tenantId: string,
    @Param('criterion') rawCriterion: string,
    @Body() body: unknown,
  ) {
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
    return { ok: true };
  }

  @Get('vendors')
  async listVendors(@Query('status') status = 'all') {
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
        product_count: number;
        created_at: string;
      }>(
        `SELECT vp.id, vp.tenant_id, t.name AS company_name, vp.vendor_code, vp.trading_name,
                vp.business_type, vp.category, vp.state, vp.tier, vp.subscription_status,
                vp.verification_status, vp.compliance_restricted, vp.restriction_reason,
                vp.published, vp.created_at::text,
                (SELECT COUNT(*)::int FROM vendor_products p WHERE p.vendor_id = vp.id) AS product_count
           FROM vendor_profiles vp
           JOIN tenants t ON t.id = vp.tenant_id
          WHERE ($1 = 'all' OR vp.verification_status = $1 OR ($1 = 'restricted' AND vp.compliance_restricted = true))
          ORDER BY vp.created_at DESC
          LIMIT 200`,
        [status],
      );
      return { vendors: rows };
    });
  }

  @Post('vendors/:vendorId/review')
  @HttpCode(200)
  async reviewVendor(@Param('vendorId', uuid) vendorId: string, @Body() body: unknown) {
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
                      restriction_reason = NULL, updated_at = now()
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
      } else {
        sql = `UPDATE vendor_profiles
                  SET compliance_restricted = false, restriction_reason = NULL, updated_at = now()
                WHERE id = $1 RETURNING id`;
        params = [vendorId];
      }
      const res = await tx.query(sql, params);
      if (res.rowCount === 0) throw new DomainError('NOT_FOUND', 404, 'Vendor not found.');
      return { ok: true };
    });
  }
}
