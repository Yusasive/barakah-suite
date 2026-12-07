import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { decrypt, encrypt, randomToken, sha256Hex } from '../../auth/crypto.js';
import {
  checkPasswordPolicy,
  DUMMY_HASH,
  hashPassword,
  type PasswordIssue,
  verifyPassword,
} from '../../auth/password.js';
import {
  base32Decode,
  base32Encode,
  newTotpSecret,
  otpauthUrl,
  verifyTotp,
} from '../../auth/totp.js';
import { Clock } from '../../common/clock.js';
import { DomainError } from '../../common/domain-error.js';
import { checkAvatar } from '../../files/avatar.js';
import { type Env, ENV } from '../../config/env.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformDbService } from './platform-db.service.js';
import { PlatformTokenService } from './platform-token.service.js';

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;

// a refresh token's own idle limit: at least 30 minutes, and never shorter than twice the console's idle sign-out
const MIN_TOKEN_IDLE_SECONDS = 30 * 60;
const ABSOLUTE_HOURS = 12;
// How long a just-rotated refresh token is still accepted, to cover a reload racing an in-flight refresh.
const REUSE_GRACE_SECONDS = 30;

export interface StaffProfile {
  id: string;
  email: string;
  name: string;
  role: string;
  permissions?: string[];
  /** When the profile picture last changed (ms), or null when there is none. Also its cache key. */
  avatarVersion?: number | null;
}

/** The editable parts of a staff member's own profile, beyond name and e-mail. Empty text clears a field. */
export const PROFILE_FIELDS = {
  phone: 'phone',
  jobTitle: 'job_title',
  department: 'department',
  location: 'location',
  timezone: 'timezone',
  bio: 'bio',
} as const;
export type ProfileExtras = Partial<Record<keyof typeof PROFILE_FIELDS, string>>;

export interface StaffProfileDetail extends StaffProfile {
  phone: string | null;
  jobTitle: string | null;
  department: string | null;
  location: string | null;
  timezone: string | null;
  bio: string | null;
  status: string;
  createdAt: string;
  lastLoginAt: string | null;
  sessions: {
    startedAt: string;
    lastSeenAt: string;
    ip: string | null;
    userAgent: string | null;
  }[];
  activity: { at: string; action: string; summary: string; ip: string | null }[];
}
interface Meta {
  ip?: string;
  userAgent?: string;
}
const fail = (code: string, status: number, message: string) =>
  new DomainError(code, status, message);
const BAD = () => fail('INVALID_CREDENTIALS', 401, 'That e-mail and password do not match');
const INVITE_GONE = () =>
  fail(
    'INVITE_INVALID',
    410,
    'This invitation link has expired or has already been used. Ask an administrator to send a new one',
  );
const ISSUE_WORDS: Record<PasswordIssue, string> = {
  TOO_SHORT: 'use at least 10 characters',
  TOO_COMMON: 'choose a less common password',
  NEEDS_LETTER_AND_DIGIT: 'use both letters and numbers',
  REPEATED: 'avoid repeating the same character',
  CONTAINS_EMAIL: 'do not include your e-mail address',
};
export const passwordAdvice = (issues: PasswordIssue[]) =>
  `Please ${issues.map((i) => ISSUE_WORDS[i] ?? i).join(', and ')}`;
/** The name shown in the authenticator app, the same for every staff member. */
export const STAFF_TOTP_ISSUER = 'Barakah Suite Admin';

@Injectable()
export class PlatformAuthService {
  private readonly totpKey: Buffer;
  constructor(
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(PlatformTokenService) private readonly tokens: PlatformTokenService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.totpKey = Buffer.from(env.TOTP_ENC_KEY, 'base64');
  }

  private enabled() {
    if (!this.db.enabled) throw fail('NOT_FOUND', 404, 'Not found');
  }

  async login(email: string, password: string, meta: Meta = {}): Promise<{ mfaToken: string }> {
    this.enabled();
    const now = this.clock.now();
    const user = await this.db.tx(async (tx) => {
      const u = (
        await tx.query(`SELECT * FROM platform_users WHERE lower(email)=lower($1) FOR UPDATE`, [
          email,
        ])
      ).rows[0];
      if (!u) {
        await verifyPassword(DUMMY_HASH, password); // the same work whether or not the account exists
        return null;
      }
      if (u.locked_until && new Date(u.locked_until) > now)
        throw fail('ACCOUNT_LOCKED', 423, 'Too many wrong attempts. Try again in a few minutes');
      const ok = u.status === 'active' && (await verifyPassword(u.password_hash, password));
      if (!ok) {
        await this.recordFailure(tx, u, now, meta, 'The password was wrong');
        return null;
      }
      return u as { id: string };
    });
    if (!user) throw BAD();
    return { mfaToken: await this.tokens.signMfa(user.id) };
  }

  async verifyCode(mfaToken: string, code: string, meta: Meta) {
    this.enabled();
    const userId = await this.tokens.verifyMfa(mfaToken);
    const now = this.clock.now();
    const out = await this.db.tx(async (tx) => {
      const u = (await tx.query(`SELECT * FROM platform_users WHERE id=$1 FOR UPDATE`, [userId]))
        .rows[0];
      if (!u || u.status !== 'active') throw BAD();
      if (u.locked_until && new Date(u.locked_until) > now)
        throw fail('ACCOUNT_LOCKED', 423, 'Too many wrong attempts. Try again in a few minutes');
      const step = verifyTotp(
        base32Decode(decrypt(u.totp_secret_enc, this.totpKey)),
        code.trim(),
        Math.floor(now.getTime() / 1000),
        u.totp_last_step === null ? null : Number(u.totp_last_step),
      );
      if (step === null) {
        await this.recordFailure(tx, u, now, meta, 'The code was wrong or already used');
        // the failure and its count must stick, so this answer is returned, not thrown
        return { bad: true as const };
      }
      await tx.query(
        `UPDATE platform_users SET totp_last_step=$2, failed_attempts=0, locked_until=NULL, last_login_at=$3 WHERE id=$1`,
        [u.id, step, now.toISOString()],
      );
      const session = await this.openSession(tx, u.id, randomUUID(), now, now, meta);
      await this.audit.record(tx, u, { action: 'signed_in', summary: 'Signed in', ip: meta.ip });
      return {
        bad: false as const,
        user: this.profile(await this.withRole(tx, u)),
        refresh: session,
      };
    });
    if (out.bad)
      throw fail('INVALID_CODE', 401, 'That code is not right, or has already been used');
    const access = await this.tokens.signAccess(out.user.id);
    return {
      staff: out.user,
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refresh: out.refresh,
    };
  }

  async refresh(refreshToken: string, meta: Meta) {
    this.enabled();
    const now = this.clock.now();
    const out = await this.db.tx(async (tx) => {
      const s = (
        await tx.query(`SELECT * FROM platform_sessions WHERE token_hash=$1 FOR UPDATE`, [
          sha256Hex(refreshToken),
        ])
      ).rows[0];
      if (!s) return { ok: false as const };
      if (s.revoked_at || new Date(s.expires_at) <= now) return { ok: false as const };
      // A token presented again moments after it was rotated is the browser losing the answer (the page reloaded while
      // the refresh was in flight), not theft: let it through so a reload does not sign the person out.
      const reusedLate =
        s.used_at && now.getTime() - new Date(s.used_at).getTime() > REUSE_GRACE_SECONDS * 1000;
      if (reusedLate) {
        // a token that was rotated a while ago is being used again: someone copied it. End every token of this sign-in.
        await tx.query(
          `UPDATE platform_sessions SET revoked_at=$2 WHERE family_id=$1 AND revoked_at IS NULL`,
          [s.family_id, now.toISOString()],
        );
        return { ok: false as const };
      }
      const started = new Date(s.family_started_at);
      if (now.getTime() - started.getTime() > ABSOLUTE_HOURS * 3600_000)
        return { ok: false as const };
      const u = (await tx.query(`SELECT * FROM platform_users WHERE id=$1`, [s.user_id])).rows[0];
      if (!u || u.status !== 'active') return { ok: false as const };
      if (!s.used_at)
        await tx.query(`UPDATE platform_sessions SET used_at=$2 WHERE id=$1`, [
          s.id,
          now.toISOString(),
        ]);
      const next = await this.openSession(tx, u.id, s.family_id, started, now, meta);
      return { ok: true as const, user: this.profile(await this.withRole(tx, u)), refresh: next };
    });
    if (!out.ok) throw fail('UNAUTHENTICATED', 401, 'Your session has ended. Please sign in again');
    const access = await this.tokens.signAccess(out.user.id);
    return {
      staff: out.user,
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refresh: out.refresh,
    };
  }

  // ------------------------------------------------------------------ accepting a staff invitation

  /** The invited account the link belongs to, held for update; a used, expired or unknown link is refused. */
  private async invited(tx: import('./platform-db.service.js').PTx, token: string) {
    const u = (
      await tx.query(`SELECT * FROM platform_users WHERE invite_token_hash = $1 FOR UPDATE`, [
        sha256Hex(token),
      ])
    ).rows[0];
    if (
      !u ||
      u.status !== 'invited' ||
      !u.invite_expires_at ||
      new Date(u.invite_expires_at) <= this.clock.now()
    )
      throw INVITE_GONE();
    return u;
  }

  /** Who the invitation is for, so the page can greet them before they choose a password. */
  async inviteDetails(token: string) {
    this.enabled();
    return this.db.tx(async (tx) => {
      const u = await this.invited(tx, token);
      return { email: u.email as string, name: u.name as string, role: u.role as string };
    });
  }

  /**
   * Step one: the person chooses their password, and is given a new authenticator secret to scan. The secret only
   * becomes theirs once a code from it is confirmed, so going back and starting again is safe.
   */
  async invitePassword(token: string, password: string) {
    this.enabled();
    return this.db.tx(async (tx) => {
      const u = await this.invited(tx, token);
      const issues = checkPasswordPolicy(password, u.email);
      if (issues.length) throw fail('WEAK_PASSWORD', 422, passwordAdvice(issues));
      const secret = newTotpSecret();
      await tx.query(
        `UPDATE platform_users SET password_hash = $2, pending_totp_enc = $3 WHERE id = $1`,
        [u.id, await hashPassword(password), encrypt(base32Encode(secret), this.totpKey)],
      );
      return {
        secret: base32Encode(secret),
        otpauthUrl: otpauthUrl(secret, u.email, STAFF_TOTP_ISSUER),
      };
    });
  }

  /** Step two: a code from the app proves it is set up; the account becomes active and the person is signed in. */
  async inviteConfirm(token: string, code: string, meta: Meta) {
    this.enabled();
    const now = this.clock.now();
    const out = await this.db.tx(async (tx) => {
      const u = await this.invited(tx, token);
      if (!u.password_hash || !u.pending_totp_enc)
        throw fail('INVITE_STEP', 409, 'Choose your password first');
      const step = verifyTotp(
        base32Decode(decrypt(u.pending_totp_enc, this.totpKey)),
        code.trim(),
        Math.floor(now.getTime() / 1000),
      );
      if (step === null) return { bad: true as const };
      await tx.query(
        `UPDATE platform_users
            SET status = 'active', totp_secret_enc = pending_totp_enc, pending_totp_enc = NULL,
                invite_token_hash = NULL, invite_expires_at = NULL, totp_last_step = $2,
                failed_attempts = 0, locked_until = NULL, last_login_at = $3
          WHERE id = $1`,
        [u.id, step, now.toISOString()],
      );
      const active = (await tx.query(`SELECT * FROM platform_users WHERE id = $1`, [u.id])).rows[0];
      const session = await this.openSession(tx, u.id, randomUUID(), now, now, meta);
      await this.audit.record(tx, active, {
        action: 'staff.invitation_accepted',
        entityType: 'platform_user',
        entityId: u.id,
        summary: 'Accepted the invitation: chose a password and set up the authenticator app',
        ip: meta.ip,
      });
      return {
        bad: false as const,
        user: this.profile(await this.withRole(tx, active)),
        refresh: session,
      };
    });
    if (out.bad)
      throw fail(
        'INVALID_CODE',
        401,
        'That code is not right. Check the time on your phone is set automatically, and try the newest code',
      );
    const access = await this.tokens.signAccess(out.user.id);
    return {
      staff: out.user,
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refresh: out.refresh,
    };
  }

  async logout(refreshToken: string | undefined, meta: Meta = {}): Promise<void> {
    if (!refreshToken || !this.db.enabled) return;
    await this.db.tx(async (tx) => {
      const u = (
        await tx.query(
          `SELECT u.id, u.name FROM platform_sessions s JOIN platform_users u ON u.id = s.user_id
            WHERE s.token_hash=$1 AND s.revoked_at IS NULL`,
          [sha256Hex(refreshToken)],
        )
      ).rows[0];
      await tx.query(
        `UPDATE platform_sessions SET revoked_at=now() WHERE revoked_at IS NULL AND family_id IN
           (SELECT family_id FROM platform_sessions WHERE token_hash=$1)`,
        [sha256Hex(refreshToken)],
      );
      if (u)
        await this.audit.record(tx, u, {
          action: 'signed_out',
          summary: 'Signed out',
          ip: meta.ip,
        });
    });
  }

  async staff(userId: string): Promise<StaffProfile> {
    this.enabled();
    const u = (
      await this.db.tx((tx) =>
        tx.query(
          `SELECT pu.*, pr.permissions AS role_permissions, pr.is_active AS role_active
             FROM platform_users pu
             LEFT JOIN platform_roles pr ON pr.key = pu.role
            WHERE pu.id = $1`,
          [userId],
        ),
      )
    ).rows[0];
    if (!u || u.status !== 'active' || u.role_active === false)
      throw fail('UNAUTHENTICATED', 401, 'Your session is not valid. Please sign in again');
    return this.profile(u);
  }

  async updateOwnProfile(
    staff: StaffProfile,
    input: { name: string; email: string } & ProfileExtras,
    ip?: string,
  ): Promise<StaffProfile> {
    this.enabled();
    const email = input.email.trim().toLowerCase();
    const name = input.name.trim();
    const sets = ['name = $2', 'email = $3'];
    const values: unknown[] = [staff.id, name, email];
    for (const [key, column] of Object.entries(PROFILE_FIELDS)) {
      const v = input[key as keyof ProfileExtras];
      if (v === undefined) continue;
      values.push(v.trim() === '' ? null : v.trim());
      sets.push(`${column} = $${values.length}`);
    }
    return this.db.tx(async (tx) => {
      try {
        await tx.query(`UPDATE platform_users SET ${sets.join(', ')} WHERE id = $1`, values);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw fail('EMAIL_EXISTS', 409, 'Another staff member already uses that e-mail address');
        }
        throw e;
      }
      await this.audit.record(
        tx,
        { id: staff.id, name },
        {
          action: 'staff.profile_updated',
          entityType: 'platform_user',
          entityId: staff.id,
          summary: `Updated own profile (${name} <${email}>)`,
          ip,
        },
      );
      return { ...staff, name, email };
    });
  }

  /** Everything the profile page shows about the signed-in staff member: details, open sign-ins and their own recent actions. */
  async profileDetail(staff: StaffProfile): Promise<StaffProfileDetail> {
    this.enabled();
    const now = this.clock.now().toISOString();
    return this.db.tx(async (tx) => {
      const u = (await tx.query(`SELECT * FROM platform_users WHERE id = $1`, [staff.id])).rows[0];
      if (!u) throw fail('UNAUTHENTICATED', 401, 'Your session is not valid. Please sign in again');
      // one row per sign-in: its newest, unspent token
      const sessions = (
        await tx.query(
          `SELECT family_started_at, created_at, ip, user_agent FROM platform_sessions
            WHERE user_id = $1 AND revoked_at IS NULL AND used_at IS NULL AND expires_at > $2
            ORDER BY created_at DESC LIMIT 20`,
          [staff.id, now],
        )
      ).rows;
      const activity = (
        await tx.query(
          `SELECT at, action, summary, ip FROM platform_audit WHERE staff_id = $1 ORDER BY at DESC, id DESC LIMIT 12`,
          [staff.id],
        )
      ).rows;
      const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
      return {
        ...this.profile({ ...u, role_permissions: staff.permissions ?? null }),
        phone: u.phone ?? null,
        jobTitle: u.job_title ?? null,
        department: u.department ?? null,
        location: u.location ?? null,
        timezone: u.timezone ?? null,
        bio: u.bio ?? null,
        status: u.status,
        createdAt: iso(u.created_at)!,
        lastLoginAt: iso(u.last_login_at),
        sessions: sessions.map((r) => ({
          startedAt: iso(r.family_started_at)!,
          lastSeenAt: iso(r.created_at)!,
          ip: r.ip ?? null,
          userAgent: r.user_agent ?? null,
        })),
        activity: activity.map((r) => ({
          at: iso(r.at)!,
          action: r.action,
          summary: r.summary,
          ip: r.ip ?? null,
        })),
      };
    });
  }

  async setAvatar(
    staff: StaffProfile,
    dataBase64: string,
    ip?: string,
  ): Promise<{ avatarVersion: number }> {
    this.enabled();
    const { mime, content } = checkAvatar(dataBase64);
    return this.db.tx(async (tx) => {
      const r = await tx.query(
        `INSERT INTO platform_user_avatars (user_id, mime, content) VALUES ($1,$2,$3)
         ON CONFLICT (user_id) DO UPDATE SET mime = EXCLUDED.mime, content = EXCLUDED.content, updated_at = now()
         RETURNING updated_at`,
        [staff.id, mime, content],
      );
      const at = r.rows[0].updated_at as Date;
      await tx.query(`UPDATE platform_users SET avatar_updated_at = $2 WHERE id = $1`, [
        staff.id,
        at,
      ]);
      await this.audit.record(tx, staff, {
        action: 'staff.avatar_updated',
        entityType: 'platform_user',
        entityId: staff.id,
        summary: 'Changed own profile picture',
        ip,
      });
      return { avatarVersion: new Date(at).getTime() };
    });
  }

  async removeAvatar(staff: StaffProfile, ip?: string): Promise<void> {
    this.enabled();
    await this.db.tx(async (tx) => {
      await tx.query(`DELETE FROM platform_user_avatars WHERE user_id = $1`, [staff.id]);
      await tx.query(`UPDATE platform_users SET avatar_updated_at = NULL WHERE id = $1`, [
        staff.id,
      ]);
      await this.audit.record(tx, staff, {
        action: 'staff.avatar_removed',
        entityType: 'platform_user',
        entityId: staff.id,
        summary: 'Removed own profile picture',
        ip,
      });
    });
  }

  async avatar(userId: string): Promise<{ mime: string; content: Buffer; version: number } | null> {
    this.enabled();
    const r = (
      await this.db.tx((tx) =>
        tx.query(`SELECT mime, content, updated_at FROM platform_user_avatars WHERE user_id = $1`, [
          userId,
        ]),
      )
    ).rows[0];
    return r
      ? { mime: r.mime, content: r.content as Buffer, version: new Date(r.updated_at).getTime() }
      : null;
  }

  /** Ends every sign-in of this staff member, this one included. */
  async endAllSessions(staff: StaffProfile, ip?: string): Promise<void> {
    this.enabled();
    await this.db.tx(async (tx) => {
      await tx.query(
        `UPDATE platform_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
        [staff.id],
      );
      await this.audit.record(tx, staff, {
        action: 'staff.sessions_ended',
        entityType: 'platform_user',
        entityId: staff.id,
        summary: 'Signed out of every device',
        ip,
      });
    });
  }

  async changeOwnPassword(
    staff: StaffProfile,
    input: { currentPassword: string; newPassword: string },
    ip?: string,
  ): Promise<{ ok: true }> {
    this.enabled();
    const issues = checkPasswordPolicy(input.newPassword, staff.email);
    if (issues.length) {
      throw fail('WEAK_PASSWORD', 400, `Password does not meet requirements: ${issues.join(', ')}`);
    }
    return this.db.tx(async (tx) => {
      const u = (
        await tx.query<{ id: string; password_hash: string }>(
          `SELECT id, password_hash FROM platform_users WHERE id = $1 FOR UPDATE`,
          [staff.id],
        )
      ).rows[0];
      if (!u || !(await verifyPassword(u.password_hash, input.currentPassword))) {
        throw fail('INVALID_CREDENTIALS', 401, 'Current password is incorrect');
      }
      const nextHash = await hashPassword(input.newPassword);
      await tx.query(`UPDATE platform_users SET password_hash = $2 WHERE id = $1`, [
        staff.id,
        nextHash,
      ]);
      await tx.query(
        `UPDATE platform_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
        [staff.id],
      );
      await this.audit.record(tx, staff, {
        action: 'staff.password_changed',
        entityType: 'platform_user',
        entityId: staff.id,
        summary: 'Changed own password and revoked active refresh sessions',
        ip,
      });
      return { ok: true };
    });
  }

  /** The staff row with its role's stored permissions, so the session tells the console what to show (SEC-08). */
  private async withRole<T extends { role: string }>(
    tx: import('./platform-db.service.js').PTx,
    u: T,
  ): Promise<T & { role_permissions: string[] | null }> {
    const r = (
      await tx.query<{ permissions: string[]; is_active: boolean }>(
        `SELECT permissions, is_active FROM platform_roles WHERE key = $1`,
        [u.role],
      )
    ).rows[0];
    return { ...u, role_permissions: r ? (r.is_active ? r.permissions : []) : null };
  }

  private profile(u: {
    id: string;
    email: string;
    name: string;
    role: string;
    role_permissions?: string[] | null;
    avatar_updated_at?: Date | string | null;
  }): StaffProfile {
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      avatarVersion: u.avatar_updated_at ? new Date(u.avatar_updated_at).getTime() : null,
      ...(Array.isArray(u.role_permissions) ? { permissions: u.role_permissions } : {}),
    };
  }

  private async openSession(
    tx: import('./platform-db.service.js').PTx,
    userId: string,
    family: string,
    started: Date,
    now: Date,
    meta: Meta,
  ): Promise<string> {
    const token = randomToken();
    await tx.query(
      `INSERT INTO platform_sessions (id, user_id, family_id, token_hash, family_started_at, expires_at, user_agent, ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        randomUUID(),
        userId,
        family,
        sha256Hex(token),
        started.toISOString(),
        new Date(
          now.getTime() + Math.max(MIN_TOKEN_IDLE_SECONDS, 2 * this.env.ADMIN_IDLE_SECONDS) * 1000,
        ).toISOString(),
        meta.userAgent?.slice(0, 300) ?? null,
        meta.ip ?? null,
      ],
    );
    return token;
  }

  private async recordFailure(
    tx: import('./platform-db.service.js').PTx,
    u: { id: string; name: string; failed_attempts: number },
    now: Date,
    meta: Meta,
    why: string,
  ) {
    const count = u.failed_attempts + 1;
    const lock = count >= MAX_FAILURES ? new Date(now.getTime() + LOCK_MINUTES * 60_000) : null;
    await tx.query(`UPDATE platform_users SET failed_attempts=$2, locked_until=$3 WHERE id=$1`, [
      u.id,
      lock ? 0 : count,
      lock?.toISOString() ?? null,
    ]);
    await this.audit.record(tx, u, {
      action: 'sign_in_failed',
      summary: `A sign-in failed: ${why}`,
      ip: meta.ip,
    });
    if (lock)
      await this.audit.record(tx, u, {
        action: 'account_locked',
        summary: `Locked for ${LOCK_MINUTES} minutes after ${MAX_FAILURES} wrong attempts`,
        ip: meta.ip,
      });
  }
}
