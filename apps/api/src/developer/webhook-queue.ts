import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Tx } from '../db/db.service.js';
import type { WebhookEvent } from './scopes.js';

/**
 * Queues an event for the business's webhook endpoints (FEAT-05), inside the transaction that made the change, so
 * an event is sent exactly when the change is kept. Each endpoint gets its own delivery and its own retries.
 */
@Injectable()
export class WebhookQueue {
  async queue(tx: Tx, event: WebhookEvent, data: Record<string, unknown>): Promise<void> {
    const endpoints = (
      await tx.query<{ id: string }>(
        `SELECT id FROM webhook_endpoints WHERE is_active AND deleted_at IS NULL AND $1 = ANY(events)`,
        [event],
      )
    ).rows;
    if (!endpoints.length) return;
    const tenantId = (await tx.query(`SELECT current_setting('app.tenant_id', true) AS t`)).rows[0]
      .t as string;
    for (const e of endpoints) await this.deliver(tx, tenantId, e.id, event, data);
  }

  /** One delivery of one event to one endpoint; also used to send a test event and to send one again. */
  async deliver(
    tx: Tx,
    tenantId: string,
    endpointId: string,
    event: string,
    data: Record<string, unknown>,
  ): Promise<string> {
    const id = randomUUID();
    const payload = {
      id,
      type: event,
      createdAt: new Date().toISOString(),
      companyId: tenantId,
      data,
    };
    await tx.query(
      `INSERT INTO webhook_deliveries (id, tenant_id, endpoint_id, event, payload) VALUES ($1, $2, $3, $4, $5)`,
      [id, tenantId, endpointId, event, JSON.stringify(payload)],
    );
    await tx.query(
      `INSERT INTO outbox_events (tenant_id, event_type, aggregate_type, aggregate_id, payload)
       VALUES ($1, 'webhook.deliver', 'webhook_delivery', $2, $3)`,
      [tenantId, id, JSON.stringify({ deliveryId: id })],
    );
    return id;
  }
}
