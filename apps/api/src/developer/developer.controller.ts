import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { AllowWhenReadOnly, RequirePermission } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { DeveloperService } from './developer.service.js';
import { EVENT_KEYS, SCOPE_KEYS } from './scopes.js';

const uuid = new ParseUUIDPipe();
const keySchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z.array(z.enum(SCOPE_KEYS)).min(1),
  })
  .strict();
const endpointSchema = z
  .object({
    url: z.string().trim().max(500),
    description: z.string().trim().max(200).optional(),
    events: z.array(z.enum(EVENT_KEYS)).min(1),
  })
  .strict();
const endpointPatch = z
  .object({
    url: z.string().trim().max(500).optional(),
    description: z.string().trim().max(200).nullable().optional(),
    events: z.array(z.enum(EVENT_KEYS)).min(1).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

/** API keys and webhooks, in the company's settings (FEAT-05). Only those who can change settings manage them. */
@Controller('org/developer')
export class DeveloperController {
  constructor(@Inject(DeveloperService) private readonly dev: DeveloperService) {}

  @Get()
  @RequirePermission('org:settings:edit')
  overview() {
    return this.dev.overview();
  }

  @Post('keys')
  @RequirePermission('org:settings:edit')
  createKey(@Body(new ZodValidationPipe(keySchema)) b: z.infer<typeof keySchema>) {
    return this.dev.createKey(b);
  }

  @Post('keys/:id/revoke')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  @AllowWhenReadOnly()
  async revokeKey(@Param('id', uuid) id: string) {
    await this.dev.revokeKey(id);
  }

  @Post('webhooks')
  @RequirePermission('org:settings:edit')
  createEndpoint(@Body(new ZodValidationPipe(endpointSchema)) b: z.infer<typeof endpointSchema>) {
    return this.dev.createEndpoint(b);
  }

  @Patch('webhooks/:id')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  @AllowWhenReadOnly()
  async updateEndpoint(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(endpointPatch)) b: z.infer<typeof endpointPatch>,
  ) {
    await this.dev.updateEndpoint(id, b);
  }

  @Delete('webhooks/:id')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  @AllowWhenReadOnly()
  async deleteEndpoint(@Param('id', uuid) id: string) {
    await this.dev.deleteEndpoint(id);
  }

  @Post('webhooks/:id/rotate-secret')
  @HttpCode(200)
  @RequirePermission('org:settings:edit')
  rotateSecret(@Param('id', uuid) id: string) {
    return this.dev.rotateSecret(id);
  }

  @Post('webhooks/:id/test')
  @HttpCode(200)
  @RequirePermission('org:settings:edit')
  sendTest(@Param('id', uuid) id: string) {
    return this.dev.sendTest(id);
  }

  @Get('webhooks/:id/deliveries')
  @RequirePermission('org:settings:edit')
  deliveries(@Param('id', uuid) id: string) {
    return this.dev.deliveries(id);
  }

  @Post('deliveries/:id/resend')
  @HttpCode(200)
  @RequirePermission('org:settings:edit')
  resend(@Param('id', uuid) id: string) {
    return this.dev.resend(id);
  }
}
