import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.js';
import { BillingModule } from '../../billing/billing.module.js';
import { NotificationsModule } from '../../notifications/notifications.module.js';
import { OrgModule } from '../../org/org.module.js';
import { CompanyOperations } from './company-operations.js';
import {
  PlatformActionsController,
  PlatformApprovalsController,
} from './platform-actions.controller.js';
import { PlatformActionsService } from './platform-actions.service.js';
import { PlatformApprovalsService } from './platform-approvals.service.js';
import { PlatformAuthService } from './platform-auth.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformDirectoryService } from './platform-directory.service.js';
import { PlatformDbService } from './platform-db.service.js';
import { PlatformOverviewService } from './platform-overview.service.js';
import { PlatformTokenService } from './platform-token.service.js';
import { PlatformBulkController } from './platform-bulk.controller.js';
import { PlatformBulkService } from './platform-bulk.service.js';
import { PlatformCompaniesController } from './platform-companies.controller.js';
import { PlatformCompaniesService } from './platform-companies.service.js';
import { PlatformController } from './platform.controller.js';
import { PlatformGuard } from './platform.guard.js';

@Module({
  imports: [AuthModule, BillingModule, NotificationsModule, OrgModule],
  controllers: [
    PlatformController,
    PlatformCompaniesController,
    PlatformActionsController,
    PlatformApprovalsController,
    PlatformBulkController,
  ],
  providers: [
    PlatformDbService,
    PlatformAuditService,
    PlatformDirectoryService,
    PlatformCompaniesService,
    CompanyOperations,
    PlatformActionsService,
    PlatformApprovalsService,
    PlatformBulkService,
    PlatformOverviewService,
    PlatformTokenService,
    PlatformAuthService,
    PlatformGuard,
  ],
})
export class PlatformModule {}
