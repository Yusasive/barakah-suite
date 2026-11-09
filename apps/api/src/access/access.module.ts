import { Global, Module } from '@nestjs/common';
import { AccessController } from './access.controller.js';
import { AccessService } from './access.service.js';
import { CatalogueSyncService } from './catalogue-sync.service.js';
import { EntitlementsService } from './entitlements.service.js';
import { PermissionGuard } from './permission.guard.js';

@Global()
@Module({
  controllers: [AccessController],
  providers: [AccessService, EntitlementsService, CatalogueSyncService, PermissionGuard],
  exports: [AccessService, EntitlementsService, CatalogueSyncService, PermissionGuard],
})
export class AccessModule {}
