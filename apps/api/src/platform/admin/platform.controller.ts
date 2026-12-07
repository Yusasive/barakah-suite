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
import { PlatformAnalyticsService } from './platform-analytics.service.js';
import { PlatformOverviewService } from './platform-overview.service.js';
import { PlatformDbService } from './platform-db.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need, staffCan } from './staff-permissions.js';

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
const inviteToken = z.string().trim().min(20).max(200);
const inviteBody = z.object({ token: inviteToken }).strict();
const invitePasswordBody = z
  .object({ token: inviteToken, password: z.string().min(1).max(200) })
  .strict();
const inviteConfirmBody = z
  .object({ token: inviteToken, code: z.string().trim().min(6).max(12) })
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
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional();
const filterShape = {
  staff: z.string().trim().max(120).optional(),
  action: z.string().trim().max(80).optional(),
  q: z.string().trim().max(200).optional(),
  from: day,
  to: day,
};
const auditFilters = z.object(filterShape).strict();
const auditQuery = z.object({ ...paging, ...filterShape }).strict();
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

const analyticsQuery = z.object({ months: z.coerce.number().int().min(3).max(24).default(12) });

@Public()
@Controller('admin')
export class PlatformController {
  constructor(
    @Inject(PlatformAuthService) private readonly auth: PlatformAuthService,
    @Inject(PlatformOverviewService) private readonly overview_: PlatformOverviewService,
    @Inject(PlatformAnalyticsService) private readonly analytics_: PlatformAnalyticsService,
    @Inject(PlatformDirectoryService) private readonly directory: PlatformDirectoryService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(ENV) private readonly env: Env,
    @Inject(PlatformDbService) private readonly db: PlatformDbService,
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
    return {
      accessToken: out.accessToken,
      expiresIn: out.expiresIn,
      staff: out.staff,
      idleSeconds: this.env.ADMIN_IDLE_SECONDS,
    };
  }

  // An invited staff member accepts with the link from their e-mail: no sign-in yet, so these are rate-limited instead.
  @RateLimit({ name: 'admin-invite', limit: 30, windowSeconds: 600, by: 'ip' })
  @Post('auth/invite')
  @HttpCode(200)
  invite(@Body(new ZodValidationPipe(inviteBody)) b: z.infer<typeof inviteBody>) {
    return this.auth.inviteDetails(b.token);
  }

  @RateLimit({ name: 'admin-invite', limit: 30, windowSeconds: 600, by: 'ip' })
  @Post('auth/invite/password')
  @HttpCode(200)
  invitePassword(
    @Body(new ZodValidationPipe(invitePasswordBody)) b: z.infer<typeof invitePasswordBody>,
  ) {
    return this.auth.invitePassword(b.token, b.password);
  }

  @RateLimit({ name: 'admin-invite-code', limit: 10, windowSeconds: 600, by: 'ip' })
  @Post('auth/invite/confirm')
  @HttpCode(200)
  async inviteConfirm(
    @Body(new ZodValidationPipe(inviteConfirmBody)) b: z.infer<typeof inviteConfirmBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.origin(req);
    const out = await this.auth.inviteConfirm(b.token, b.code, meta(req));
    this.setCookie(res, out.refresh);
    return {
      accessToken: out.accessToken,
      expiresIn: out.expiresIn,
      staff: out.staff,
      idleSeconds: this.env.ADMIN_IDLE_SECONDS,
    };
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
      return {
        accessToken: out.accessToken,
        expiresIn: out.expiresIn,
        staff: out.staff,
        idleSeconds: this.env.ADMIN_IDLE_SECONDS,
      };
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

  /** Search across businesses, people, tickets and funding references, limited to what the role may see (ADM-02). */
  @UseGuards(PlatformGuard)
  @RateLimit({ name: 'admin-search', limit: 120, windowSeconds: 60, by: 'ip' })
  @Get('search')
  async search(@Req() req: StaffRequest, @Query('q') raw = '') {
    const s = req.staff!;
    const can = (p: Parameters<typeof staffCan>[1]) => staffCan(s.role, p, s.permissions);
    const q = raw.trim().slice(0, 80);
    if (q.length < 2) return { results: [] };
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    type Hit = { id: string; type: string; title: string; subtitle: string; href: string };
    const results: Hit[] = [];
    await this.db.tx(async (tx) => {
      if (can('companies:read')) {
        const r = await tx.query(
          `SELECT t.id, t.name, t.status FROM tenants t
            WHERE t.name ILIKE $1 OR t.id::text = $2 ORDER BY t.name LIMIT 6`,
          [like, q],
        );
        for (const x of r.rows)
          results.push({
            id: x.id,
            type: 'Business',
            title: x.name,
            subtitle: x.status,
            href: `/companies/${x.id}`,
          });
      }
      if (can('companies:people')) {
        const r = await tx.query(
          `SELECT u.id, u.name, u.email, t.id AS tenant_id, t.name AS company
             FROM users u JOIN tenant_users tu ON tu.user_id = u.id JOIN tenants t ON t.id = tu.tenant_id
            WHERE u.name ILIKE $1 OR u.email ILIKE $1 ORDER BY u.name LIMIT 6`,
          [like],
        );
        for (const x of r.rows)
          results.push({
            id: `${x.id}-${x.tenant_id}`,
            type: 'Person',
            title: x.name,
            subtitle: `${x.email} · ${x.company}`,
            href: `/companies/${x.tenant_id}`,
          });
      }
      if (can('support:tickets')) {
        const r = await tx.query(
          `SELECT st.id, st.ticket_no, st.subject, t.name AS company FROM support_tickets st
             JOIN tenants t ON t.id = st.tenant_id
            WHERE st.ticket_no ILIKE $1 OR st.subject ILIKE $1 ORDER BY st.created_at DESC LIMIT 5`,
          [like],
        );
        for (const x of r.rows)
          results.push({
            id: x.id,
            type: 'Ticket',
            title: `${x.ticket_no} · ${x.subject}`,
            subtitle: x.company,
            href: '/support',
          });
      }
      if (can('funding:review')) {
        const r = await tx.query(
          `SELECT fa.id, fa.reference, fa.status, t.name AS company FROM funding_applications fa
             JOIN tenants t ON t.id = fa.tenant_id
            WHERE fa.reference ILIKE $1 ORDER BY fa.created_at DESC LIMIT 5`,
          [like],
        );
        for (const x of r.rows)
          results.push({
            id: x.id,
            type: 'Funding',
            title: x.reference ?? 'Draft application',
            subtitle: `${x.company} · ${String(x.status).replace(/_/g, ' ')}`,
            href: `/funding/${x.id}`,
          });
      }
    });
    return { results };
  }

  /**
   * How much is waiting in each queue the staff member can open, for the console's sidebar badges (ADM-01).
   * A queue the role cannot open is left out rather than counted.
   */
  @UseGuards(PlatformGuard)
  @Get('queue-counts')
  async queueCounts(@Req() req: StaffRequest) {
    const s = req.staff!;
    const can = (p: Parameters<typeof staffCan>[1]) => staffCan(s.role, p, s.permissions);
    const queues: Array<[string, Parameters<typeof staffCan>[1], string]> = [
      [
        'requests',
        'support:tickets',
        `SELECT count(*)::int FROM enquiries WHERE handled_at IS NULL`,
      ],
      [
        'approvals',
        'approvals:decide',
        `SELECT count(*)::int FROM platform_approvals WHERE status = 'pending' AND expires_at > now()`,
      ],
      ['kyc', 'kyc:review', `SELECT count(*)::int FROM kyc_verifications WHERE status = 'pending'`],
      [
        'vendors',
        'vendors:manage',
        `SELECT count(*)::int FROM vendor_profiles WHERE verification_status = 'pending'`,
      ],
      [
        'funding',
        'funding:review',
        `SELECT count(*)::int FROM funding_applications WHERE status IN ('submitted', 'under_review')`,
      ],
      [
        'zakah-remittances',
        'funding:review',
        `SELECT count(*)::int FROM zakah_remittances WHERE status IN ('pending', 'paid_awaiting_approval')`,
      ],
      [
        'support',
        'support:tickets',
        `SELECT count(*)::int FROM support_tickets WHERE status IN ('open', 'in_progress')`,
      ],
    ];
    const counts: Record<string, number> = {};
    await this.db.tx(async (tx) => {
      for (const [key, perm, sql] of queues)
        if (can(perm)) counts[key] = (await tx.query<{ count: number }>(sql)).rows[0]!.count;
    });
    return { counts };
  }

  @UseGuards(PlatformGuard)
  @Get('overview')
  async overview(@Req() req: StaffRequest) {
    const o = await this.overview_.get();
    // revenue is finance information: only roles that may read finance see it (SEC-14)
    return staffCan(req.staff!.role, 'finance:read', req.staff!.permissions)
      ? o
      : { ...o, revenue: null };
  }

  // FEAT-07: revenue trend, churn, trial conversion and module usage; revenue is finance information
  @UseGuards(PlatformGuard)
  @Get('analytics')
  analytics(
    @Query(new ZodValidationPipe(analyticsQuery)) q: z.infer<typeof analyticsQuery>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'finance:read');
    return this.analytics_.get(q.months);
  }

  @UseGuards(PlatformGuard)
  @Get('enquiries')
  enquiries(
    @Query(new ZodValidationPipe(enquiriesQuery)) q: z.infer<typeof enquiriesQuery>,
    @Req() req: StaffRequest,
  ) {
    // requests from the public site carry names, e-mails and phone numbers (SEC-07)
    need(req.staff!, 'support:tickets');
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
    need(req.staff!, 'support:tickets');
    await this.directory.setHandled(req.staff!, id, b.handled, req.ip);
  }

  @UseGuards(PlatformGuard)
  @Get('audit')
  async staffAudit(
    @Query(new ZodValidationPipe(auditQuery)) q: z.infer<typeof auditQuery>,
    @Req() req: StaffRequest,
  ) {
    need(req.staff!, 'audit:read');
    return this.audit.list(q);
  }

  @UseGuards(PlatformGuard)
  @RateLimit({ name: 'audit-export', limit: 10, windowSeconds: 3600, by: 'ip' })
  @Get('audit/export.csv')
  async exportAudit(
    @Query(new ZodValidationPipe(auditFilters)) q: z.infer<typeof auditFilters>,
    @Req() req: StaffRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    need(req.staff!, 'audit:read');
    const csv = await this.audit.exportCsv(req.staff!, q, req.ip);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="staff-audit-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    return csv;
  }
}
