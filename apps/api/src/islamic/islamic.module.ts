import { Module } from '@nestjs/common';
import { LedgerModule } from '../core/ledger/ledger.module.js';
import { FoundationController } from './foundation.controller.js';
import { FoundationService } from './foundation.service.js';
import { IslamicController } from './islamic.controller.js';
import { IslamicExtensionsService } from './islamic-extensions.service.js';
import { IslamicService } from './islamic.service.js';
import { PublicAppealsController } from './public-appeals.controller.js';

@Module({
  imports: [LedgerModule],
  controllers: [IslamicController, FoundationController, PublicAppealsController],
  providers: [IslamicService, IslamicExtensionsService, FoundationService],
  exports: [IslamicService, IslamicExtensionsService],
})
export class IslamicModule {}
