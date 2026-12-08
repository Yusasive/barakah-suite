import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { TenantMember } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { ProfessionalServicesService } from './professional-services.service.js';

const uuid = new ParseUUIDPipe();

const createRequestSchema = z
  .object({
    professionalType: z.enum(['accountant', 'lawyer']),
    contactName: z.string().trim().min(2).max(140),
    contactEmail: z.string().trim().email().max(160),
    contactPhone: z.string().trim().min(6).max(40),
    location: z.string().trim().min(2).max(140),
    serviceType: z.string().trim().min(2).max(160),
    description: z.string().trim().min(10).max(2000),
    preferredProfessionalId: z.string().uuid().optional(),
  })
  .strict();

@Controller('professional-services')
@TenantMember()
export class ProfessionalServicesController {
  constructor(
    @Inject(ProfessionalServicesService) private readonly svc: ProfessionalServicesService,
  ) {}

  @Get('requests')
  list() {
    return this.svc.listForTenant(actor().tenantId);
  }

  @Post('requests')
  create(
    @Body(new ZodValidationPipe(createRequestSchema)) body: z.infer<typeof createRequestSchema>,
  ) {
    const a = actor();
    return this.svc.createRequest(a.tenantId, a.userId, body);
  }

  @Post('requests/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id', uuid) id: string) {
    return this.svc.cancelRequest(actor().tenantId, id);
  }
}
