import { Global, Module } from '@nestjs/common';
import { EventsService } from './events.service.js';
import { WorkflowController } from './workflow.controller.js';
import { WorkflowService } from './workflow.service.js';

/** Global: every module with a document that needs approval (payroll, journals, leave) uses WorkflowService. */
@Global()
@Module({
  controllers: [WorkflowController],
  providers: [WorkflowService, EventsService],
  exports: [WorkflowService, EventsService],
})
export class WorkflowModule {}
