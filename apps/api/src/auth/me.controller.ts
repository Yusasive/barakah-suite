import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  mfaConfirmSchema,
  mfaDisableSchema,
  profileSchema,
  switchTenantSchema,
} from '@barakah/contracts';
import { AuthenticatedOnly } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { AuthService } from './auth.service.js';
import { AvatarService } from './avatar.service.js';

// 400,000 characters of base64 is about 300 KB: a little over the 256 KB the server keeps, so the exact limit is checked on the bytes
const avatarSchema = z.object({ dataBase64: z.string().min(1).max(400_000) }).strict();

function who() {
  const c = currentContext();
  if (!c?.userId || !c.sessionId)
    throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
  return { userId: c.userId, tenantId: c.tenantId, sessionId: c.sessionId };
}

@AuthenticatedOnly()
@Controller('me')
export class MeController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(AvatarService) private readonly avatars: AvatarService,
  ) {}

  @Get() me() {
    const w = who();
    return this.auth.me(w.userId, w.tenantId);
  }

  @Patch()
  @HttpCode(204)
  async update(
    @Body(new ZodValidationPipe(profileSchema)) body: { name?: string; phone?: string },
  ) {
    await this.auth.updateProfile(who().userId, body);
  }

  @Get('tenants')
  async tenants() {
    return {
      tenants: (await this.auth.memberships(who().userId)).map(({ id, name, role }) => ({
        id,
        name,
        role,
      })),
    };
  }

  @Post('switch-tenant')
  @HttpCode(200)
  switchTenant(@Body(new ZodValidationPipe(switchTenantSchema)) body: { tenantId: string }) {
    const w = who();
    return this.auth.switchTenant(w.userId, w.sessionId, body.tenantId);
  }

  @Get('sessions')
  async sessions() {
    const w = who();
    return { sessions: await this.auth.listSessions(w.userId, w.sessionId) };
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async endSession(@Param('id', ParseUUIDPipe) id: string) {
    await this.auth.endSession(who().userId, id);
  }

  @Post('2fa/enable')
  @HttpCode(200)
  beginTotp() {
    return this.auth.beginTotpSetup(who().userId);
  }

  @Post('2fa/confirm')
  @HttpCode(200)
  confirmTotp(@Body(new ZodValidationPipe(mfaConfirmSchema)) body: { code: string }) {
    return this.auth.confirmTotp(who().userId, body.code);
  }

  @Post('2fa/disable')
  @HttpCode(204)
  async disableTotp(
    @Body(new ZodValidationPipe(mfaDisableSchema)) body: { code: string; password?: string },
  ) {
    await this.auth.disableTotp(who().userId, body.password ?? '', body.code);
  }

  /** Replaces the profile picture. The app crops it to a square and shrinks it first; the server still checks what it receives. */
  @RateLimit({ name: 'avatar', limit: 30, windowSeconds: 3600, by: 'ip' })
  @Put('avatar')
  @HttpCode(200)
  async setAvatar(@Body(new ZodValidationPipe(avatarSchema)) body: z.infer<typeof avatarSchema>) {
    const { version } = await this.avatars.set(who().userId, body.dataBase64);
    return { avatarVersion: version };
  }

  @Delete('avatar')
  @HttpCode(204)
  async removeAvatar() {
    await this.avatars.remove(who().userId);
  }

  /** The picture itself. A "no change" answer when the browser already has this version, so it is cheap to ask again. */
  @Get('avatar')
  async avatar(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const a = await this.avatars.get(who().userId);
    if (!a) throw new NotFoundException('No picture');
    const etag = `"avatar-${a.version}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.header('if-none-match') === etag) {
      res.status(304);
      return;
    }
    res.setHeader('Content-Type', a.mime);
    return new StreamableFile(a.content);
  }
}
