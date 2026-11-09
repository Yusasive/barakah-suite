import { Module } from '@nestjs/common';
import { LedgerModule } from '../core/ledger/ledger.module.js';
import { AccountingController } from './accounting.controller.js';
import { PurchasesController } from './purchases.controller.js';
import { PurchasesService } from './purchases.service.js';
import { RequisitionsService } from './requisitions.service.js';
import { ContactsService } from './contacts.service.js';
import { SalesService } from './sales.service.js';

@Module({
  imports: [LedgerModule],
  controllers: [AccountingController, PurchasesController],
  providers: [ContactsService, SalesService, PurchasesService, RequisitionsService],
  exports: [ContactsService, SalesService, PurchasesService, RequisitionsService],
})
export class AccountingModule {}
