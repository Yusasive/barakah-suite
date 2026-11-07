import { Module } from '@nestjs/common';
import { PostingEngine } from './posting.engine.js';

/** The ledger. Other modules (accounting, inventory, payroll, Islamic finance) post through PostingEngine only. */
@Module({ providers: [PostingEngine], exports: [PostingEngine] })
export class LedgerModule {}
