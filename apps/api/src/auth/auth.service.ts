import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  isLocale,
  type GoogleCompleteInput,
  type Locale,
  type RegisterInput,
  type SessionTenant,
} from '@barakah/contracts';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';
import { DbService, type Tx } from '../db/db.service.js';
import { AuditService } from '../audit/audit.service.js';
import { Logger } from '../logger/logger.js';
import { ProvisioningService } from '../platform/provisioning/provisioning.service.js';
import type { GoogleProfile } from './google.service.js';
import { decrypt, encrypt, randomToken, sha256Hex } from './crypto.js';
import { MailService } from '../notifications/email.service.js';
import { checkPasswordPolicy, DUMMY_HASH, hashPassword, verifyPassword } from './password.js';
import { newTotpSecret, base32Decode, base32Encode, otpauthUrl, verifyTotp } from './totp.js';
import { type SignInMethod, TokenService } from './token.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const REFRESH_DAYS = 30;
// How long a just-rotated refresh token is still accepted, to cover a reload racing an in-flight renewal.
const REFRESH_RACE_SECONDS = 30;
/** How long a request to delete an account waits, so it can be cancelled (SEC-10). */
export const ACCOUNT_DELETION_DAYS = 14;
const VERIFY_HOURS = 24;
const RESET_MINUTES = 30;
const addMs = (d: Date, ms: number) => new Date(d.getTime() + ms);

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

export interface LoggedIn {
  mfaRequired: false;
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  tenant: SessionTenant | null;
  tenants: SessionTenant[];
}
export interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
}

export type GoogleOutcome =
  | { kind: 'session'; session: LoggedIn }
  | { kind: 'mfa'; mfaToken: string }
  | { kind: 'signup'; ticket: string };

interface UserRow {
  id: string;
  email: string;

  password_hash: string | null;
  name: string;
  status: string;
  email_verified_at: Date | null;
  failed_login_count: number;
  locked_until: Date | null;
  totp_secret_enc: string | null;
  totp_enabled_at: Date | null;
  totp_last_step: string | null;
  recovery_codes: string[];
}

@Injectable()
export class AuthService {
  private readonly totpKey: Buffer;

  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(ProvisioningService) private readonly provisioning: ProvisioningService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Logger) private readonly log: Logger,
    @Inject(ENV) private readonly env: Env,
    @Inject(AuditService) private readonly audits: AuditService,
  ) {
    this.totpKey = Buffer.from(env.TOTP_ENC_KEY, 'base64');
  }

  // ---------------------------------------------------------------- sign up

  async register(
    input: RegisterInput,
    requestId: string,
  ): Promise<{ userId: string; tenantId: string; replayed: boolean }> {
    const issues = checkPasswordPolicy(input.password, input.email);
    if (issues.length) {
      throw new DomainError(
        'WEAK_PASSWORD',
        422,
        'Choose a stronger password',
        issues.map((i) => ({ path: 'password', message: i, code: i })),
      );
    }
    const replay = await this.findSignup(requestId);
    if (replay) return { ...replay, replayed: true };

    const taken = await this.db.forSignIn(input.email, (tx) =>
      tx.query('SELECT 1 FROM users WHERE lower(email)=lower($1)', [input.email]),
    );
    if (taken.rowCount)
      throw fail(
        'EMAIL_ALREADY_REGISTERED',
        409,
        'An account with this e-mail already exists. Try logging in',
      );

    const userId = randomUUID();
    const tenantId = randomUUID();
    const passwordHash = await hashPassword(input.password); // slow by design, so done outside the transaction
    const now = this.clock.now();
    const verifyToken = randomToken();

    try {
      await this.db.run({ tenantId, userId }, async (tx) => {
        await tx.query(
          `INSERT INTO users (id, email, password_hash, name, phone) VALUES ($1,$2,$3,$4,$5)`,
          [userId, input.email, passwordHash, input.ownerName, input.phone],
        );
        await this.provisioning.provision(tx, {
          tenantId,
          ownerUserId: userId,
          businessName: input.businessName,
          email: input.email,
          phone: input.phone,
          planKey: input.planKey ?? this.env.DEFAULT_TRIAL_PLAN,
          trialDays: this.env.TRIAL_DAYS,
          graceDays: this.env.DEFAULT_GRACE_DAYS,
          referralCode: input.referralCode,
          fiscalYearStartMonth: input.fiscalYearStartMonth,
          today: now,
        });
        await tx.query(`INSERT INTO signup_requests (request_id, user_id) VALUES ($1,$2)`, [
          requestId,
          userId,
        ]);
        await this.storeEmailToken(
          tx,
          userId,
          'verify_email',
          verifyToken,
          addMs(now, VERIFY_HOURS * 3_600_000),
        );
        await this.audits.record(tx, {
          tenantId,
          actorType: 'tenant_user',
          actorId: userId,
          actorRole: 'owner',
          module: 'org',
          action: 'create',
          category: 'security',
          entityType: 'tenant',
          entityId: tenantId,
          summary: `Company "${input.businessName}" created`,
        });
      });
    } catch (e) {
      const c = (e as { constraint?: string }).constraint;
      if (c === 'users_email_lower_uq')
        throw fail(
          'EMAIL_ALREADY_REGISTERED',
          409,
          'An account with this e-mail already exists. Try logging in',
        );
      if (c === 'signup_requests_pkey') {
        const again = await this.findSignup(requestId);
        if (again) return { ...again, replayed: true };
      }
      throw e;
    }
    await this.sendVerification(input.email, input.ownerName, verifyToken);
    return { userId, tenantId, replayed: false };
  }

  private async findSignup(
    requestId: string,
  ): Promise<{ userId: string; tenantId: string } | undefined> {
    const r = await this.db.withoutTenant((tx) =>
      tx.query('SELECT user_id FROM signup_requests WHERE request_id=$1', [requestId]),
    );
    const userId: string | undefined = r.rows[0]?.user_id;
    if (!userId) return undefined;
    const m = await this.db.forUser(userId, (tx) =>
      tx.query('SELECT tenant_id FROM tenant_users ORDER BY created_at LIMIT 1'),
    );
    return m.rows[0] ? { userId, tenantId: m.rows[0].tenant_id } : undefined;
  }

  // ----------------------------------------------------------- e-mail tokens

  private async storeEmailToken(
    tx: Tx,
    userId: string,
    purpose: 'verify_email' | 'reset_password',
    token: string,
    expires: Date,
  ) {
    await tx.query(
      `INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at) VALUES ($1,$2,$3,$4,$5)`,
      [randomUUID(), userId, purpose, sha256Hex(token), expires.toISOString()],
    );
  }

  private async sendVerification(email: string, name: string, token: string) {
    try {
      await this.mail.send({
        to: email,
        kind: 'verify_email',
        token,
        subject: 'Confirm your e-mail for Barakah Suite',
        text: `Hello ${name},\n\nConfirm your e-mail to start your free trial:\n${this.env.APP_BASE_URL}/verify-email?token=${token}\n\nThe link works once and expires in ${VERIFY_HOURS} hours.`,
      });
    } catch (e) {
      this.log.error({ err: e }, 'could not send verification e-mail'); // the person can ask for another
    }
  }

  async verifyEmail(token: string): Promise<void> {
    const found = await this.db.withoutTenant((tx) =>
      tx.query(
        `SELECT id, user_id FROM email_tokens WHERE token_hash=$1 AND purpose='verify_email'`,
        [sha256Hex(token)],
      ),
    );
    const row = found.rows[0];
    if (!row) throw fail('TOKEN_INVALID', 400, 'This link is not valid. Request a new one');
    const now = this.clock.now().toISOString();
    await this.db.forUser(row.user_id, async (tx) => {
      const used = await tx.query(
        `UPDATE email_tokens SET used_at=$2 WHERE id=$1 AND used_at IS NULL AND expires_at > $2 RETURNING id`,
        [row.id, now],
      );
      if (!used.rowCount)
        throw fail(
          'TOKEN_INVALID',
          400,
          'This link has expired or was already used. Request a new one',
        );
      await tx.query(
        `UPDATE users SET email_verified_at = COALESCE(email_verified_at, $2) WHERE id=$1`,
        [row.user_id, now],
      );
      await this.audits.record(tx, {
        tenantId: null,
        actorType: 'tenant_user',
        actorId: row.user_id,
        module: 'auth',
        action: 'email_verified',
        category: 'security',
        summary: 'E-mail address confirmed',
      });
    });
  }

  async resendVerification(email: string): Promise<void> {
    const u = await this.findUser(email);
    if (!u || u.email_verified_at) return;
    const token = randomToken();
    await this.db.forUser(u.id, (tx) =>
      this.storeEmailToken(
        tx,
        u.id,
        'verify_email',
        token,
        addMs(this.clock.now(), VERIFY_HOURS * 3_600_000),
      ),
    );
    await this.sendVerification(u.email, u.name, token);
  }

  // -------------------------------------------------------------------- login

  private findUser(email: string): Promise<UserRow | undefined> {
    return this.db.forSignIn(
      email,
      async (tx) =>
        (await tx.query<UserRow>('SELECT * FROM users WHERE lower(email)=lower($1)', [email]))
          .rows[0],
    );
  }

  async login(
    email: string,
    password: string,
    meta: RequestMeta,
  ): Promise<LoggedIn | MfaChallenge> {
    const u = await this.findUser(email);
    if (!u) {
      await verifyPassword(DUMMY_HASH, password); // same work as a real check, so timing does not reveal the account
      await this.audits.recordStandalone({
        tenantId: null,
        actorType: 'anonymous',
        actorId: null,
        module: 'auth',
        action: 'login_failed',
        category: 'security',
        summary: 'Sign-in attempt with an unknown e-mail',
        changes: { email },
      });
      throw fail('INVALID_CREDENTIALS', 401, 'E-mail or password is not correct');
    }
    this.assertNotLocked(u);
    if (!(await verifyPassword(u.password_hash, password))) {
      await this.recordFailure(u.id);
      throw fail('INVALID_CREDENTIALS', 401, 'E-mail or password is not correct');
    }
    if (u.status !== 'active')
      throw fail('ACCOUNT_DISABLED', 403, 'This account is disabled. Contact support');
    if (!u.email_verified_at)
      throw fail(
        'EMAIL_NOT_VERIFIED',
        403,
        'Confirm your e-mail first. We can send the link again',
      );
    if (u.failed_login_count > 0)
      await this.db.forUser(u.id, (tx) =>
        tx.query('UPDATE users SET failed_login_count=0, locked_until=NULL WHERE id=$1', [u.id]),
      );
    if (u.totp_enabled_at) return { mfaRequired: true, mfaToken: await this.tokens.signMfa(u.id) };
    const session = await this.startSession(u.id, meta, 'password');
    await this.auditSignIn(u.id, session, 'password');
    return session;
  }

  private auditSignIn(
    userId: string,
    s: LoggedIn,
    method: 'password' | 'two-factor' | 'recovery-code' | 'google',
  ) {
    return this.audits.recordStandalone({
      tenantId: s.tenant?.id ?? null,
      actorType: 'tenant_user',
      actorId: userId,
      actorRole: s.tenant?.role ?? null,
      module: 'auth',
      action: 'login',
      category: 'security',
      summary: 'Signed in',
      changes: { method },
    });
  }

  private assertNotLocked(u: UserRow) {
    if (u.locked_until && u.locked_until > this.clock.now()) {
      const minutes = Math.ceil((u.locked_until.getTime() - this.clock.now().getTime()) / 60_000);
      throw fail(
        'ACCOUNT_LOCKED',
        429,
        `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or reset your password`,
      );
    }
  }

  private async recordFailure(userId: string, via: 'password' | 'two-factor' = 'password') {
    const lockUntil = addMs(this.clock.now(), LOCK_MINUTES * 60_000).toISOString();
    await this.db.forUser(userId, async (tx) => {
      const r = await tx.query(
        `UPDATE users SET failed_login_count = CASE WHEN failed_login_count + 1 >= $2 THEN 0 ELSE failed_login_count + 1 END,
                          locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN $3::timestamptz ELSE locked_until END
          WHERE id=$1 RETURNING locked_until`,
        [userId, MAX_FAILED, lockUntil],
      );
      const locked = r.rows[0]?.locked_until && r.rows[0].locked_until >= new Date(lockUntil);
      const base = {
        tenantId: null,
        actorType: 'tenant_user' as const,
        actorId: userId,
        module: 'auth',
        category: 'security' as const,
      };
      await this.audits.record(tx, {
        ...base,
        action: 'login_failed',
        summary: via === 'password' ? 'Wrong password' : 'Wrong two-factor code',
        changes: { via },
      });
      if (locked)
        await this.audits.record(tx, {
          ...base,
          action: 'account_locked',
          summary: `Locked for ${LOCK_MINUTES} minutes after ${MAX_FAILED} failed attempts`,
        });
    });
  }

  // ------------------------------------------------------------ two-factor

  async completeMfa(
    mfaToken: string,
    input: { code?: string; recoveryCode?: string },
    meta: RequestMeta,
  ): Promise<LoggedIn> {
    const { userId, signInMethod } = await this.tokens.verifyMfaMethod(mfaToken);
    const u = await this.db.forUser(
      userId,
      async (tx) => (await tx.query<UserRow>('SELECT * FROM users WHERE id=$1', [userId])).rows[0],
    );
    if (!u?.totp_enabled_at || !u.totp_secret_enc)
      throw fail('UNAUTHENTICATED', 401, 'Your session is not valid. Please sign in again');
    this.assertNotLocked(u);
    const ok = input.recoveryCode
      ? await this.useRecoveryCode(u, input.recoveryCode)
      : await this.checkTotp(u, input.code!);
    if (!ok) {
      await this.recordFailure(u.id, 'two-factor');
      throw fail('INVALID_MFA_CODE', 401, 'That code is not correct or was already used');
    }
    const session = await this.startSession(u.id, meta, signInMethod);
    await this.auditSignIn(u.id, session, input.recoveryCode ? 'recovery-code' : 'two-factor');
    return session;
  }

  private async checkTotp(u: UserRow, code: string): Promise<boolean> {
    const secret = base32Decode(decrypt(u.totp_secret_enc!, this.totpKey));
    const last = u.totp_last_step === null ? null : Number(u.totp_last_step);
    const step = verifyTotp(secret, code, this.clock.now().getTime() / 1000, last);
    if (step === null) return false;
    const won = await this.db.forUser(u.id, (tx) =>
      tx.query(
        `UPDATE users SET totp_last_step=$2 WHERE id=$1 AND (totp_last_step IS NULL OR totp_last_step < $2) RETURNING id`,
        [u.id, step],
      ),
    );
    return won.rowCount === 1; // a concurrent use of the same code loses
  }

  private async useRecoveryCode(u: UserRow, code: string): Promise<boolean> {
    const hash = sha256Hex(code.toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (!u.recovery_codes.includes(hash)) return false;
    const r = await this.db.forUser(u.id, (tx) =>
      tx.query(
        `UPDATE users SET recovery_codes = array_remove(recovery_codes, $2) WHERE id=$1 AND $2 = ANY(recovery_codes) RETURNING id`,
        [u.id, hash],
      ),
    );
    return r.rowCount === 1; // each recovery code works once, even under concurrent use
  }

  async beginTotpSetup(userId: string): Promise<{ secret: string; otpauthUrl: string }> {
    const secret = newTotpSecret();
    const u = await this.db.forUser(userId, async (tx) => {
      const row = (await tx.query<UserRow>('SELECT * FROM users WHERE id=$1', [userId])).rows[0];
      if (row?.totp_enabled_at) throw fail('MFA_ALREADY_ENABLED', 409, 'Two-factor is already on');
      await tx.query('UPDATE users SET totp_secret_enc=$2 WHERE id=$1', [
        userId,
        encrypt(base32Encode(secret), this.totpKey),
      ]);
      return row;
    });
    return { secret: base32Encode(secret), otpauthUrl: otpauthUrl(secret, u!.email) };
  }

  async confirmTotp(userId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    const u = await this.db.forUser(
      userId,
      async (tx) => (await tx.query<UserRow>('SELECT * FROM users WHERE id=$1', [userId])).rows[0],
    );
    if (!u?.totp_secret_enc) throw fail('MFA_NOT_STARTED', 409, 'Start two-factor setup first');
    if (u.totp_enabled_at) throw fail('MFA_ALREADY_ENABLED', 409, 'Two-factor is already on');
    if (!(await this.checkTotp(u, code)))
      throw fail(
        'INVALID_MFA_CODE',
        401,
        'That code is not correct. Check the time on your phone and try again',
      );
    const plain = Array.from({ length: 10 }, () =>
      randomToken(6)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, 'x')
        .slice(0, 8),
    );
    await this.db.forUser(userId, (tx) =>
      tx.query(`UPDATE users SET totp_enabled_at=$2, recovery_codes=$3 WHERE id=$1`, [
        userId,
        this.clock.now().toISOString(),
        plain.map((c) => sha256Hex(c)),
      ]),
    );
    await this.audits.recordStandalone({
      actorId: userId,
      module: 'auth',
      action: 'two_factor_enabled',
      category: 'security',
      entityType: 'user',
      entityId: userId,
      summary: 'Two-factor authentication turned on',
    });
    return { recoveryCodes: plain.map((c) => `${c.slice(0, 4)}-${c.slice(4)}`) };
  }

  async disableTotp(userId: string, password: string, code: string): Promise<void> {
    const u = await this.db.forUser(
      userId,
      async (tx) => (await tx.query<UserRow>('SELECT * FROM users WHERE id=$1', [userId])).rows[0],
    );
    if (!u?.totp_enabled_at) throw fail('MFA_NOT_ENABLED', 409, 'Two-factor is not on');
    // A person who signs in with Google has no password to give, so their authenticator code alone turns it off.
    const passwordOk =
      u.password_hash === null || (await verifyPassword(u.password_hash, password));
    if (!passwordOk || !(await this.checkTotp(u, code))) {
      await this.recordFailure(userId);
      throw fail('INVALID_CREDENTIALS', 401, 'Password or code is not correct');
    }
    await this.db.forUser(userId, (tx) =>
      tx.query(
        `UPDATE users SET totp_secret_enc=NULL, totp_enabled_at=NULL, totp_last_step=NULL, recovery_codes='{}' WHERE id=$1`,
        [userId],
      ),
    );
    await this.audits.recordStandalone({
      actorId: userId,
      module: 'auth',
      action: 'two_factor_disabled',
      category: 'security',
      entityType: 'user',
      entityId: userId,
      summary: 'Two-factor authentication turned off',
    });
  }

  // ------------------------------------------------------------ Account deletion (SEC-10)

  /**
   * Asks for the account to be deleted in 14 days. The person proves it is them (password, plus their code when
   * two-step check is on), must not own a business (it would be left with no one in charge), and is signed out
   * everywhere. Signing in again and cancelling keeps the account.
   */
  async requestAccountDeletion(
    userId: string,
    input: { password?: string; code?: string; confirm: string },
  ): Promise<{ deletionDueAt: string }> {
    if (input.confirm.trim().toUpperCase() !== 'DELETE')
      throw fail('CONFIRMATION_REQUIRED', 422, 'Type DELETE to confirm');
    const u = await this.db.forUser(
      userId,
      async (tx) => (await tx.query<UserRow>('SELECT * FROM users WHERE id=$1', [userId])).rows[0],
    );
    if (!u) throw fail('UNAUTHENTICATED', 401, 'Sign in to continue');
    const passwordOk =
      u.password_hash === null || (await verifyPassword(u.password_hash, input.password ?? ''));
    const codeOk = !u.totp_enabled_at || (await this.checkTotp(u, input.code ?? ''));
    if (!passwordOk || !codeOk) {
      await this.recordFailure(userId);
      throw fail('INVALID_CREDENTIALS', 401, 'Password or code is not correct');
    }
    const owned = (await this.memberships(userId)).filter((m) => m.role === 'owner');
    if (owned.length)
      throw fail(
        'OWNS_A_BUSINESS',
        409,
        `You own ${owned.map((m) => m.name).join(', ')}. Hand ownership to someone else or close the business first`,
      );
    const due = new Date(this.clock.now().getTime() + ACCOUNT_DELETION_DAYS * 86_400_000);
    await this.db.forUser(userId, async (tx) => {
      await tx.query(`UPDATE users SET deletion_requested_at=$2, deletion_due_at=$3 WHERE id=$1`, [
        userId,
        this.clock.now().toISOString(),
        due.toISOString(),
      ]);
      await tx.query(
        `UPDATE refresh_tokens SET revoked_at=$2 WHERE user_id=$1 AND revoked_at IS NULL`,
        [userId, this.clock.now().toISOString()],
      );
    });
    await this.audits.recordStandalone({
      tenantId: null,
      actorId: userId,
      module: 'auth',
      action: 'account_deletion_requested',
      category: 'security',
      entityType: 'user',
      entityId: userId,
      summary: `Asked for the account to be deleted on ${due.toISOString().slice(0, 10)}; signed out everywhere`,
    });
    return { deletionDueAt: due.toISOString() };
  }

  async cancelAccountDeletion(userId: string): Promise<void> {
    const r = await this.db.forUser(userId, (tx) =>
      tx.query(
        `UPDATE users SET deletion_requested_at=NULL, deletion_due_at=NULL
          WHERE id=$1 AND deletion_due_at IS NOT NULL AND deleted_at IS NULL RETURNING id`,
        [userId],
      ),
    );
    if (!r.rowCount) throw fail('INVALID_STATE', 409, 'This account is not waiting to be deleted');
    await this.audits.recordStandalone({
      tenantId: null,
      actorId: userId,
      module: 'auth',
      action: 'account_deletion_cancelled',
      category: 'security',
      entityType: 'user',
      entityId: userId,
      summary: 'Cancelled the request to delete the account',
    });
  }

  // ----------------------------------------------------------------- Google

  async googleSignIn(profile: GoogleProfile, meta: RequestMeta): Promise<GoogleOutcome> {
    const u = await this.findUser(profile.email);
    if (!u) return { kind: 'signup', ticket: await this.tokens.signGoogleSignup(profile) };
    if (u.status !== 'active')
      throw fail('ACCOUNT_DISABLED', 403, 'This account is disabled. Contact support');
    await this.linkGoogle(u, profile);
    if (u.totp_enabled_at)
      return { kind: 'mfa', mfaToken: await this.tokens.signMfa(u.id, 'google') };
    const session = await this.startSession(u.id, meta, 'google');
    await this.auditSignIn(u.id, session, 'google');
    return { kind: 'session', session };
  }

  private async linkGoogle(u: UserRow, p: GoogleProfile): Promise<void> {
    const now = this.clock.now().toISOString();
    await this.db.forUser(u.id, async (tx) => {
      const linked = (
        await tx.query(
          `SELECT subject FROM user_identities WHERE user_id=$1 AND provider='google'`,
          [u.id],
        )
      ).rows[0];
      if (linked) {
        if (linked.subject !== p.sub)
          throw fail(
            'GOOGLE_MISMATCH',
            403,
            'A different Google account is already linked to this e-mail address',
          );
        return;
      }
      try {
        await tx.query(
          `INSERT INTO user_identities (id, user_id, provider, subject, email) VALUES ($1,$2,'google',$3,$4)`,
          [randomUUID(), u.id, p.sub, p.email],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23505')
          throw fail(
            'GOOGLE_IN_USE',
            409,
            'This Google account is already linked to another person',
          );
        throw e;
      }
      const unconfirmed = !u.email_verified_at;
      await tx.query(
        `UPDATE users SET email_verified_at = COALESCE(email_verified_at, $2),
                          password_hash = CASE WHEN email_verified_at IS NULL THEN NULL ELSE password_hash END
          WHERE id=$1`,
        [u.id, now],
      );
      await this.audits.record(tx, {
        tenantId: null,
        actorType: 'tenant_user',
        actorId: u.id,
        module: 'auth',
        action: 'google_linked',
        category: 'security',
        entityType: 'user',
        entityId: u.id,
        summary: unconfirmed
          ? 'Google account linked; the unconfirmed password was removed'
          : 'Google account linked',
      });
    });
  }

  async completeGoogleSignup(
    input: GoogleCompleteInput,
    meta: RequestMeta,
  ): Promise<GoogleOutcome> {
    const p = await this.tokens.verifyGoogleSignup(input.ticket);
    const profile: GoogleProfile = { sub: p.sub, email: p.email, name: p.name };
    // Already made (a double tap, or an account created since): just sign them in.
    if (await this.findUser(p.email)) return this.googleSignIn(profile, meta);

    const userId = randomUUID();
    const tenantId = randomUUID();
    const now = this.clock.now();
    try {
      await this.db.run({ tenantId, userId }, async (tx) => {
        await tx.query(
          `INSERT INTO users (id, email, password_hash, name, phone, email_verified_at) VALUES ($1,$2,NULL,$3,$4,$5)`,
          [userId, p.email, input.ownerName, input.phone, now.toISOString()],
        );
        await tx.query(
          `INSERT INTO user_identities (id, user_id, provider, subject, email) VALUES ($1,$2,'google',$3,$4)`,
          [randomUUID(), userId, p.sub, p.email],
        );
        await this.provisioning.provision(tx, {
          tenantId,
          ownerUserId: userId,
          businessName: input.businessName,
          email: p.email,
          phone: input.phone,
          planKey: input.planKey ?? this.env.DEFAULT_TRIAL_PLAN,
          trialDays: this.env.TRIAL_DAYS,
          graceDays: this.env.DEFAULT_GRACE_DAYS,
          referralCode: input.referralCode,
          fiscalYearStartMonth: input.fiscalYearStartMonth,
          today: now,
        });
        await tx.query(`INSERT INTO signup_requests (request_id, user_id) VALUES ($1,$2)`, [
          randomUUID(),
          userId,
        ]);
        await this.audits.record(tx, {
          tenantId,
          actorType: 'tenant_user',
          actorId: userId,
          actorRole: 'owner',
          module: 'org',
          action: 'create',
          category: 'security',
          entityType: 'tenant',
          entityId: tenantId,
          summary: `Company "${input.businessName}" created with Google sign-in`,
        });
      });
    } catch (e) {
      const c = (e as { constraint?: string }).constraint;
      if (c === 'users_email_lower_uq') return this.googleSignIn(profile, meta); // a concurrent tap won
      throw e;
    }
    const session = await this.startSession(userId, meta, 'google');
    await this.auditSignIn(userId, session, 'google');
    return { kind: 'session', session };
  }

  // ---------------------------------------------------------------- sessions

  async memberships(userId: string): Promise<Array<SessionTenant & { lastUsedAt: Date | null }>> {
    const r = await this.db.forUser(userId, (tx) =>
      tx.query(
        `SELECT t.id, t.name, r.key AS role, tu.last_used_at FROM tenant_users tu
           JOIN tenants t ON t.id = tu.tenant_id AND t.status = 'active'
           JOIN roles r ON r.tenant_id = tu.tenant_id AND r.id = tu.role_id
          WHERE tu.status = 'active' ORDER BY tu.last_used_at DESC NULLS LAST, tu.created_at`,
      ),
    );
    return r.rows.map((x) => ({
      id: x.id,
      name: x.name,
      role: x.role,
      lastUsedAt: x.last_used_at,
    }));
  }

  private async startSession(
    userId: string,
    meta: RequestMeta,
    signInMethod: SignInMethod,
  ): Promise<LoggedIn> {
    const tenants = await this.memberships(userId);
    const active = tenants[0] ?? null;
    const familyId = randomUUID();
    const refreshToken = await this.issueRefresh(
      userId,
      familyId,
      active?.id ?? null,
      meta,
      signInMethod,
    );
    const access = await this.tokens.signAccess({
      userId,
      tenantId: active?.id,
      sessionId: familyId,
      signInMethod,
    });
    return {
      mfaRequired: false,
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refreshToken,
      tenant: active && { id: active.id, name: active.name, role: active.role },
      tenants: tenants.map(({ id, name, role }) => ({ id, name, role })),
    };
  }

  private async issueRefresh(
    userId: string,
    familyId: string,
    tenantId: string | null,
    meta: RequestMeta,
    signInMethod: SignInMethod | null,
  ): Promise<string> {
    const token = randomToken();
    const now = this.clock.now();
    await this.db.forUser(userId, (tx) =>
      tx.query(
        `INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, active_tenant_id, created_at, expires_at, user_agent, ip, sign_in_method) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          randomUUID(),
          userId,
          familyId,
          sha256Hex(token),
          tenantId,
          now.toISOString(),
          addMs(now, REFRESH_DAYS * 86_400_000).toISOString(),
          meta.userAgent?.slice(0, 300) ?? null,
          meta.ip ?? null,
          signInMethod,
        ],
      ),
    );
    // every sign-in and every renewal (at most each access-token lifetime) counts as activity in that company
    if (tenantId) await this.touchMembership(userId, tenantId);
    return token;
  }

  /** Records that the user was active in the company now: the admin console's "Last active" and inactivity signal. */
  private async touchMembership(userId: string, tenantId: string): Promise<void> {
    await this.db.forTenant(
      tenantId,
      (tx) =>
        tx.query(`UPDATE tenant_users SET last_used_at=$3 WHERE tenant_id=$1 AND user_id=$2`, [
          tenantId,
          userId,
          this.clock.now().toISOString(),
        ]),
      { userId },
    );
  }

  async refresh(
    token: string,
    meta: RequestMeta,
  ): Promise<{
    accessToken: string;
    expiresIn: number;
    refreshToken: string;
    userId: string;
    tenantId?: string;
    signInMethod: SignInMethod | null;
  }> {
    const found = await this.db.withoutTenant((tx) =>
      tx.query(`SELECT * FROM refresh_tokens WHERE token_hash=$1`, [sha256Hex(token)]),
    );
    const row = found.rows[0];
    const now = this.clock.now();
    if (!row || row.revoked_at || row.expires_at <= now)
      throw fail('UNAUTHENTICATED', 401, 'Your session has ended. Please sign in again');

    // A token presented again moments after it was rotated is a browser that lost the answer (the page reloaded
    // while the renewal was in flight, or two tabs renewed at once), not theft: renew the same session again.
    const justRotated =
      row.rotated_at && now.getTime() - row.rotated_at.getTime() <= REFRESH_RACE_SECONDS * 1000;
    if (row.rotated_at && !justRotated) {
      await this.revokeFamily(row.user_id, row.family_id);
      this.log.warn({ userId: row.user_id }, 'refresh token reuse detected, session revoked');
      await this.audits.recordStandalone({
        tenantId: row.active_tenant_id ?? null,
        actorType: 'tenant_user',
        actorId: row.user_id,
        module: 'auth',
        action: 'session_revoked',
        category: 'security',
        summary: 'A used refresh token was presented again, so the whole session was ended',
      });
      throw fail('TOKEN_REUSED', 401, 'Your session has ended. Please sign in again');
    }
    if (!justRotated) {
      const won = await this.db.forUser(row.user_id, (tx) =>
        tx.query(
          `UPDATE refresh_tokens SET rotated_at=$2 WHERE id=$1 AND rotated_at IS NULL AND revoked_at IS NULL RETURNING id`,
          [row.id, now.toISOString()],
        ),
      );
      // lost a race with a renewal of the same token a moment ago: that is the same benign case
      if (!won.rowCount && !(await this.stillLive(row.id)))
        throw fail('UNAUTHENTICATED', 401, 'Your session has ended. Please sign in again');
    }

    const user = await this.db.forUser(
      row.user_id,
      async (tx) => (await tx.query('SELECT status FROM users WHERE id=$1', [row.user_id])).rows[0],
    );
    if (user?.status !== 'active') {
      await this.revokeFamily(row.user_id, row.family_id);
      throw fail('UNAUTHENTICATED', 401, 'Your session has ended. Please sign in again');
    }
    // a business can cap how long a sign-in lasts, active or not (FEAT-08)
    if (row.active_tenant_id) {
      const capHours = await this.sessionCapHours(row.active_tenant_id as string);
      if (capHours) {
        const began = (
          await this.db.forUser(row.user_id, (tx) =>
            tx.query<{ began: Date }>(
              `SELECT min(created_at) AS began FROM refresh_tokens WHERE user_id=$1 AND family_id=$2`,
              [row.user_id, row.family_id],
            ),
          )
        ).rows[0]?.began;
        if (began && now.getTime() - new Date(began).getTime() > capHours * 3_600_000) {
          await this.revokeFamily(row.user_id, row.family_id);
          throw fail(
            'SESSION_EXPIRED',
            401,
            `Your company signs everyone out after ${capHours} hour${capHours === 1 ? '' : 's'}. Please sign in again`,
          );
        }
      }
    }
    const signInMethod = (row.sign_in_method as SignInMethod | null) ?? null;
    const next = await this.issueRefresh(
      row.user_id,
      row.family_id,
      row.active_tenant_id,
      meta,
      signInMethod,
    );
    const access = await this.tokens.signAccess({
      userId: row.user_id,
      tenantId: row.active_tenant_id ?? undefined,
      sessionId: row.family_id,
      signInMethod: signInMethod ?? undefined,
    });
    return {
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refreshToken: next,
      userId: row.user_id as string,
      tenantId: (row.active_tenant_id as string | null) ?? undefined,
      signInMethod,
    };
  }

  /** The business's maximum sign-in age in hours, or null when it has none (FEAT-08). */
  private async sessionCapHours(tenantId: string): Promise<number | null> {
    const r = await this.db.forTenant(
      tenantId,
      (tx) =>
        tx.query<{ h: number | null }>(
          `SELECT session_max_hours AS h FROM tenant_settings LIMIT 1`,
        ),
      { job: true },
    );
    return r.rows[0]?.h ?? null;
  }

  private async stillLive(tokenId: string): Promise<boolean> {
    const r = await this.db.withoutTenant((tx) =>
      tx.query(`SELECT 1 FROM refresh_tokens WHERE id=$1 AND revoked_at IS NULL`, [tokenId]),
    );
    return r.rowCount === 1;
  }

  private revokeFamily(userId: string, familyId: string) {
    return this.db.forUser(userId, (tx) =>
      tx.query(
        `UPDATE refresh_tokens SET revoked_at=$3 WHERE user_id=$1 AND family_id=$2 AND revoked_at IS NULL`,
        [userId, familyId, this.clock.now().toISOString()],
      ),
    );
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    const found = await this.db.withoutTenant((tx) =>
      tx.query(
        `SELECT user_id, family_id, active_tenant_id FROM refresh_tokens WHERE token_hash=$1`,
        [sha256Hex(token)],
      ),
    );
    const row = found.rows[0];
    if (!row) return;
    await this.revokeFamily(row.user_id, row.family_id);
    await this.audits.recordStandalone({
      tenantId: row.active_tenant_id ?? null,
      actorType: 'tenant_user',
      actorId: row.user_id,
      module: 'auth',
      action: 'logout',
      category: 'security',
      summary: 'Signed out',
    });
  }

  async listSessions(userId: string, currentSessionId: string) {
    const r = await this.db.forUser(userId, (tx) =>
      tx.query(
        `SELECT family_id, min(created_at) AS started_at, max(created_at) AS last_active_at, max(user_agent) AS user_agent, max(ip) AS ip
           FROM refresh_tokens WHERE user_id=$1 AND revoked_at IS NULL AND expires_at > $2 GROUP BY family_id ORDER BY max(created_at) DESC`,
        [userId, this.clock.now().toISOString()],
      ),
    );
    return r.rows.map((x) => ({
      id: x.family_id,
      startedAt: x.started_at,
      lastActiveAt: x.last_active_at,
      userAgent: x.user_agent,
      ip: x.ip,
      current: x.family_id === currentSessionId,
    }));
  }

  async endSession(userId: string, familyId: string): Promise<void> {
    await this.revokeFamily(userId, familyId);
    await this.audits.recordStandalone({
      actorId: userId,
      module: 'auth',
      action: 'session_ended',
      category: 'security',
      entityType: 'session',
      entityId: familyId,
      summary: 'A signed-in session was ended',
    });
  }

  async switchTenant(
    userId: string,
    sessionId: string,
    tenantId: string,
  ): Promise<{ accessToken: string; expiresIn: number; tenant: SessionTenant }> {
    const all = await this.memberships(userId);
    const target = all.find((t) => t.id === tenantId);
    if (!target) throw fail('FORBIDDEN', 403, 'You do not belong to that company');
    await this.touchMembership(userId, tenantId);
    await this.db.forUser(userId, (tx) =>
      tx.query(
        `UPDATE refresh_tokens SET active_tenant_id=$3 WHERE user_id=$1 AND family_id=$2 AND revoked_at IS NULL`,
        [userId, sessionId, tenantId],
      ),
    );
    const method = (
      await this.db.forUser(userId, (tx) =>
        tx.query<{ m: SignInMethod | null }>(
          `SELECT sign_in_method AS m FROM refresh_tokens WHERE user_id=$1 AND family_id=$2 ORDER BY created_at DESC LIMIT 1`,
          [userId, sessionId],
        ),
      )
    ).rows[0]?.m;
    const access = await this.tokens.signAccess({
      userId,
      tenantId,
      sessionId,
      signInMethod: method ?? undefined,
    });
    return {
      accessToken: access.token,
      expiresIn: access.expiresIn,
      tenant: { id: target.id, name: target.name, role: target.role },
    };
  }

  // ---------------------------------------------------------- password reset

  async forgotPassword(email: string): Promise<void> {
    const u = await this.findUser(email);
    if (!u || u.status !== 'active') return;
    const token = randomToken();
    await this.db.forUser(u.id, async (tx) => {
      await this.storeEmailToken(
        tx,
        u.id,
        'reset_password',
        token,
        addMs(this.clock.now(), RESET_MINUTES * 60_000),
      );
      await this.audits.record(tx, {
        tenantId: null,
        actorType: 'tenant_user',
        actorId: u.id,
        module: 'auth',
        action: 'password_reset_requested',
        category: 'security',
        summary: 'A password reset link was requested',
      });
    });
    try {
      await this.mail.send({
        to: u.email,
        kind: 'reset_password',
        token,
        subject: 'Reset your Barakah Suite password',
        text: `Reset your password:\n${this.env.APP_BASE_URL}/reset-password?token=${token}\n\nThe link works once and expires in ${RESET_MINUTES} minutes. If you did not ask for this, ignore this message.`,
      });
    } catch (e) {
      this.log.error({ err: e }, 'could not send reset e-mail');
    }
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const found = await this.db.withoutTenant((tx) =>
      tx.query(
        `SELECT id, user_id FROM email_tokens WHERE token_hash=$1 AND purpose='reset_password'`,
        [sha256Hex(token)],
      ),
    );
    const row = found.rows[0];
    if (!row) throw fail('TOKEN_INVALID', 400, 'This link is not valid. Request a new one');
    const u = await this.db.forUser(
      row.user_id,
      async (tx) =>
        (await tx.query<UserRow>('SELECT * FROM users WHERE id=$1', [row.user_id])).rows[0],
    );
    const issues = checkPasswordPolicy(password, u?.email);
    if (issues.length)
      throw new DomainError(
        'WEAK_PASSWORD',
        422,
        'Choose a stronger password',
        issues.map((i) => ({ path: 'password', message: i, code: i })),
      );
    const hash = await hashPassword(password);
    const now = this.clock.now().toISOString();
    await this.db.forUser(row.user_id, async (tx) => {
      const used = await tx.query(
        `UPDATE email_tokens SET used_at=$2 WHERE id=$1 AND used_at IS NULL AND expires_at > $2 RETURNING id`,
        [row.id, now],
      );
      if (!used.rowCount)
        throw fail(
          'TOKEN_INVALID',
          400,
          'This link has expired or was already used. Request a new one',
        );
      await tx.query(
        `UPDATE users SET password_hash=$2, failed_login_count=0, locked_until=NULL, email_verified_at=COALESCE(email_verified_at,$3) WHERE id=$1`,
        [row.user_id, hash, now],
      );
      await tx.query(
        `UPDATE email_tokens SET used_at=$3 WHERE user_id=$1 AND purpose='reset_password' AND used_at IS NULL AND id <> $2`,
        [row.user_id, row.id, now],
      );
      await tx.query(
        `UPDATE refresh_tokens SET revoked_at=$2 WHERE user_id=$1 AND revoked_at IS NULL`,
        [row.user_id, now],
      ); // everyone is signed out
      await this.audits.record(tx, {
        tenantId: null,
        actorType: 'tenant_user',
        actorId: row.user_id,
        module: 'auth',
        action: 'password_changed',
        category: 'security',
        summary: 'Password changed through a reset link; all sessions ended',
      });
    });
  }

  // ----------------------------------------------------------------- profile

  async me(userId: string, tenantId: string | undefined) {
    const u = await this.db.forUser(
      userId,
      async (tx) =>
        (
          await tx.query<
            UserRow & {
              phone: string | null;
              has_password: boolean;
              avatar_version: string | null;
              deletion_due_at: Date | null;
              locale: string | null;
            }
          >(
            `SELECT id, email, name, phone, locale, totp_enabled_at, email_verified_at, deletion_due_at, (password_hash IS NOT NULL) AS has_password,
                    (SELECT (extract(epoch from a.updated_at) * 1000)::bigint FROM user_avatars a WHERE a.user_id = users.id) AS avatar_version
               FROM users WHERE id=$1`,
            [userId],
          )
        ).rows[0],
    );
    if (!u) throw fail('UNAUTHENTICATED', 401, 'Your session is not valid. Please sign in again');
    const tenants = (await this.memberships(userId)).map(({ id, name, role }) => ({
      id,
      name,
      role,
    }));
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      phone: u.phone,
      /** the language this person chose, or null to follow their browser */
      locale: isLocale(u.locale) ? u.locale : null,
      twoFactorEnabled: !!u.totp_enabled_at,

      localLogin: u.has_password,
      /** set while a request to delete the account is waiting (SEC-10) */
      deletionDueAt: u.deletion_due_at ? new Date(u.deletion_due_at).toISOString() : null,

      hasAvatar: u.avatar_version !== null,
      avatarVersion: u.avatar_version === null ? null : Number(u.avatar_version),
      tenant: tenants.find((t) => t.id === tenantId) ?? null,
      tenants,
    };
  }

  async updateProfile(userId: string, patch: { name?: string; phone?: string; locale?: Locale }) {
    await this.db.forUser(userId, (tx) =>
      tx.query(
        `UPDATE users SET name=COALESCE($2,name), phone=COALESCE($3,phone), locale=COALESCE($4,locale) WHERE id=$1`,
        [userId, patch.name ?? null, patch.phone ?? null, patch.locale ?? null],
      ),
    );
  }
}
