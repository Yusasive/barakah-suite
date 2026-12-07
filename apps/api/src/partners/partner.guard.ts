import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { DomainError } from '../common/domain-error.js';
import { PlatformDbService } from '../platform/admin/platform-db.service.js';
import { PartnerTokenService } from './partner-token.service.js';

export interface PartnerPrincipal {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  category: 'referral' | 'strategic' | 'channel';
  organizationName: string | null;
  locationState: string | null;
  locationCity: string | null;
  referralCode: string;
  partnerReferralCode: string | null;
  codeLocked: boolean;
  commissionBps: number;
  status: 'active' | 'suspended';
  onboardingStage:
    | 'applied'
    | 'kyc_review'
    | 'agreement_pending'
    | 'training_pending'
    | 'active'
    | 'rejected';
  lifecycleStatus:
    | 'active'
    | 'underperforming'
    | 'inactive_30d'
    | 'dormant_60d'
    | 'suspended'
    | 'terminated';
  tier: 'registered' | 'bronze' | 'silver' | 'gold' | 'platinum' | 'elite';
  isCertified: boolean;
  kycStatus: 'pending' | 'submitted' | 'approved' | 'correction_requested' | 'rejected';
  kycNotes: string | null;
  bankName: string | null;
  bankAccountNo: string | null;
  bankAccountName: string | null;
  bankVerified: boolean;
  agreementVersion: string | null;
  agreementSignedAt: string | null;
  trainingCompletedAt: string | null;
  activatedAt: string | null;
}

export type PartnerRequest = Request & { partner?: PartnerPrincipal };

@Injectable()
export class PartnerGuard implements CanActivate {
  constructor(
    @Inject(PartnerTokenService) private readonly tokens: PartnerTokenService,
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (!this.db.enabled) {
      throw new DomainError(
        'PARTNER_HUB_UNAVAILABLE',
        503,
        'Partner Hub is not enabled on this server.',
      );
    }
    const req = ctx.switchToHttp().getRequest<PartnerRequest>();
    const m = req.header('authorization')?.match(/^Bearer (\S+)$/i);
    if (!m) throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue.');

    const partnerId = await this.tokens.verifyAccess(m[1]!);
    const partner = await this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        name: string;
        email: string;
        phone: string | null;
        category: PartnerPrincipal['category'];
        organization_name: string | null;
        location_state: string | null;
        location_city: string | null;
        referral_code: string;
        partner_referral_code: string | null;
        code_locked: boolean;
        commission_bps: number;
        status: PartnerPrincipal['status'];
        onboarding_stage: PartnerPrincipal['onboardingStage'];
        lifecycle_status: PartnerPrincipal['lifecycleStatus'];
        tier: PartnerPrincipal['tier'];
        is_certified: boolean;
        kyc_status: PartnerPrincipal['kycStatus'];
        kyc_notes: string | null;
        bank_name: string | null;
        bank_account_no: string | null;
        bank_account_name: string | null;
        bank_verified: boolean;
        agreement_version: string | null;
        agreement_signed_at: string | null;
        training_completed_at: string | null;
        activated_at: string | null;
      }>(
        `SELECT id, name, email, phone, category, organization_name, location_state, location_city,
                referral_code, partner_referral_code, code_locked, commission_bps, status,
                onboarding_stage, lifecycle_status, tier, is_certified, kyc_status, kyc_notes,
                bank_name, bank_account_no, bank_account_name, bank_verified,
                agreement_version, agreement_signed_at::text, training_completed_at::text,
                activated_at::text
           FROM platform_agents
          WHERE id = $1`,
        [partnerId],
      );
      const r = rows[0];
      if (!r) return null;
      return {
        id: r.id,
        name: r.name,
        email: r.email,
        phone: r.phone,
        category: r.category,
        organizationName: r.organization_name,
        locationState: r.location_state,
        locationCity: r.location_city,
        referralCode: r.referral_code,
        partnerReferralCode: r.partner_referral_code,
        codeLocked: r.code_locked,
        commissionBps: r.commission_bps,
        status: r.status,
        onboardingStage: r.onboarding_stage,
        lifecycleStatus: r.lifecycle_status,
        tier: r.tier,
        isCertified: r.is_certified,
        kycStatus: r.kyc_status,
        kycNotes: r.kyc_notes,
        bankName: r.bank_name,
        bankAccountNo: r.bank_account_no,
        bankAccountName: r.bank_account_name,
        bankVerified: r.bank_verified,
        agreementVersion: r.agreement_version,
        agreementSignedAt: r.agreement_signed_at,
        trainingCompletedAt: r.training_completed_at,
        activatedAt: r.activated_at,
      } satisfies PartnerPrincipal;
    });

    if (!partner) {
      throw new DomainError('UNAUTHENTICATED', 401, 'Partner account not found.');
    }
    if (partner.status === 'suspended' || partner.lifecycleStatus === 'terminated') {
      throw new DomainError(
        'PARTNER_SUSPENDED',
        403,
        'Your partner account is currently suspended. Contact Partner Support for assistance.',
      );
    }

    req.partner = partner;
    return true;
  }
}
