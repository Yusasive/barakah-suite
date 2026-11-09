import { Module } from '@nestjs/common';
import { ExportService } from './export.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportOutput, ReportsService } from './reports.service.js';

@Module({
  controllers: [ReportsController],
  providers: [ReportsService, ExportService, ReportOutput],
  exports: [ReportsService, ExportService, ReportOutput],
})
export class ReportsModule {}
