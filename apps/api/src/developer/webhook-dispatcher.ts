import { Inject, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { membersWithPermission } from '../notifications/recipients.js';
import { decrypt, encrypt } from '../auth/crypto.js';
import { type Env, ENV } from '../config/env.js';
import { DbService, type Tx } from '../db/db.service.js';
import { MAX_ATTEMPTS } from '../notifications/email.service.js';
import { send, signature } from './webhook-sender.js';

/** An endpoint is paused when this many deliveries in a row have failed every retry (FEAT-05 follow-up). */
export const PAUSE_AFTER_FAILED = 5;

/**
 * Sends one queued webhook delivery (FEAT-05), called by the outbox. A failed try is recorded, then thrown so the
 * outbox tries again on its back-off (1 minute, 5 minutes, 30 minutes, 2 hours, 12 hours); after the last try the
 * delivery is marked failed and can be sent again by hand.
 */
@Injectable()
export class WebhookDispatcher {
  private readonly key: Buffer;
  private readonly allowPrivate: boolean;
  constructor(
    @Inject(ENV) env: Env,
    @Inject(DbService) private readonly db: DbService,
    @Inject(ModuleRef) private readonly refs: ModuleRef,
  ) {
    this.key = Buffer.from(env.TOTP_ENC_KEY, 'base64');
    this.allowPrivate = env.WEBHOOK_ALLOW_PRIVATE_URLS === 'true';
  }

  sealSecret(secret: string): string {
    return encrypt(secret, this.key);
  }

  get privateUrlsAllowed(): boolean {
    return this.allowPrivate;
  }

  async deliver(tx: Tx, tenantId: string, deliveryId: string): Promise<void> {
    const d = (
      await tx.query(
        `SELECT d.id, d.endpoint_id, d.event, d.payload, d.status, d.attempts, e.url, e.secret_enc, e.is_active, e.deleted_at
           FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id AND e.tenant_id = d.tenant_id
          WHERE d.id = $1`,
        [deliveryId],
      )
    ).rows[0];
    // no row lock: the outbox already hands each delivery to one worker at a time, and a failed try is recorded on
    // a second connection, which a lock held here would block
    if (!d || d.status === 'delivered') return;
    if (d.deleted_at || !d.is_active) {
      await tx.query(
        `UPDATE webhook_deliveries SET status = 'failed', last_error = $2 WHERE id = $1`,
        [d.id, d.deleted_at ? 'The endpoint was removed' : 'The endpoint is switched off'],
      );
      return;
    }
    const body = JSON.stringify(d.payload);
    const t = Math.floor(Date.now() / 1000);
    const r = await send(
      d.url,
      body,
      {
        'barakah-event': d.event,
        'barakah-delivery': d.id,
        'barakah-signature': signature(decrypt(d.secret_enc, this.key), t, body),
      },
      { allowPrivate: this.allowPrivate },
    );
    const attempts = Number(d.attempts) + 1;
    const status = r.ok ? 'delivered' : attempts >= MAX_ATTEMPTS ? 'failed' : 'pending';
    const record = (q: Tx) =>
      q.query(
        `UPDATE webhook_deliveries
            SET attempts = $2, status = $3, last_status = $4, last_error = $5, last_attempt_at = now(),
                delivered_at = CASE WHEN $3 = 'delivered' THEN now() ELSE delivered_at END
          WHERE id = $1`,
        [d.id, attempts, status, r.status, r.error],
      );
    if (status !== 'pending') {
      await record(tx);
      if (status === 'failed') await this.pauseIfFailing(tx, tenantId, d.endpoint_id as string);
      return;
    }
    // keep the record of this try although the outbox's transaction is rolled back for the retry
    await this.db.forTenant(tenantId, record);
    throw new Error(`webhook delivery failed: ${r.error ?? r.status}`);
  }

  /**
   * Pauses an endpoint whose last few deliveries all failed every retry, so a dead address stops piling up work, and
   * tells the people who manage the company's settings. Switching it back on resumes it.
   */
  private async pauseIfFailing(tx: Tx, tenantId: string, endpointId: string): Promise<void> {
    const last = (
      await tx.query<{ status: string }>(
        `SELECT status FROM webhook_deliveries
          WHERE endpoint_id = $1 AND status <> 'pending' AND event <> 'ping'
          ORDER BY created_at DESC LIMIT $2`,
        [endpointId, PAUSE_AFTER_FAILED],
      )
    ).rows;
    if (last.length < PAUSE_AFTER_FAILED || last.some((r) => r.status !== 'failed')) return;
    const reason = `The last ${PAUSE_AFTER_FAILED} events could not be delivered after every retry`;
    const e = (
      await tx.query<{ url: string }>(
        `UPDATE webhook_endpoints SET is_active = false, paused_at = now(), pause_reason = $2
          WHERE id = $1 AND is_active AND deleted_at IS NULL RETURNING url`,
        [endpointId, reason],
      )
    ).rows[0];
    if (!e) return;
    const host = new URL(e.url).host;
    await this.refs.get(AuditService, { strict: false }).record(tx, {
      tenantId,
      module: 'org',
      action: 'webhook_paused',
      category: 'security',
      entityType: 'webhook_endpoint',
      entityId: endpointId,
      actorType: 'system',
      summary: `Webhook endpoint ${host} paused: ${reason.toLowerCase()}`,
    });
    const notify = this.refs.get(NotificationsService, { strict: false });
    for (const m of await membersWithPermission(tx, 'org:settings:edit'))
      await notify.create(tx, tenantId, {
        userId: m.userId,
        email: m.email,
        category: 'system',
        title: `Webhook to ${host} paused`,
        body: `${reason}. Nothing more is sent to it until you fix the address and switch it back on in Settings, API and webhooks.`,
        link: '/settings/developer',
        data: { endpointId },
      });
  }
}
