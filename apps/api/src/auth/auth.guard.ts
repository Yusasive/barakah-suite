import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../common/domain-error.js';
import { IS_PUBLIC } from '../common/public.decorator.js';
import { currentContext } from '../common/request-context.js';
import { API_KEY_SCOPE } from '../access/require.decorators.js';
import { sha256Hex, safeEqual } from './crypto.js';
import { DbService } from '../db/db.service.js';
import { looksLikeApiKey, parseApiKey } from '../developer/api-key-token.js';
import { TokenService } from './token.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const SUPPORT_AUDIENCE = 'barakah-support';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TokenService) private readonly tokens: TokenService,
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audits: AuditService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]))
      return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const m = req.header('authorization')?.match(/^Bearer (\S+)$/i);
    if (!m) throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
    if (looksLikeApiKey(m[1]!))
      return this.apiKey(
        m[1]!,
        this.reflector.getAllAndOverride<string>(API_KEY_SCOPE, [ctx.getHandler(), ctx.getClass()]),
      );
    if (TokenService.audienceOf(m[1]!) === SUPPORT_AUDIENCE)
      return this.supportSession(m[1]!, req.method);

    const claims = await this.tokens.verifyAccess(m[1]!);
    const rc = currentContext();
    if (rc)
      Object.assign(rc, {
        actor: 'tenant_user',
        userId: claims.userId,
        tenantId: claims.tenantId,
        sessionId: claims.sessionId,
        signInMethod: claims.signInMethod,
      });
    return true;
  }

  /**
   * A business's API key (FEAT-05). Only routes marked for API keys accept one. The key acts for the member who made
   * it: the permission guard then checks the plan, the key's scopes and that member's own permissions.
   */
  private async apiKey(token: string, scope: string | undefined): Promise<boolean> {
    if (!scope)
      throw new DomainError(
        'API_KEY_NOT_ALLOWED',
        403,
        'API keys work only with the public API. See the API section of your company settings',
      );
    const ids = parseApiKey(token);
    const row = ids
      ? await this.db.forTenant(ids.tenantId, async (tx) => {
          const k = (
            await tx.query<{
              id: string;
              name: string;
              secret_hash: string;
              scopes: string[];
              created_by: string;
              used_recently: boolean;
            }>(
              `SELECT id, name, secret_hash, scopes, created_by,
                      (last_used_at IS NOT NULL AND last_used_at > now() - interval '1 minute') AS used_recently
                 FROM api_keys WHERE id = $1 AND revoked_at IS NULL`,
              [ids.keyId],
            )
          ).rows[0];
          if (!k || !safeEqual(k.secret_hash, sha256Hex(token))) return null;
          if (!k.used_recently)
            await tx.query(`UPDATE api_keys SET last_used_at = now() WHERE id = $1`, [k.id]);
          return k;
        })
      : null;
    if (!row || !ids)
      throw new DomainError(
        'INVALID_API_KEY',
        401,
        'This API key is not valid or has been revoked',
      );
    const rc = currentContext();
    if (rc)
      Object.assign(rc, {
        actor: 'tenant_user',
        userId: row.created_by,
        tenantId: ids.tenantId,
        sessionId: row.id,
        apiKey: { id: row.id, name: row.name, scopes: row.scopes },
      });
    return true;
  }

  /**
   * A read-only support session (SEC-06). Refused before any route runs when it would change anything, and checked
   * against its grant on every request, so the business revoking it (or it expiring) ends it at once.
   */
  private async supportSession(token: string, method: string): Promise<boolean> {
    const c = await this.tokens.verifySupport(token);
    if (!SAFE_METHODS.has(method))
      throw new DomainError(
        'SUPPORT_READ_ONLY',
        403,
        'This is a read-only support session. Nothing can be changed from it',
      );
    const grant = await this.db.forTenant(c.tenantId, async (tx) => {
      const g = (
        await tx.query<{ expires_at: Date; logged: boolean }>(
          `SELECT expires_at, (last_session_at IS NOT NULL AND last_session_at >= to_timestamp($3)) AS logged
             FROM support_access_grants
            WHERE id = $1 AND tenant_id = $2 AND staff_id = $4
              AND status = 'approved' AND revoked_at IS NULL AND expires_at > now()`,
          [c.grantId, c.tenantId, c.issuedAt, c.staffId],
        )
      ).rows[0];
      if (!g) return null;
      if (!g.logged) {
        // the first request of a newly opened session: tell the business, once per session
        const won = await tx.query(
          `UPDATE support_access_grants SET last_session_at = to_timestamp($2)
            WHERE id = $1 AND (last_session_at IS NULL OR last_session_at < to_timestamp($2))`,
          [c.grantId, c.issuedAt],
        );
        if (won.rowCount)
          await this.audits.record(tx, {
            tenantId: c.tenantId,
            module: 'support',
            action: 'support_session_started',
            category: 'access',
            entityType: 'support_access_grant',
            entityId: c.grantId,
            actorType: 'platform_user',
            actorId: c.staffId,
            summary: `${c.staffName} (Barakah support) opened a read-only view of your account`,
          });
      }
      return g;
    });
    if (!grant)
      throw new DomainError(
        'SUPPORT_ACCESS_ENDED',
        401,
        'This support session has ended or was revoked by the business',
      );
    const rc = currentContext();
    if (rc)
      Object.assign(rc, {
        actor: 'tenant_user',
        userId: c.ownerUserId,
        tenantId: c.tenantId,
        sessionId: c.grantId,
        support: {
          grantId: c.grantId,
          staffId: c.staffId,
          staffName: c.staffName,
          endsAt: new Date(grant.expires_at).toISOString(),
        },
      });
    return true;
  }
}
