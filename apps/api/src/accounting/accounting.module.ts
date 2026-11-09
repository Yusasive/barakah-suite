import { Module } from '@nestjs/common';
import { LedgerModule } from '../core/ledger/ledger.module.js';
import { AccountingController } from './accounting.controller.js';
import { PurchasesController } from './purchases.controller.js';
import { PurchasesService } from './purchases.service.js';
import { RequisitionsService } from './requisitions.service.js';
import { FulfilmentController } from './fulfilment.controller.js';
import { QuickSaleService } from './quick-sale.service.js';
import { WaybillsService } from './waybills.service.js';
import { ContactsService } from './contacts.service.js';
import { SalesService } from './sales.service.js';

@Module({
  imports: [LedgerModule],
  controllers: [AccountingController, PurchasesController, FulfilmentController],
  providers: [
    ContactsService,
    SalesService,
    PurchasesService,
    RequisitionsService,
    QuickSaleService,
    WaybillsService,
  ],
  exports: [ContactsService, SalesService, PurchasesService, RequisitionsService],
})
export class AccountingModule {}
