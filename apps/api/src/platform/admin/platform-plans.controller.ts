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
import { DomainError } from '../../common/domain-error.js';
import { Public } from '../../common/public.decorator.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';
import { PlatformPlansService } from './platform-plans.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need } from './staff-permissions.js';

const uuid = new ParseUUIDPipe();
const tierSchema = z.enum(['free', 'starter', 'growth', 'enterprise', 'foundation']);
const koboAmount = z.union([
  z.string().regex(/^\d+$/, 'Must be a whole number in kobo'),
  z
    .number()
    .int()
    .min(0)
    .transform((n) => String(n)),
]);

const createPlanSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .regex(/^[a-z0-9-]+$/, 'Key must contain only lowercase letters, numbers, and hyphens'),
    name: z.string().trim().min(2).max(120),
    tier: tierSchema,
    description: z.string().trim().max(400).nullable().optional(),
    userLimit: z.number().int().positive().max(100_000).nullable().optional().default(null),
    modules: z.array(z.string().trim().min(1)).default([]),
    features: z.record(z.string(), z.boolean()).default({}),
    monthlyPrice: koboAmount.optional(),
    yearlyPrice: koboAmount.optional(),
    partnerMonthlyPrice: koboAmount.optional(),
    partnerYearlyPrice: koboAmount.optional(),
    monthlyPriceKobo: koboAmount.optional(),
    yearlyPriceKobo: koboAmount.optional(),
    partnerMonthlyPriceKobo: koboAmount.optional(),
    partnerYearlyPriceKobo: koboAmount.optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(9999).optional(),
  })
  .strict();

const updatePlanSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    tier: tierSchema.optional(),
    description: z.string().trim().max(400).nullable().optional(),
    userLimit: z.number().int().positive().max(100_000).nullable().optional(),
    modules: z.array(z.string().trim().min(1)).optional(),
    features: z.record(z.string(), z.boolean()).optional(),
    monthlyPrice: koboAmount.optional(),
    yearlyPrice: koboAmount.optional(),
    partnerMonthlyPrice: koboAmount.optional(),
    partnerYearlyPrice: koboAmount.optional(),
    monthlyPriceKobo: koboAmount.optional(),
    yearlyPriceKobo: koboAmount.optional(),
    partnerMonthlyPriceKobo: koboAmount.optional(),
    partnerYearlyPriceKobo: koboAmount.optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(9999).optional(),
  })
  .strict();

const publishVersionSchema = z
  .object({
    monthlyPrice: koboAmount.optional(),
    yearlyPrice: koboAmount.optional(),
    partnerMonthlyPrice: koboAmount.optional(),
    partnerYearlyPrice: koboAmount.optional(),
    monthlyPriceKobo: koboAmount.optional(),
    yearlyPriceKobo: koboAmount.optional(),
    partnerMonthlyPriceKobo: koboAmount.optional(),
    partnerYearlyPriceKobo: koboAmount.optional(),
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
    const monthlyPrice = body.monthlyPrice ?? body.monthlyPriceKobo;
    const yearlyPrice = body.yearlyPrice ?? body.yearlyPriceKobo;
    if (monthlyPrice === undefined || yearlyPrice === undefined) {
      throw new DomainError('VALIDATION_ERROR', 400, 'monthlyPrice and yearlyPrice are required.');
    }
    return this.plans.createPlan(
      { id: req.staff!.id, name: req.staff!.name },
      {
        key: body.key,
        name: body.name,
        tier: body.tier,
        description: body.description,
        userLimit: body.userLimit ?? null,
        modules: body.modules,
        features: body.features,
        monthlyPrice,
        yearlyPrice,
        partnerMonthlyPrice: body.partnerMonthlyPrice ?? body.partnerMonthlyPriceKobo,
        partnerYearlyPrice: body.partnerYearlyPrice ?? body.partnerYearlyPriceKobo,
        isActive: body.isActive,
        sortOrder: body.sortOrder,
      },
      req.ip,
    );
  }

  @Patch(':id')
  update(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePlanSchema)) body: z.infer<typeof updatePlanSchema>,
  ) {
    need(req.staff!, 'plans:manage');
    return this.plans.updatePlan(
      { id: req.staff!.id, name: req.staff!.name },
      id,
      {
        name: body.name,
        tier: body.tier,
        description: body.description,
        userLimit: body.userLimit,
        modules: body.modules,
        features: body.features,
        monthlyPrice: body.monthlyPrice ?? body.monthlyPriceKobo,
        yearlyPrice: body.yearlyPrice ?? body.yearlyPriceKobo,
        partnerMonthlyPrice: body.partnerMonthlyPrice ?? body.partnerMonthlyPriceKobo,
        partnerYearlyPrice: body.partnerYearlyPrice ?? body.partnerYearlyPriceKobo,
        isActive: body.isActive,
        sortOrder: body.sortOrder,
      },
      req.ip,
    );
  }

  @Post(':id/versions')
  publishVersion(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(publishVersionSchema)) body: z.infer<typeof publishVersionSchema>,
  ) {
    need(req.staff!, 'plans:manage');
    const monthlyPrice = body.monthlyPrice ?? body.monthlyPriceKobo;
    const yearlyPrice = body.yearlyPrice ?? body.yearlyPriceKobo;
    if (monthlyPrice === undefined || yearlyPrice === undefined) {
      throw new DomainError('VALIDATION_ERROR', 400, 'monthlyPrice and yearlyPrice are required.');
    }
    return this.plans.updatePlan(
      { id: req.staff!.id, name: req.staff!.name },
      id,
      {
        monthlyPrice,
        yearlyPrice,
        partnerMonthlyPrice: body.partnerMonthlyPrice ?? body.partnerMonthlyPriceKobo,
        partnerYearlyPrice: body.partnerYearlyPrice ?? body.partnerYearlyPriceKobo,
      },
      req.ip,
    );
  }
}
