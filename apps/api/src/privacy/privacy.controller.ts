import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Post,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  AllowWhenPaused,
  AllowWhenReadOnly,
  AllowWithoutTwoFactor,
  AuthenticatedOnly,
  RequirePermission,
} from '../access/require.decorators.js';
import { AuthService } from '../auth/auth.service.js';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { PrivacyService } from './privacy.service.js';

const deletionBody = z
  .object({
    confirm: z.string().trim().min(1).max(20),
    password: z.string().max(200).optional(),
    code: z.string().trim().max(20).optional(),
  })
  .strict();

function who() {
  const c = currentContext();
  if (!c?.userId) throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
  // a support session views someone else's account: it may never export or delete anything personal
  if (c.support)
    throw new DomainError('FORBIDDEN', 403, 'Not available in a read-only support session');
  return c;
}

/** Data rights under Nigeria's data protection law (SEC-10). */
@Controller()
export class PrivacyController {
  constructor(
    @Inject(PrivacyService) private readonly privacy: PrivacyService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Get('me/export')
  @AuthenticatedOnly()
  @RateLimit({ name: 'personal-export', limit: 10, windowSeconds: 3600, by: 'ip' })
  async personal(@Res({ passthrough: true }) res: Response) {
    const data = await this.privacy.exportPersonal(who().userId!);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="my-barakah-data.json"');
    return data;
  }

  @Post('me/deletion')
  @HttpCode(200)
  @AuthenticatedOnly()
  @RateLimit({ name: 'account-deletion', limit: 10, windowSeconds: 3600, by: 'ip' })
  requestDeletion(@Body(new ZodValidationPipe(deletionBody)) b: z.infer<typeof deletionBody>) {
    return this.auth.requestAccountDeletion(who().userId!, b);
  }

  @Delete('me/deletion')
  @HttpCode(204)
  @AuthenticatedOnly()
  async cancelDeletion() {
    await this.auth.cancelAccountDeletion(who().userId!);
  }

  @Get('org/export')
  @RequirePermission('org:settings:edit')
  @AllowWhenReadOnly()
  @AllowWhenPaused()
  @AllowWithoutTwoFactor()
  @RateLimit({ name: 'business-export', limit: 5, windowSeconds: 3600, by: 'ip' })
  async business(@Res({ passthrough: true }) res: Response) {
    const c = who();
    if (c.roleKey !== 'owner')
      throw new DomainError(
        'FORBIDDEN',
        403,
        'Only an owner can export all of the business records',
      );
    const { zip, name } = await this.privacy.exportBusiness(c.tenantId!, c.userId!);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Content-Length', String(zip.length));
    return new StreamableFile(zip);
  }
}
