import { Module } from '@nestjs/common';
import { OrgController } from './org.controller.js';
import { OrgService } from './org.service.js';
import { SupportController } from './support.controller.js';
import { SupportService } from './support.service.js';

@Module({
  controllers: [OrgController, SupportController],
  providers: [OrgService, SupportService],
  exports: [OrgService],
})
export class OrgModule {}
