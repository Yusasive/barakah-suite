import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { AssetsModule } from '../assets/assets.module.js';
import { CrmModule } from '../crm/crm.module.js';
import { HrModule } from '../hr/hr.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { DashboardController } from './dashboard.controller.js';

@Module({
  imports: [
    AccountingModule,
    ReportsModule,
    CrmModule,
    InventoryModule,
    HrModule,
    AssetsModule,
    ProjectsModule,
  ],
  controllers: [DashboardController],
})
export class DashboardModule {}
