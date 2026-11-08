import { Module } from '@nestjs/common';
import { LedgerModule } from '../core/ledger/ledger.module.js';
import { AccountingController } from './accounting.controller.js';
import { ContactsService } from './contacts.service.js';
import { SalesService } from './sales.service.js';

@Module({
  imports: [LedgerModule],
  controllers: [AccountingController],
  providers: [ContactsService, SalesService],
  exports: [ContactsService, SalesService],
})
export class AccountingModule {}
