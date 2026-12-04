import { Module } from '@nestjs/common';
import { AmanahController } from './amanah.controller.js';
import { AmanahService } from './amanah.service.js';
import { FundingController } from './funding.controller.js';
import { FundingService } from './funding.service.js';

@Module({
  controllers: [AmanahController, FundingController],
  providers: [AmanahService, FundingService],
  exports: [AmanahService, FundingService],
})
export class AmanahModule {}
