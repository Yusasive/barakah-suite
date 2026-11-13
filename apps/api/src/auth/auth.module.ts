import { Module } from '@nestjs/common';
import { ProvisioningService } from '../platform/provisioning/provisioning.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { GoogleController } from './google.controller.js';
import { GoogleService } from './google.service.js';
import { MeController } from './me.controller.js';
import { TokenService } from './token.service.js';

@Module({
  controllers: [AuthController, GoogleController, MeController],
  providers: [AuthService, GoogleService, TokenService, ProvisioningService],
  exports: [AuthService, TokenService, ProvisioningService],
})
export class AuthModule {}
