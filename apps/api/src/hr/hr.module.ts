import { Module } from '@nestjs/common';
import { ReportsModule } from '../reports/reports.module.js';
import { WorkflowModule } from '../workflow/workflow.module.js';
import { HrController } from './hr.controller.js';
import { HrReportsService } from './hr-reports.service.js';
import { HrService } from './hr.service.js';

@Module({
  imports: [ReportsModule, WorkflowModule],
  controllers: [HrController],
  providers: [HrService, HrReportsService],
  exports: [HrService, HrReportsService],
})
export class HrModule {}
