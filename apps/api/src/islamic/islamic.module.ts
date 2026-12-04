import { Module } from '@nestjs/common';
import { LedgerModule } from '../core/ledger/ledger.module.js';
import { IslamicController } from './islamic.controller.js';
import { IslamicExtensionsService } from './islamic-extensions.service.js';
import { IslamicService } from './islamic.service.js';

@Module({
  imports: [LedgerModule],
  controllers: [IslamicController],
  providers: [IslamicService, IslamicExtensionsService],
  exports: [IslamicService, IslamicExtensionsService],
})
export class IslamicModule {}
