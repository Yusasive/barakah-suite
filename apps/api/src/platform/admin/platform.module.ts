import { FoundationListingService } from './foundation-listing.service.js';
import { Inject, Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { AmanahModule } from '../../amanah/amanah.module.js';
import { AttachmentsModule } from '../../attachments/attachments.module.js';
import { AuthModule } from '../../auth/auth.module.js';
import { BillingModule } from '../../billing/billing.module.js';
import { BillingService } from '../../billing/billing.service.js';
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
import { PlatformFundingService } from './platform-funding.service.js';
import { PlatformInvestmentsController } from './platform-investments.controller.js';
import { PlatformInvestmentsService } from './platform-investments.service.js';
import { PlatformKycVendorController } from './platform-kyc-vendor.controller.js';
import { PlatformOpsController } from './platform-ops.controller.js';
import { PlatformOpsService } from './platform-ops.service.js';
import { PlatformParityController } from './platform-parity.controller.js';
import { PlatformParityService } from './platform-parity.service.js';
import { PlatformMonitoringController } from './platform-monitoring.controller.js';
import { PlatformMonitoringService } from './platform-monitoring.service.js';
import { PlatformAnalyticsService } from './platform-analytics.service.js';
import { PlatformOverviewService } from './platform-overview.service.js';
import { PlatformPlansController } from './platform-plans.controller.js';
import { PlatformPlansService } from './platform-plans.service.js';
import { PlatformTokenService } from './platform-token.service.js';
import { PlatformBulkController } from './platform-bulk.controller.js';
import { PlatformBulkService } from './platform-bulk.service.js';
import { PlatformCompaniesController } from './platform-companies.controller.js';
import { PlatformCompaniesService } from './platform-companies.service.js';
import { PlatformController } from './platform.controller.js';
import { FundingTermsController } from './funding-terms.controller.js';
import { FundingTermsService } from './funding-terms.service.js';
import { PlatformGuard } from './platform.guard.js';
import { PlatformStaffPerformanceController } from './platform-staff-performance.controller.js';
import { PlatformStaffPerformanceService } from './platform-staff-performance.service.js';

@Module({
  imports: [
    AmanahModule,
    AttachmentsModule,
    AuthModule,
    BillingModule,
    forwardRef(() => FundingModule),
    NotificationsModule,
    OrgModule,
  ],
  controllers: [
    PlatformMonitoringController,
    PlatformController,
    PlatformCompaniesController,
    PlatformActionsController,
    PlatformApprovalsController,
    PlatformBulkController,
    PlatformKycVendorController,
    PlatformPlansController,
    PlatformFundingController,
    PlatformInvestmentsController,
    PlatformOpsController,
    PlatformParityController,
    PlatformStaffPerformanceController,
    FundingTermsController,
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
    PlatformMonitoringService,
    PlatformAnalyticsService,
    PlatformPlansService,
    PlatformTokenService,
    PlatformAuthService,
    PlatformGuard,
    PlatformFundingService,
    PlatformInvestmentsService,
    PlatformOpsService,
    PlatformParityService,
    PlatformStaffPerformanceService,
    FundingTermsService,
    FoundationListingService,
  ],
  exports: [
    PlatformDbService,
    PlatformAuditService,
    PlatformGuard,
    PlatformTokenService,
    PlatformAuthService,
  ],
})
export class PlatformModule implements OnModuleInit {
  constructor(
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(PlatformStaffPerformanceService)
    private readonly staffPerf: PlatformStaffPerformanceService,
  ) {}

  onModuleInit(): void {
    this.billing.registerPaymentListener((ev) => this.staffPerf.accrueFromPayment(ev));
  }
}
