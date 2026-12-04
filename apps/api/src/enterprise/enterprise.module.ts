import { Module } from '@nestjs/common';
import { BudgetingController } from './budgeting.controller.js';
import { BudgetingService } from './budgeting.service.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { QhseController } from './qhse.controller.js';
import { QhseService } from './qhse.service.js';

@Module({
  controllers: [DocumentsController, BudgetingController, QhseController],
  providers: [DocumentsService, BudgetingService, QhseService],
  exports: [DocumentsService, BudgetingService, QhseService],
})
export class EnterpriseModule {}
