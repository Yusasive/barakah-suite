import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { sha256Hex } from '../auth/crypto.js';
import { checkPasswordPolicy, DUMMY_HASH, hashPassword, verifyPassword } from '../auth/password.js';
import { DomainError } from '../common/domain-error.js';
import { PlatformDbService, type PTx } from '../platform/admin/platform-db.service.js';
import type { PartnerPrincipal } from './partner.guard.js';
import { PARTNER_REFRESH_TTL_SECONDS, PartnerTokenService } from './partner-token.service.js';

function slugCode(name: string): string {
  const base = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 6);
  const rand = randomBytes(2).toString('hex').toUpperCase();
  return `BRK-${base || 'PART'}-${rand}`;
}

@Injectable()
export class PartnerAuthService {
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PartnerTokenService) private readonly tokens: PartnerTokenService,
  ) {}

  private ensureDb() {
    if (!this.db.enabled) {
      throw new DomainError(
        'PARTNER_HUB_UNAVAILABLE',
        503,
        'Partner Hub is not enabled on this server.',
      );
    }
  }

  private async loadProfile(tx: PTx, partnerId: string): Promise<PartnerPrincipal> {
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
    if (!r) throw new DomainError('NOT_FOUND', 404, 'Partner account not found.');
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
    };
  }

  private async issueSession(
    tx: PTx,
    partnerId: string,
    meta: { ua?: string; ip?: string },
  ): Promise<{
    accessToken: string;
    expiresIn: number;
    refreshToken: string;
    partner: PartnerPrincipal;
  }> {
    const rawRefresh = randomBytes(32).toString('base64url');
    const refreshHash = sha256Hex(rawRefresh);
    const expiresAt = new Date(Date.now() + PARTNER_REFRESH_TTL_SECONDS * 1000).toISOString();
    await tx.query(
      `INSERT INTO partner_sessions (partner_id, refresh_hash, user_agent, ip, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [partnerId, refreshHash, meta.ua?.slice(0, 250) ?? null, meta.ip ?? null, expiresAt],
    );
    const { token, expiresIn } = await this.tokens.signAccess(partnerId);
    const partner = await this.loadProfile(tx, partnerId);
    return { accessToken: token, expiresIn, refreshToken: rawRefresh, partner };
  }

  async openCategories() {
    this.ensureDb();
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{ key: string; label: string; description: string | null }>(
        `SELECT key, label, description FROM partner_categories WHERE is_active ORDER BY created_at, label`,
      );
      return { categories: rows };
    });
  }

  async apply(
    input: {
      name: string;
      email: string;
      password: string;
      phone?: string;
      category: string;
      organizationName?: string;
      locationState?: string;
      locationCity?: string;
      recruitedByCode?: string;
    },
    meta: { ua?: string; ip?: string },
  ) {
    this.ensureDb();
    const email = input.email.trim().toLowerCase();
    const issues = checkPasswordPolicy(input.password, email);
    if (issues.length > 0) {
      throw new DomainError(
        'WEAK_PASSWORD',
        400,
        'Choose a stronger password (at least 10 characters with letters and numbers).',
      );
    }

    const passwordHash = await hashPassword(input.password);
    const customerCode = slugCode(input.organizationName || input.name);
    const partnerCode = `PRT-${customerCode}`;

    return this.db.tx(async (tx) => {
      const open = await tx.query(`SELECT 1 FROM partner_categories WHERE key = $1 AND is_active`, [
        input.category,
      ]);
      if (!open.rowCount) {
        throw new DomainError(
          'VALIDATION_ERROR',
          400,
          'Choose one of the partner categories listed.',
        );
      }
      let recruitedByPartnerId: string | null = null;
      if (input.recruitedByCode?.trim()) {
        const recCode = input.recruitedByCode.trim().toUpperCase();
        const recRes = await tx.query<{ id: string; status: string; onboarding_stage: string }>(
          `SELECT id, status, onboarding_stage
             FROM platform_agents
            WHERE UPPER(partner_referral_code) = $1 OR UPPER(referral_code) = $1
            LIMIT 1`,
          [recCode],
        );
        const rec = recRes.rows[0];
        if (!rec || rec.status !== 'active' || rec.onboarding_stage !== 'active') {
          throw new DomainError(
            'INVALID_REFERRAL_CODE',
            400,
            'That partner recruitment code is not active or could not be found.',
          );
        }
        recruitedByPartnerId = rec.id;
      }

      try {
        const ins = await tx.query<{ id: string }>(
          `INSERT INTO platform_agents (
             name, email, phone, password_hash, category, organization_name,
             location_state, location_city, referral_code, partner_referral_code,
             commission_bps, status, onboarding_stage, kyc_status, recruited_by_partner_id
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,1000,'active','applied','pending',$11)
           RETURNING id`,
          [
            input.name.trim(),
            email,
            input.phone?.trim() || null,
            passwordHash,
            input.category,
            input.organizationName?.trim() || null,
            input.locationState?.trim() || null,
            input.locationCity?.trim() || null,
            customerCode,
            partnerCode,
            recruitedByPartnerId,
          ],
        );
        const partnerId = ins.rows[0]!.id;

        await tx.query(
          `INSERT INTO partner_alerts (partner_id, kind, title, body)
           VALUES ($1, 'kyc', 'Welcome to Barakah Partner Hub', $2)`,
          [
            partnerId,
            'Complete your KYC details, sign the Partner Agreement, and finish onboarding training to activate your referral codes and links.',
          ],
        );

        return this.issueSession(tx, partnerId, meta);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw new DomainError(
            'CONFLICT',
            409,
            'A partner application with this email address already exists.',
          );
        }
        throw e;
      }
    });
  }

  async login(input: { email: string; password: string }, meta: { ua?: string; ip?: string }) {
    this.ensureDb();
    const email = input.email.trim().toLowerCase();
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        password_hash: string | null;
        status: string;
        lifecycle_status: string;
      }>(
        `SELECT id, password_hash, status, lifecycle_status
           FROM platform_agents
          WHERE LOWER(email) = $1`,
        [email],
      );
      const user = rows[0];
      const ok = await verifyPassword(user?.password_hash ?? DUMMY_HASH, input.password);
      if (!user || !user.password_hash || !ok) {
        throw new DomainError('INVALID_CREDENTIALS', 401, 'Invalid email or password.');
      }
      if (user.status === 'suspended' || user.lifecycle_status === 'terminated') {
        throw new DomainError(
          'PARTNER_SUSPENDED',
          403,
          'Your partner account is suspended. Please contact Partner Support.',
        );
      }
      return this.issueSession(tx, user.id, meta);
    });
  }

  async refresh(rawRefresh: string | undefined, meta: { ua?: string; ip?: string }) {
    this.ensureDb();
    if (!rawRefresh) throw new DomainError('UNAUTHENTICATED', 401, 'No active session.');
    const hash = sha256Hex(rawRefresh);
    return this.db.tx(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        partner_id: string;
        status: string;
        lifecycle_status: string;
      }>(
        `SELECT s.id, s.partner_id, a.status, a.lifecycle_status
           FROM partner_sessions s
           JOIN platform_agents a ON a.id = s.partner_id
          WHERE s.refresh_hash = $1
            AND s.revoked_at IS NULL
            AND s.expires_at > now()
          FOR UPDATE OF s`,
        [hash],
      );
      const sess = rows[0];
      if (!sess) throw new DomainError('UNAUTHENTICATED', 401, 'Session expired.');
      if (sess.status === 'suspended' || sess.lifecycle_status === 'terminated') {
        throw new DomainError('PARTNER_SUSPENDED', 403, 'Partner account suspended.');
      }
      await tx.query(`UPDATE partner_sessions SET revoked_at = now() WHERE id = $1`, [sess.id]);
      return this.issueSession(tx, sess.partner_id, meta);
    });
  }

  async logout(rawRefresh: string | undefined): Promise<void> {
    if (!this.db.enabled || !rawRefresh) return;
    const hash = sha256Hex(rawRefresh);
    await this.db.tx(async (tx) => {
      await tx.query(`UPDATE partner_sessions SET revoked_at = now() WHERE refresh_hash = $1`, [
        hash,
      ]);
    });
  }
}
