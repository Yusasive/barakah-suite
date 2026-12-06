import { Module } from '@nestjs/common';
import { LedgerModule } from '../core/ledger/ledger.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { AccountingController } from './accounting.controller.js';
import { AccountingExtrasController } from './accounting-extras.controller.js';
import { AccountingExtrasService } from './accounting-extras.service.js';
import { PurchasesController } from './purchases.controller.js';
import { PurchasesService } from './purchases.service.js';
import { RequisitionsService } from './requisitions.service.js';
import { StockService } from './stock.service.js';
import { ChartController } from './chart.controller.js';
import { ChartService } from './chart.service.js';
import { ExpensesController } from './expenses.controller.js';
import { ExpensesService } from './expenses.service.js';
import { FulfilmentController } from './fulfilment.controller.js';
import { InventoryWaybillsController } from './inventory-waybills.controller.js';
import { QuickSaleService } from './quick-sale.service.js';
import { WaybillsService } from './waybills.service.js';
import { DocumentsController, PublicDocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { BankingController } from './banking.controller.js';
import { BankingService } from './banking.service.js';
import { ContactsService } from './contacts.service.js';
import { ItemsService } from './items.service.js';
import { BillingModule } from '../billing/billing.module.js';
import { InvoicePaymentsService } from './invoice-payments.service.js';
import {
  InvoicePaymentsController,
  PublicInvoicePaymentsController,
} from './invoice-payments.controller.js';
import { ImportsController } from './imports.controller.js';
import { ImportsService } from './imports.service.js';
import { JournalsService } from './journals.service.js';
import { SalesService } from './sales.service.js';

import { PaymentMethodsController } from './payment-methods.controller.js';
import { PaymentMethodsService } from './payment-methods.service.js';
@Module({
  imports: [LedgerModule, ReportsModule, BillingModule, InventoryModule],
  controllers: [
    PaymentMethodsController,
    AccountingController,
    ImportsController,
    PurchasesController,
    ExpensesController,
    ChartController,
    FulfilmentController,
    InventoryWaybillsController,
    BankingController,
    DocumentsController,
    PublicDocumentsController,
    InvoicePaymentsController,
    PublicInvoicePaymentsController,
    AccountingExtrasController,
  ],
  providers: [
    PaymentMethodsService,
    ContactsService,
    ItemsService,
    InvoicePaymentsService,
    SalesService,
    PurchasesService,
    RequisitionsService,
    ExpensesService,
    ChartService,
    StockService,
    QuickSaleService,
    WaybillsService,
    BankingService,
    DocumentsService,
    JournalsService,
    ImportsService,
    AccountingExtrasService,
  ],
  exports: [
    PaymentMethodsService,
    ContactsService,
    SalesService,
    PurchasesService,
    RequisitionsService,
    BankingService,
  ],
})
export class AccountingModule {}
