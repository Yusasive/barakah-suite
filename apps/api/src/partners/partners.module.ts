import { Inject, Module, OnModuleInit } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module.js';
import { BillingService } from '../billing/billing.service.js';
import { PlatformModule } from '../platform/admin/platform.module.js';
import { AdminPartnersController } from './admin-partners.controller.js';
import { AdminPartnersService } from './admin-partners.service.js';
import { PartnerAuthService } from './partner-auth.service.js';
import { PartnerCommissionService } from './partner-commission.service.js';
import { PartnerGuard } from './partner.guard.js';
import { PartnerPortalController } from './partner-portal.controller.js';
import { PartnerPortalService } from './partner-portal.service.js';
import { PartnerTokenService } from './partner-token.service.js';

@Module({
  imports: [PlatformModule, BillingModule],
  controllers: [PartnerPortalController, AdminPartnersController],
  providers: [
    PartnerTokenService,
    PartnerGuard,
    PartnerCommissionService,
    PartnerAuthService,
    PartnerPortalService,
    AdminPartnersService,
  ],
  exports: [PartnerCommissionService],
})
export class PartnersModule implements OnModuleInit {
  constructor(
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(PartnerCommissionService) private readonly commissions: PartnerCommissionService,
  ) {}

  onModuleInit(): void {
    this.billing.registerPaymentListener((ev) => this.commissions.accrueFromPayment(ev));
  }
}
