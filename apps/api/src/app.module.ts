import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ReportsModule } from './reports/reports.module.js';
import { AccountingModule } from './accounting/accounting.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { HrModule } from './hr/hr.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { PayrollModule } from './payroll/payroll.module.js';
import { CrmModule } from './crm/crm.module.js';
import { AssetsModule } from './assets/assets.module.js';
import { ProjectsModule } from './projects/projects.module.js';
import { AmanahModule } from './amanah/amanah.module.js';
import { FundingModule } from './funding/funding.module.js';
import { VendorModule } from './vendor/vendor.module.js';
import { IslamicModule } from './islamic/islamic.module.js';
import { EnterpriseModule } from './enterprise/enterprise.module.js';
import { ProcurementModule } from './procurement/procurement.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { AccessModule } from './access/access.module.js';
import { PermissionGuard } from './access/permission.guard.js';
import { AuditModule } from './audit/audit.module.js';
import { PrivacyModule } from './privacy/privacy.module.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { MailModule } from './auth/mail.module.js';
import { RequestContextMiddleware } from './common/request-context.middleware.js';
import { IpRateLimitGuard, PrincipalRateLimitGuard } from './security/rate-limit.guards.js';
import { RateLimiter } from './security/rate-limiter.js';
import { RequireJsonMiddleware } from './security/http.js';
import { ProblemFilter } from './common/problem.js';
import { ConfigModule } from './config/config.module.js';
import { LedgerModule } from './core/ledger/ledger.module.js';
import { BillingModule } from './billing/billing.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OrgModule } from './org/org.module.js';
import { WorkflowModule } from './workflow/workflow.module.js';
import { EnquiriesModule } from './enquiries/enquiries.module.js';
import { PlatformModule } from './platform/admin/platform.module.js';
import { AttachmentsModule } from './attachments/attachments.module.js';
import { DbModule } from './db/db.module.js';
import { HealthController } from './health/health.controller.js';

import { DeveloperModule } from './developer/developer.module.js';
import { WebhooksCoreModule } from './developer/webhooks-core.module.js';
import { MonitoringModule } from './monitoring/monitoring.module.js';
import { PartnersModule } from './partners/partners.module.js';
import { ProfessionalServicesModule } from './professional-services/professional-services.module.js';
@Module({
  imports: [
    ConfigModule,
    DbModule,
    MailModule,
    AccessModule,
    AuditModule,
    PrivacyModule,
    LedgerModule,
    AuthModule,
    OrgModule,
    WorkflowModule,
    NotificationsModule,
    BillingModule,
    ReportsModule,
    AccountingModule,
    InventoryModule,
    HrModule,
    JobsModule,
    PayrollModule,
    CrmModule,
    AssetsModule,
    ProjectsModule,
    AmanahModule,
    FundingModule,
    VendorModule,
    IslamicModule,
    EnterpriseModule,
    ProcurementModule,
    DashboardModule,
    AttachmentsModule,
    EnquiriesModule,
    PlatformModule,
    WebhooksCoreModule,
    MonitoringModule,
    DeveloperModule,
    PartnersModule,
    ProfessionalServicesModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: ProblemFilter },
    RateLimiter,
    { provide: APP_GUARD, useClass: IpRateLimitGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_GUARD, useClass: PrincipalRateLimitGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware, RequireJsonMiddleware).forRoutes('*');
  }
}
