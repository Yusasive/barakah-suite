import { Module } from '@nestjs/common';
import { LedgerModule } from '../core/ledger/ledger.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { WorkflowModule } from '../workflow/workflow.module.js';
import { PayrollController } from './payroll.controller.js';
import { PayrollReportsService } from './payroll-reports.service.js';
import { PayrollService } from './payroll.service.js';

@Module({
  imports: [LedgerModule, ReportsModule, WorkflowModule],
  controllers: [PayrollController],
  providers: [PayrollService, PayrollReportsService],
  exports: [PayrollService],
})
export class PayrollModule {}
