import { Module } from '@nestjs/common';
import { AmanahController } from './amanah.controller.js';
import { AmanahService } from './amanah.service.js';

@Module({
  controllers: [AmanahController],
  providers: [AmanahService],
  exports: [AmanahService],
})
export class AmanahModule {}
