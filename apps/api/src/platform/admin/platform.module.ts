import { Module } from '@nestjs/common';
import { AmanahModule } from '../../amanah/amanah.module.js';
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
import { PlatformFundingController } from './platform-funding.controller.js';
import { PlatformFundingService } from './platform-funding.service.js';
import { PlatformInvestmentsController } from './platform-investments.controller.js';
import { PlatformInvestmentsService } from './platform-investments.service.js';
import { PlatformKycVendorController } from './platform-kyc-vendor.controller.js';
import { PlatformOpsController } from './platform-ops.controller.js';
import { PlatformOpsService } from './platform-ops.service.js';
import { PlatformParityController } from './platform-parity.controller.js';
import { PlatformParityService } from './platform-parity.service.js';
import { PlatformOverviewService } from './platform-overview.service.js';
import { PlatformTokenService } from './platform-token.service.js';
import { PlatformBulkController } from './platform-bulk.controller.js';
import { PlatformBulkService } from './platform-bulk.service.js';
import { PlatformCompaniesController } from './platform-companies.controller.js';
import { PlatformCompaniesService } from './platform-companies.service.js';
import { PlatformController } from './platform.controller.js';
import { PlatformGuard } from './platform.guard.js';

@Module({
  imports: [AmanahModule, AuthModule, BillingModule, NotificationsModule, OrgModule],
  controllers: [
    PlatformController,
    PlatformCompaniesController,
    PlatformActionsController,
    PlatformApprovalsController,
    PlatformBulkController,
    PlatformKycVendorController,
    PlatformFundingController,
    PlatformInvestmentsController,
    PlatformOpsController,
    PlatformParityController,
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
    PlatformFundingService,
    PlatformInvestmentsService,
    PlatformOpsService,
    PlatformParityService,
  ],
})
export class PlatformModule {}
