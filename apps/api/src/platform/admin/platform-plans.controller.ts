import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../../common/public.decorator.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';
import { PlatformPlansService } from './platform-plans.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need } from './staff-permissions.js';

const uuid = new ParseUUIDPipe();
const tierSchema = z.enum(['free', 'starter', 'growth', 'enterprise', 'foundation']);
const koboString = z.string().regex(/^\d+$/, 'Must be a whole number in kobo');

const createPlanSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .regex(/^[a-z0-9-]+$/, 'Key must contain only lowercase letters, numbers, and hyphens'),
    name: z.string().trim().min(2).max(100),
    tier: tierSchema,
    description: z.string().trim().max(300).nullable().optional(),
    userLimit: z.number().int().positive().max(100_000).nullable(),
    modules: z.array(z.string().trim().min(1)).default([]),
    features: z.record(z.boolean()).default({}),
    monthlyPrice: koboString,
    yearlyPrice: koboString,
    partnerMonthlyPrice: koboString.optional(),
    partnerYearlyPrice: koboString.optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(9999).optional(),
  })
  .strict();

const updatePlanSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    tier: tierSchema.optional(),
    description: z.string().trim().max(300).nullable().optional(),
    userLimit: z.number().int().positive().max(100_000).nullable().optional(),
    modules: z.array(z.string().trim().min(1)).optional(),
    features: z.record(z.boolean()).optional(),
    monthlyPrice: koboString.optional(),
    yearlyPrice: koboString.optional(),
    partnerMonthlyPrice: koboString.optional(),
    partnerYearlyPrice: koboString.optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(9999).optional(),
  })
  .strict();

@Public()
@UseGuards(PlatformGuard)
@Controller('admin/plans')
export class PlatformPlansController {
  constructor(@Inject(PlatformPlansService) private readonly plans: PlatformPlansService) {}

  @Get()
  list(@Req() req: StaffRequest) {
    need(req.staff!, 'plans:manage');
    return this.plans.listPlans();
  }

  @Post()
  create(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createPlanSchema)) body: z.infer<typeof createPlanSchema>,
  ) {
    need(req.staff!, 'plans:manage');
    return this.plans.createPlan({ id: req.staff!.id, name: req.staff!.name }, body, req.ip);
  }

  @Patch(':id')
  update(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePlanSchema)) body: z.infer<typeof updatePlanSchema>,
  ) {
    need(req.staff!, 'plans:manage');
    return this.plans.updatePlan({ id: req.staff!.id, name: req.staff!.name }, id, body, req.ip);
  }
}
