import { Module } from '@nestjs/common';
import { ProvisioningService } from '../platform/provisioning/provisioning.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { EmailSender, LogEmailSender } from './email-sender.js';
import { MeController } from './me.controller.js';
import { TokenService } from './token.service.js';

@Module({
  controllers: [AuthController, MeController],
  providers: [
    AuthService,
    TokenService,
    ProvisioningService,
    { provide: EmailSender, useClass: LogEmailSender },
  ],
  exports: [AuthService, TokenService, ProvisioningService],
})
export class AuthModule {}
