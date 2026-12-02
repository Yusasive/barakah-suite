import { Body, Controller, Delete, Get, Inject, Param, Post } from '@nestjs/common';
import { kycCriterionSchema, recordInactiveWeekSchema, submitKycSchema } from '@barakah/contracts';
import { RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { actor } from '../org/org.guards.js';
import { AmanahService } from './amanah.service.js';

@Controller('amanah')
export class AmanahController {
  constructor(@Inject(AmanahService) private readonly amanah: AmanahService) {}

  @Get('summary')
  @RequirePermission('funding:readiness:read')
  async summary() {
    return this.amanah.getSummary(actor().tenantId);
  }

  @Post('recalculate')
  @RequirePermission('funding:readiness:read')
  async recalculate() {
    return this.amanah.recalculate(actor().tenantId);
  }

  @Get('kyc')
  @RequirePermission('funding:readiness:read')
  async listKyc() {
    return { items: await this.amanah.listKyc(actor().tenantId) };
  }

  @Post('kyc/:criterion')
  @RequirePermission('org:settings:edit')
  async submitKyc(@Param('criterion') rawCriterion: string, @Body() body: unknown) {
    const criterion = kycCriterionSchema.safeParse(rawCriterion);
    if (!criterion.success) {
      throw new DomainError('VALIDATION_ERROR', 400, 'Unknown KYC verification criterion.');
    }
    const parsed = submitKycSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid KYC payload.',
      );
    }
    const who = actor();
    return {
      items: await this.amanah.submitKyc(who.tenantId, who.userId, criterion.data, parsed.data),
    };
  }

  @Post('inactive-weeks')
  @RequirePermission('org:settings:edit')
  async addInactiveWeek(@Body() body: unknown) {
    const parsed = recordInactiveWeekSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new DomainError(
        'VALIDATION_ERROR',
        400,
        parsed.error.issues[0]?.message ?? 'Invalid inactive week.',
      );
    }
    const who = actor();
    return this.amanah.addInactiveWeek(who.tenantId, who.userId, parsed.data);
  }

  @Delete('inactive-weeks/:id')
  @RequirePermission('org:settings:edit')
  async deleteInactiveWeek(@Param('id') id: string) {
    await this.amanah.deleteInactiveWeek(actor().tenantId, id);
    return { ok: true };
  }
}
