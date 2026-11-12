import { Module } from '@nestjs/common';
import { PlatformAuthService } from './platform-auth.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformDirectoryService } from './platform-directory.service.js';
import { PlatformDbService } from './platform-db.service.js';
import { PlatformOverviewService } from './platform-overview.service.js';
import { PlatformTokenService } from './platform-token.service.js';
import { PlatformController } from './platform.controller.js';
import { PlatformGuard } from './platform.guard.js';

@Module({
  controllers: [PlatformController],
  providers: [
    PlatformDbService,
    PlatformAuditService,
    PlatformDirectoryService,
    PlatformOverviewService,
    PlatformTokenService,
    PlatformAuthService,
    PlatformGuard,
  ],
})
export class PlatformModule {}
