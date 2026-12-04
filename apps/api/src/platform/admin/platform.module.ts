import { Module, forwardRef } from '@nestjs/common';
import { AmanahModule } from '../../amanah/amanah.module.js';
import { AuthModule } from '../../auth/auth.module.js';
import { BillingModule } from '../../billing/billing.module.js';
import { FundingModule } from '../../funding/funding.module.js';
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
import { PlatformFundingController } from './platform-funding.controller.js';
import { PlatformKycVendorController } from './platform-kyc-vendor.controller.js';
import { PlatformOverviewService } from './platform-overview.service.js';
import { PlatformPlansController } from './platform-plans.controller.js';
import { PlatformPlansService } from './platform-plans.service.js';
import { PlatformTokenService } from './platform-token.service.js';
import { PlatformBulkController } from './platform-bulk.controller.js';
import { PlatformBulkService } from './platform-bulk.service.js';
import { PlatformCompaniesController } from './platform-companies.controller.js';
import { PlatformCompaniesService } from './platform-companies.service.js';
import { PlatformController } from './platform.controller.js';
import { PlatformGuard } from './platform.guard.js';

@Module({
  imports: [
    AmanahModule,
    AuthModule,
    BillingModule,
    forwardRef(() => FundingModule),
    NotificationsModule,
    OrgModule,
  ],
  controllers: [
    PlatformController,
    PlatformCompaniesController,
    PlatformActionsController,
    PlatformApprovalsController,
    PlatformBulkController,
    PlatformKycVendorController,
    PlatformPlansController,
    PlatformFundingController,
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
    PlatformPlansService,
    PlatformTokenService,
    PlatformAuthService,
    PlatformGuard,
  ],
  exports: [PlatformDbService, PlatformAuditService],
})
export class PlatformModule {}
