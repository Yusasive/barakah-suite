import { Module } from '@nestjs/common';
import { PostingEngine } from './posting.engine.js';

@Module({ providers: [PostingEngine], exports: [PostingEngine] })
export class LedgerModule {}
