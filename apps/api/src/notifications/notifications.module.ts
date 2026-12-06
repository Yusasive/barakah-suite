import { Global, Module } from '@nestjs/common';
import { NotificationHandlers } from './handlers.js';
import { EmailDispatcher, EmailQueueService, MailService } from './email.service.js';
import { JobsRunner } from './jobs.runner.js';
import { EmailLogController, NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { OutboxPublisher } from './outbox.publisher.js';
import { WorkerDbService } from './worker-db.service.js';
import { HealthCheck } from './health-check.js';

@Global()
@Module({
  controllers: [NotificationsController, EmailLogController],
  providers: [
    WorkerDbService,
    MailService,
    EmailQueueService,
    EmailDispatcher,
    NotificationsService,
    NotificationHandlers,
    OutboxPublisher,
    JobsRunner,
    HealthCheck,
  ],
  exports: [
    HealthCheck,
    MailService,
    NotificationsService,
    OutboxPublisher,
    EmailDispatcher,
    JobsRunner,
    WorkerDbService,
  ],
})
export class NotificationsModule {}
