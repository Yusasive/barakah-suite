import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AccessService } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import { sha256Hex } from '../auth/crypto.js';
import { DomainError } from '../common/domain-error.js';
import { DbService, type Tx } from '../db/db.service.js';
import { actor } from '../org/org.guards.js';
import { makeApiKey } from './api-key-token.js';
import { API_SCOPES, type ApiScope, WEBHOOK_EVENTS, type WebhookEvent } from './scopes.js';
import { WebhookDispatcher } from './webhook-dispatcher.js';
import { WebhookQueue } from './webhook-queue.js';
import { urlProblem } from './webhook-sender.js';

const fail = (code: string, status: number, message: string) =>
  new DomainError(code, status, message);
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

/** API keys and webhook endpoints, managed by a business's owners and admins (FEAT-05). */
@Injectable()
export class DeveloperService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(WebhookQueue) private readonly queue: WebhookQueue,
    @Inject(WebhookDispatcher) private readonly dispatcher: WebhookDispatcher,
  ) {}

  /** Keys and endpoints can only be made on a plan with API access; existing ones can always be removed. */
  private async needPlan() {
    const a = actor();
    const r = await this.access.resolveWithEntitlements(a.userId, a.tenantId);
    if (!r.entitlements?.features.api_access)
      throw fail(
        'API_ACCESS_NOT_IN_PLAN',
        402,
        'API access is included in Growth and Enterprise plans. Upgrade to use it',
      );
  }

  async overview() {
    const a = actor();
    const r = await this.access.resolveWithEntitlements(a.userId, a.tenantId);
    return this.db.forTenant(a.tenantId, async (tx) => {
      const keys = (
        await tx.query(
          `SELECT k.id, k.name, k.prefix, k.scopes, k.created_at, k.last_used_at, k.revoked_at, u.name AS created_by
             FROM api_keys k JOIN users u ON u.id = k.created_by
            ORDER BY k.revoked_at IS NOT NULL, k.created_at DESC LIMIT 100`,
        )
      ).rows;
      const endpoints = (
        await tx.query(
          `SELECT e.id, e.url, e.description, e.events, e.is_active, e.created_at, e.paused_at, e.pause_reason,
                  (SELECT row_to_json(x) FROM (
                     SELECT d.status, d.last_status, d.last_attempt_at FROM webhook_deliveries d
                      WHERE d.endpoint_id = e.id ORDER BY d.created_at DESC LIMIT 1) x) AS last,
                  (SELECT count(*) FROM webhook_deliveries d
                    WHERE d.endpoint_id = e.id AND d.status = 'failed' AND d.created_at > now() - interval '7 days')::int AS failed_week
             FROM webhook_endpoints e WHERE e.deleted_at IS NULL ORDER BY e.created_at DESC`,
        )
      ).rows;
      return {
        available: !!r.entitlements?.features.api_access,
        scopes: Object.entries(API_SCOPES).map(([key, s]) => ({
          key,
          label: s.label,
          allowed: a.permissions.has(s.permission),
        })),
        events: Object.entries(WEBHOOK_EVENTS).map(([key, label]) => ({ key, label })),
        keys: keys.map((k) => ({
          id: k.id as string,
          name: k.name as string,
          prefix: k.prefix as string,
          scopes: k.scopes as string[],
          createdBy: k.created_by as string,
          createdAt: iso(k.created_at),
          lastUsedAt: iso(k.last_used_at),
          revokedAt: iso(k.revoked_at),
        })),
        endpoints: endpoints.map((e) => ({
          id: e.id as string,
          url: e.url as string,
          description: (e.description as string | null) ?? null,
          events: e.events as string[],
          isActive: e.is_active as boolean,
          createdAt: iso(e.created_at),
          pausedAt: iso(e.paused_at),
          pauseReason: (e.pause_reason as string | null) ?? null,
          lastDelivery: e.last
            ? {
                status: e.last.status as string,
                httpStatus: (e.last.last_status as number | null) ?? null,
                at: e.last.last_attempt_at ? new Date(e.last.last_attempt_at).toISOString() : null,
              }
            : null,
          failedThisWeek: e.failed_week as number,
        })),
      };
    });
  }

  // ------------------------------------------------------------------ keys

  async createKey(input: { name: string; scopes: ApiScope[] }) {
    await this.needPlan();
    const a = actor();
    const scopes = [...new Set(input.scopes)];
    const beyond = scopes.filter((s) => !a.permissions.has(API_SCOPES[s].permission));
    if (beyond.length)
      throw fail(
        'SCOPE_BEYOND_YOUR_PERMISSIONS',
        422,
        `A key cannot do more than you can. You may not: ${beyond.map((s) => API_SCOPES[s].label.toLowerCase()).join(', ')}`,
      );
    const id = randomUUID();
    const { key, prefix } = makeApiKey(id, a.tenantId);
    await this.db.forTenant(a.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO api_keys (id, tenant_id, name, prefix, secret_hash, scopes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, a.tenantId, input.name.trim(), prefix, sha256Hex(key), scopes, a.userId],
      );
      await this.audit.record(tx, {
        module: 'org',
        action: 'api_key_created',
        category: 'security',
        entityType: 'api_key',
        entityId: id,
        summary: `API key "${input.name.trim()}" created (${scopes.join(', ')})`,
      });
    });
    return { id, name: input.name.trim(), prefix, scopes, key };
  }

  async revokeKey(id: string) {
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      const k = (
        await tx.query<{ name: string }>(
          `UPDATE api_keys SET revoked_at = now(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING name`,
          [id, a.userId],
        )
      ).rows[0];
      if (!k) throw fail('NOT_FOUND', 404, 'That key was not found or is already revoked');
      await this.audit.record(tx, {
        module: 'org',
        action: 'api_key_revoked',
        category: 'security',
        entityType: 'api_key',
        entityId: id,
        summary: `API key "${k.name}" revoked`,
      });
    });
  }

  // ------------------------------------------------------------- endpoints

  private checkUrl(url: string) {
    const problem = urlProblem(url, this.dispatcher.privateUrlsAllowed);
    if (problem) throw fail('INVALID_WEBHOOK_URL', 422, problem);
  }

  async createEndpoint(input: { url: string; description?: string; events: WebhookEvent[] }) {
    await this.needPlan();
    this.checkUrl(input.url);
    const a = actor();
    const id = randomUUID();
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    await this.db.forTenant(a.tenantId, async (tx) => {
      const count = Number(
        (await tx.query(`SELECT count(*) AS n FROM webhook_endpoints WHERE deleted_at IS NULL`))
          .rows[0].n,
      );
      if (count >= 10)
        throw fail('TOO_MANY_ENDPOINTS', 409, 'A company can have up to 10 webhook endpoints');
      await tx.query(
        `INSERT INTO webhook_endpoints (id, tenant_id, url, description, events, secret_enc, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          a.tenantId,
          input.url,
          input.description?.trim() || null,
          [...new Set(input.events)],
          this.dispatcher.sealSecret(secret),
          a.userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'org',
        action: 'webhook_created',
        category: 'security',
        entityType: 'webhook_endpoint',
        entityId: id,
        summary: `Webhook endpoint added: ${new URL(input.url).host}`,
      });
    });
    return { id, secret };
  }

  private async endpointIn(tx: Tx, id: string) {
    const e = (
      await tx.query(
        `SELECT * FROM webhook_endpoints WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [id],
      )
    ).rows[0];
    if (!e) throw fail('NOT_FOUND', 404, 'That webhook endpoint was not found');
    return e;
  }

  async updateEndpoint(
    id: string,
    input: {
      url?: string;
      description?: string | null;
      events?: WebhookEvent[];
      isActive?: boolean;
    },
  ) {
    if (input.url !== undefined) this.checkUrl(input.url);
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      const e = await this.endpointIn(tx, id);
      await tx.query(
        `UPDATE webhook_endpoints SET url = $2, description = $3, events = $4, is_active = $5,
                paused_at = CASE WHEN $5 THEN NULL ELSE paused_at END,
                pause_reason = CASE WHEN $5 THEN NULL ELSE pause_reason END
          WHERE id = $1`,
        [
          id,
          input.url ?? e.url,
          input.description === undefined ? e.description : input.description?.trim() || null,
          input.events ? [...new Set(input.events)] : e.events,
          input.isActive ?? e.is_active,
        ],
      );
      await this.audit.record(tx, {
        module: 'org',
        action: 'webhook_updated',
        category: 'security',
        entityType: 'webhook_endpoint',
        entityId: id,
        summary: `Webhook endpoint changed: ${new URL(input.url ?? e.url).host}`,
      });
    });
  }

  async deleteEndpoint(id: string) {
    const a = actor();
    await this.db.forTenant(a.tenantId, async (tx) => {
      const e = await this.endpointIn(tx, id);
      await tx.query(
        `UPDATE webhook_endpoints SET deleted_at = now(), is_active = false WHERE id = $1`,
        [id],
      );
      await this.audit.record(tx, {
        module: 'org',
        action: 'webhook_deleted',
        category: 'security',
        entityType: 'webhook_endpoint',
        entityId: id,
        summary: `Webhook endpoint removed: ${new URL(e.url).host}`,
      });
    });
  }

  async rotateSecret(id: string) {
    const a = actor();
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    await this.db.forTenant(a.tenantId, async (tx) => {
      await this.endpointIn(tx, id);
      await tx.query(`UPDATE webhook_endpoints SET secret_enc = $2 WHERE id = $1`, [
        id,
        this.dispatcher.sealSecret(secret),
      ]);
      await this.audit.record(tx, {
        module: 'org',
        action: 'webhook_secret_rotated',
        category: 'security',
        entityType: 'webhook_endpoint',
        entityId: id,
        summary: 'Webhook signing secret replaced',
      });
    });
    return { secret };
  }

  /** Sends a "ping" event, so a business can check its endpoint answers. */
  async sendTest(id: string) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const e = await this.endpointIn(tx, id);
      if (!e.is_active) throw fail('ENDPOINT_OFF', 409, 'Switch the endpoint on to send it a test');
      const deliveryId = await this.queue.deliver(tx, a.tenantId, id, 'ping', {
        message: 'A test event from Barakah Suite',
      });
      return { deliveryId };
    });
  }

  async deliveries(endpointId: string) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT id, event, status, attempts, last_status, last_error, created_at, last_attempt_at, delivered_at
           FROM webhook_deliveries WHERE endpoint_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [endpointId],
      );
      return {
        deliveries: r.rows.map((d) => ({
          id: d.id as string,
          event: d.event as string,
          status: d.status as string,
          attempts: d.attempts as number,
          httpStatus: (d.last_status as number | null) ?? null,
          error: (d.last_error as string | null) ?? null,
          createdAt: iso(d.created_at),
          lastAttemptAt: iso(d.last_attempt_at),
          deliveredAt: iso(d.delivered_at),
        })),
      };
    });
  }

  /** Sends a failed delivery again, as a new delivery of the same event. */
  async resend(deliveryId: string) {
    const a = actor();
    return this.db.forTenant(a.tenantId, async (tx) => {
      const d = (
        await tx.query(`SELECT endpoint_id, event, payload FROM webhook_deliveries WHERE id = $1`, [
          deliveryId,
        ])
      ).rows[0];
      if (!d) throw fail('NOT_FOUND', 404, 'That delivery was not found');
      const e = await this.endpointIn(tx, d.endpoint_id);
      if (!e.is_active) throw fail('ENDPOINT_OFF', 409, 'Switch the endpoint on to send to it');
      const id = await this.queue.deliver(
        tx,
        a.tenantId,
        d.endpoint_id,
        d.event,
        d.payload.data ?? {},
      );
      return { deliveryId: id };
    });
  }
}
