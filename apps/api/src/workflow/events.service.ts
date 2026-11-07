import { Injectable } from '@nestjs/common';
import type { Tx } from '../db/db.service.js';
import { redact } from '../audit/redact.js';

export interface DomainEvent {
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload?: Record<string, unknown>;
}

/**
 * Domain events are written to the outbox in the same transaction as the change that caused them, so a notification can
 * never be sent for something that rolled back, or lost for something that committed (TRD 7.14). A worker publishes them.
 * The company is taken from the transaction's scope.
 */
@Injectable()
export class EventsService {
  async emit(tx: Tx, e: DomainEvent): Promise<void> {
    await tx.query(
      `INSERT INTO outbox_events (tenant_id, event_type, aggregate_type, aggregate_id, payload)
       VALUES (NULLIF(current_setting('app.tenant_id', true), '')::uuid, $1, $2, $3, $4)`,
      [e.type, e.aggregateType, e.aggregateId, JSON.stringify(redact(e.payload ?? {}))],
    );
  }
}
