import { Module, forwardRef } from '@nestjs/common';
import { AmanahModule } from '../amanah/amanah.module.js';
import { PlatformModule } from '../platform/admin/platform.module.js';
import { FundingController } from './funding.controller.js';
import { FundingService } from './funding.service.js';

@Module({
  imports: [AmanahModule, forwardRef(() => PlatformModule)],
  controllers: [FundingController],
  providers: [FundingService],
  exports: [FundingService],
})
export class FundingModule {}
