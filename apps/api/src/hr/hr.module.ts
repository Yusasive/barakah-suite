import { Module } from '@nestjs/common';
import { ReportsModule } from '../reports/reports.module.js';
import { WorkflowModule } from '../workflow/workflow.module.js';
import { HrController } from './hr.controller.js';
import { HrReportsService } from './hr-reports.service.js';
import { HrReminderJobs } from './hr-reminders.jobs.js';
import { HrService } from './hr.service.js';
import { PerformanceService } from './performance.service.js';
import { RecruitmentService } from './recruitment.service.js';
import { SelfService } from './self.service.js';
import {
  PerformanceController,
  PublicCareersController,
  RecruitmentController,
  SelfController,
} from './talent.controller.js';

@Module({
  imports: [ReportsModule, WorkflowModule],
  controllers: [
    HrController,
    SelfController,
    RecruitmentController,
    PublicCareersController,
    PerformanceController,
  ],
  providers: [
    HrService,
    HrReportsService,
    SelfService,
    RecruitmentService,
    PerformanceService,
    HrReminderJobs,
  ],
  exports: [HrService, HrReportsService, HrReminderJobs],
})
export class HrModule {}
