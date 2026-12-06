import { Global, Module } from '@nestjs/common';
import { WebhookDispatcher } from './webhook-dispatcher.js';
import { WebhookQueue } from './webhook-queue.js';

/** The webhook queue and sender, available everywhere so any module can announce an event (FEAT-05). */
@Global()
@Module({
  providers: [WebhookQueue, WebhookDispatcher],
  exports: [WebhookQueue, WebhookDispatcher],
})
export class WebhooksCoreModule {}
