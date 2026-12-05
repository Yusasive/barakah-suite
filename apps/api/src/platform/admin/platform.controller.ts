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
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Public } from '../../common/public.decorator.js';
import { DomainError } from '../../common/domain-error.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';
import { type Env, ENV } from '../../config/env.js';
import { RateLimit } from '../../security/rate-limit.decorator.js';
import { PlatformAuthService } from './platform-auth.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformDirectoryService } from './platform-directory.service.js';
import { PlatformOverviewService } from './platform-overview.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';

const COOKIE = 'platform_refresh';
const PATH = '/admin/auth';
const loginBody = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254),
    password: z.string().min(1).max(200),
  })
  .strict();
const mfaBody = z
  .object({ mfaToken: z.string().min(10).max(2000), code: z.string().trim().min(6).max(12) })
  .strict();

const paging = {
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
};
const enquiriesQuery = z
  .object({
    status: z.enum(['waiting', 'handled', 'all']).default('waiting'),
    search: z.string().trim().max(100).optional(),
    ...paging,
  })
  .strict();
const handledBody = z.object({ handled: z.boolean() }).strict();
const idParam = new ParseUUIDPipe();
const optionalText = (max: number) => z.string().trim().max(max).optional();
const profileBody = z
  .object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(254),
    phone: z
      .string()
      .trim()
      .max(32)
      .regex(/^[+()\d\s-]*$/, 'Use digits, spaces, +, - and brackets only')
      .optional(),
    jobTitle: optionalText(120),
    department: optionalText(120),
    location: optionalText(120),
    timezone: optionalText(64),
    bio: optionalText(600),
  })
  .strict();
// 400,000 characters of base64 is about 300 KB: a little over the 256 KB kept, so the exact limit is checked on the bytes
const avatarBody = z.object({ dataBase64: z.string().min(1).max(400_000) }).strict();

const meta = (req: Request) => ({ ip: req.ip, userAgent: req.header('user-agent') });
function readCookie(req: Request): string | undefined {
  for (const part of (req.header('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

@Public()
@Controller('admin')
export class PlatformController {
  constructor(
    @Inject(PlatformAuthService) private readonly auth: PlatformAuthService,
    @Inject(PlatformOverviewService) private readonly overview_: PlatformOverviewService,
    @Inject(PlatformDirectoryService) private readonly directory: PlatformDirectoryService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private origin(req: Request) {
    const o = req.header('origin');
    if (o && o !== new URL(this.env.ADMIN_BASE_URL).origin)
      throw new DomainError(
        'FORBIDDEN',
        403,
        'This request came from an origin that is not allowed',
      );
  }
  // When the console and the API sit on different sites (e.g. *.netlify.app and *.onrender.com), a strict cookie is
  // never stored or sent by the browser, so every reload signed the person out. Follow the same setting as the web app.
  private cookieOptions() {
    const sameSite = this.env.COOKIE_SAMESITE;
    return {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production' || sameSite === 'none',
      sameSite,
      path: PATH,
    } as const;
  }
  private setCookie(res: Response, token: string) {
    res.cookie(COOKIE, token, { ...this.cookieOptions(), maxAge: 12 * 3600 * 1000 });
  }
  private clearCookie(res: Response) {
    res.clearCookie(COOKIE, this.cookieOptions());
  }

  @RateLimit(
    { name: 'admin-login', limit: 10, windowSeconds: 60, by: 'email' },
    { name: 'admin-login', limit: 30, windowSeconds: 60, by: 'ip' },
  )
  @Post('auth/login')
  @HttpCode(200)
  login(@Body(new ZodValidationPipe(loginBody)) b: z.infer<typeof loginBody>, @Req() req: Request) {
    return this.auth.login(b.email, b.password, meta(req));
  }

  @RateLimit({ name: 'admin-mfa', limit: 20, windowSeconds: 60, by: 'ip' })
  @Post('auth/mfa')
  @HttpCode(200)
  async mfa(
    @Body(new ZodValidationPipe(mfaBody)) b: z.infer<typeof mfaBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.origin(req);
    const out = await this.auth.verifyCode(b.mfaToken, b.code, meta(req));
    this.setCookie(res, out.refresh);
    return { accessToken: out.accessToken, expiresIn: out.expiresIn, staff: out.staff };
  }

  @RateLimit({ name: 'admin-refresh', limit: 60, windowSeconds: 60, by: 'ip' })
  @Post('auth/refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.origin(req);
    const token = readCookie(req);
    if (!token) throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
    try {
      const out = await this.auth.refresh(token, meta(req));
      this.setCookie(res, out.refresh);
      return { accessToken: out.accessToken, expiresIn: out.expiresIn, staff: out.staff };
    } catch (e) {
      this.clearCookie(res);
      throw e;
    }
  }

  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.origin(req);
    await this.auth.logout(readCookie(req), meta(req));
    this.clearCookie(res);
  }

  @UseGuards(PlatformGuard)
  @Get('me')
  me(@Req() req: StaffRequest) {
    return req.staff;
  }

  @UseGuards(PlatformGuard)
  @Get('auth/profile')
  profileDetail(@Req() req: StaffRequest) {
    return this.auth.profileDetail(req.staff!);
  }

  @UseGuards(PlatformGuard)
  @Patch('auth/profile')
  updateProfile(
    @Body(new ZodValidationPipe(profileBody)) b: z.infer<typeof profileBody>,
    @Req() req: StaffRequest,
  ) {
    return this.auth.updateOwnProfile(req.staff!, b, req.ip);
  }

  @UseGuards(PlatformGuard)
  @RateLimit({ name: 'admin-avatar', limit: 30, windowSeconds: 3600, by: 'ip' })
  @Put('auth/avatar')
  @HttpCode(200)
  setAvatar(
    @Body(new ZodValidationPipe(avatarBody)) b: z.infer<typeof avatarBody>,
    @Req() req: StaffRequest,
  ) {
    return this.auth.setAvatar(req.staff!, b.dataBase64, req.ip);
  }

  @UseGuards(PlatformGuard)
  @Delete('auth/avatar')
  @HttpCode(204)
  async removeAvatar(@Req() req: StaffRequest) {
    await this.auth.removeAvatar(req.staff!, req.ip);
  }

  @UseGuards(PlatformGuard)
  @Get('auth/avatar')
  async avatar(@Req() req: StaffRequest, @Res({ passthrough: true }) res: Response) {
    const a = await this.auth.avatar(req.staff!.id);
    if (!a) throw new DomainError('NOT_FOUND', 404, 'No picture');
    const etag = `"staff-avatar-${a.version}"`;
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

  @UseGuards(PlatformGuard)
  @Post('auth/sessions/end-all')
  @HttpCode(204)
  async endAllSessions(@Req() req: StaffRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.endAllSessions(req.staff!, req.ip);
    this.clearCookie(res);
  }

  @UseGuards(PlatformGuard)
  @Post('auth/change-password')
  @HttpCode(200)
  changePassword(
    @Body(
      new ZodValidationPipe(
        z
          .object({
            currentPassword: z.string().min(1).max(200),
            newPassword: z.string().min(12).max(200),
          })
          .strict(),
      ),
    )
    b: { currentPassword: string; newPassword: string },
    @Req() req: StaffRequest,
  ) {
    return this.auth.changeOwnPassword(req.staff!, b, req.ip);
  }

  @UseGuards(PlatformGuard)
  @Get('overview')
  overview() {
    return this.overview_.get();
  }

  @UseGuards(PlatformGuard)
  @Get('enquiries')
  enquiries(@Query(new ZodValidationPipe(enquiriesQuery)) q: z.infer<typeof enquiriesQuery>) {
    return this.directory.enquiries(q);
  }

  @UseGuards(PlatformGuard)
  @Patch('enquiries/:id')
  @HttpCode(204)
  async handled(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(handledBody)) b: z.infer<typeof handledBody>,
    @Req() req: StaffRequest,
  ) {
    await this.directory.setHandled(req.staff!, id, b.handled, req.ip);
  }

  @UseGuards(PlatformGuard)
  @Get('audit')
  async staffAudit(
    @Query(new ZodValidationPipe(z.object(paging).strict())) q: { limit: number; offset: number },
    @Req() req: StaffRequest,
  ) {
    if (req.staff!.role !== 'super_admin')
      throw new DomainError('FORBIDDEN', 403, 'Only a super admin can read the staff record');
    return this.audit.list(q);
  }
}
