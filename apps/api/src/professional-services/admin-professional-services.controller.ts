import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../common/public.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PlatformGuard, type StaffRequest } from '../platform/admin/platform.guard.js';
import { need } from '../platform/admin/staff-permissions.js';
import {
  type ProfessionalRole,
  ProfessionalServicesService,
  type RequestStatus,
} from './professional-services.service.js';

const uuid = new ParseUUIDPipe();

const createProfessionalSchema = z
  .object({
    roleType: z.enum(['accountant', 'lawyer']),
    fullName: z.string().trim().min(2).max(140),
    firmName: z.string().trim().max(160).optional(),
    email: z.string().trim().email().max(160),
    phone: z.string().trim().max(40).optional(),
    location: z.string().trim().max(140).optional(),
    qualifications: z.string().trim().max(240).optional(),
    specialisations: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    bio: z.string().trim().max(1000).optional(),
    isVerified: z.boolean().optional(),
  })
  .strict();

const updateProfessionalSchema = createProfessionalSchema
  .omit({ roleType: true, email: true })
  .extend({ isActive: z.boolean().optional() })
  .partial()
  .strict();

const assignSchema = z
  .object({
    professionalId: z.string().uuid(),
    adminNotes: z.string().trim().max(1000).optional(),
  })
  .strict();

const statusSchema = z
  .object({
    status: z.enum(['pending', 'assigned', 'in_progress', 'completed', 'cancelled']),
    adminNotes: z.string().trim().max(1000).optional(),
  })
  .strict();

@Public()
@UseGuards(PlatformGuard)
@Controller('admin/professional-services')
export class AdminProfessionalServicesController {
  constructor(
    @Inject(ProfessionalServicesService) private readonly svc: ProfessionalServicesService,
  ) {}

  @Get('requests')
  listRequests(
    @Req() req: StaffRequest,
    @Query('professionalType') professionalType?: ProfessionalRole,
    @Query('status') status?: RequestStatus,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    need(req.staff!, 'companies:read');
    return this.svc.adminListRequests({ professionalType, status, from, to });
  }

  @Post('requests/:id/assign')
  @HttpCode(200)
  assign(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(assignSchema)) body: z.infer<typeof assignSchema>,
  ) {
    need(req.staff!, 'companies:read');
    return this.svc.adminAssignProfessional(req.staff!, id, body, req.ip);
  }

  @Patch('requests/:id/status')
  updateStatus(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(statusSchema)) body: z.infer<typeof statusSchema>,
  ) {
    need(req.staff!, 'companies:read');
    return this.svc.adminUpdateStatus(req.staff!, id, body, req.ip);
  }

  @Get('professionals')
  listProfessionals(@Req() req: StaffRequest, @Query('roleType') roleType?: ProfessionalRole) {
    need(req.staff!, 'companies:read');
    return this.svc.adminListProfessionals(roleType);
  }

  @Post('professionals')
  createProfessional(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createProfessionalSchema))
    body: z.infer<typeof createProfessionalSchema>,
  ) {
    need(req.staff!, 'companies:read');
    return this.svc.adminCreateProfessional(req.staff!, body, req.ip);
  }

  @Patch('professionals/:id')
  updateProfessional(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateProfessionalSchema))
    body: z.infer<typeof updateProfessionalSchema>,
  ) {
    need(req.staff!, 'companies:read');
    return this.svc.adminUpdateProfessional(req.staff!, id, body, req.ip);
  }
}
