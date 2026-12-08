import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PlatformModule } from '../platform/admin/platform.module.js';
import { AdminProfessionalServicesController } from './admin-professional-services.controller.js';
import { ProfessionalServicesController } from './professional-services.controller.js';
import { ProfessionalServicesService } from './professional-services.service.js';

@Module({
  imports: [PlatformModule, NotificationsModule],
  controllers: [ProfessionalServicesController, AdminProfessionalServicesController],
  providers: [ProfessionalServicesService],
  exports: [ProfessionalServicesService],
})
export class ProfessionalServicesModule {}
