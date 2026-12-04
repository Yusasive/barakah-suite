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
  Res,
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

const meta = (req: Request) => ({ ip: req.ip, userAgent: req.header('user-agent') });
function readCookie(req: Request): string | undefined {
  for (const part of (req.header('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/**
 * The platform (admin console) realm. @Public() here only switches off the tenant guards; every route that returns
 * anything private carries PlatformGuard instead, and the sign-in routes need no token because they issue one.
 */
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

  /** Cookie endpoints take browser requests only from the admin console's own origin, beside SameSite=Strict. */
  private origin(req: Request) {
    const o = req.header('origin');
    if (o && o !== new URL(this.env.ADMIN_BASE_URL).origin)
      throw new DomainError(
        'FORBIDDEN',
        403,
        'This request came from an origin that is not allowed',
      );
  }
  private setCookie(res: Response, token: string) {
    res.cookie(COOKIE, token, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: PATH,
      maxAge: 12 * 3600 * 1000,
    });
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
      res.clearCookie(COOKIE, { path: PATH });
      throw e;
    }
  }

  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.origin(req);
    await this.auth.logout(readCookie(req), meta(req));
    res.clearCookie(COOKIE, { path: PATH });
  }

  @UseGuards(PlatformGuard)
  @Get('me')
  me(@Req() req: StaffRequest) {
    return req.staff;
  }

  @UseGuards(PlatformGuard)
  @Patch('auth/profile')
  updateProfile(
    @Body(
      new ZodValidationPipe(
        z
          .object({
            name: z.string().trim().min(2).max(120),
            email: z.string().trim().email().max(254),
          })
          .strict(),
      ),
    )
    b: { name: string; email: string },
    @Req() req: StaffRequest,
  ) {
    return this.auth.updateOwnProfile(req.staff!, b, req.ip);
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

  /** The overview's figures (ADM-001 to ADM-003): see PlatformOverviewService. */
  @UseGuards(PlatformGuard)
  @Get('overview')
  overview() {
    return this.overview_.get();
  }

  /** Contact and demo requests from the public site (PRD WEB-005): the leads. */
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

  /** What staff have done. Only a super admin may read it. */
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
