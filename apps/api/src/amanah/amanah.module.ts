import { Module } from '@nestjs/common';
import { AmanahController } from './amanah.controller.js';
import { AmanahService } from './amanah.service.js';
import { FundingController } from './funding.controller.js';
import { FundingService } from './funding.service.js';
import { InvestmentsController } from './investments.controller.js';
import { InvestmentsService } from './investments.service.js';

@Module({
  controllers: [AmanahController, FundingController, InvestmentsController],
  providers: [AmanahService, FundingService, InvestmentsService],
  exports: [AmanahService, FundingService, InvestmentsService],
})
export class AmanahModule {}
