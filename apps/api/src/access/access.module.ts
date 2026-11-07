import { Global, Module } from '@nestjs/common';
import { AccessService } from './access.service.js';
import { CatalogueSyncService } from './catalogue-sync.service.js';
import { EntitlementsService } from './entitlements.service.js';
import { PermissionGuard } from './permission.guard.js';

@Global()
@Module({
  providers: [AccessService, EntitlementsService, CatalogueSyncService, PermissionGuard],
  exports: [AccessService, EntitlementsService, CatalogueSyncService, PermissionGuard],
})
export class AccessModule {}
