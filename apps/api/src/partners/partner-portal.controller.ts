import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Public } from '../common/public.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { type Env, ENV } from '../config/env.js';
import { PartnerAuthService } from './partner-auth.service.js';
import { PartnerGuard, type PartnerRequest } from './partner.guard.js';
import { PartnerPortalService } from './partner-portal.service.js';
import { PARTNER_REFRESH_COOKIE, PARTNER_REFRESH_TTL_SECONDS } from './partner-token.service.js';

const trainingProgressSchema = z.object({
  videoId: z.string().min(1).max(32),
  watchedPct: z.number().min(0).max(100),
});

const applySchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().max(160),
  password: z.string().min(10).max(128),
  phone: z.string().max(40).optional(),
  category: z.string().trim().max(40).default('referral'),
  organizationName: z.string().max(160).optional(),
  locationState: z.string().max(80).optional(),
  locationCity: z.string().max(80).optional(),
  recruitedByCode: z.string().max(64).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const kycSchema = z.object({
  organizationName: z.string().max(160).optional(),
  phone: z.string().max(40).optional(),
  locationState: z.string().max(80).optional(),
  locationCity: z.string().max(80).optional(),
  kycIdType: z.string().min(2).max(60),
  kycIdNumber: z.string().min(4).max(80),
  kycCacNumber: z.string().max(80).optional(),
  bankName: z.string().min(2).max(120),
  bankAccountNo: z.string().min(6).max(30),
  bankAccountName: z.string().min(2).max(120),
});

const prospectSchema = z.object({
  businessName: z.string().min(2).max(160),
  contactName: z.string().max(120).optional(),
  contactEmail: z.string().email().max(160).optional().or(z.literal('')),
  contactPhone: z.string().max(40).optional(),
  stage: z
    .enum(['prospect', 'contacted', 'demo', 'registered', 'onboarded', 'paying', 'lost'])
    .optional(),
  nextAction: z.string().max(200).optional(),
  nextActionDate: z.string().max(20).optional(),
  notes: z.string().max(1000).optional(),
});

const prospectPatchSchema = prospectSchema.partial();

const withdrawSchema = z.object({
  amountKobo: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]),
  notes: z.string().max(300).optional(),
});

const disputeSchema = z.object({
  companyEmailOrId: z.string().min(2).max(160),
  reason: z.string().min(10).max(1000),
});

const ticketSchema = z.object({
  subject: z.string().min(3).max(160),
  category: z.enum(['general', 'commission', 'payout', 'kyc', 'attribution', 'technical']),
  message: z.string().min(10).max(2000),
  priority: z.enum(['low', 'normal', 'high']).optional(),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  return new ZodValidationPipe(schema).transform(body);
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.header('cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

@Public()
@Controller('partner')
export class PartnerPortalController {
  constructor(
    @Inject(PartnerAuthService) private readonly auth: PartnerAuthService,
    @Inject(PartnerPortalService) private readonly portal: PartnerPortalService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private setRefreshCookie(res: Response, token: string) {
    res.cookie(PARTNER_REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: this.env.COOKIE_SAMESITE,
      path: '/partner/auth',
      maxAge: PARTNER_REFRESH_TTL_SECONDS * 1000,
    });
  }

  private clearRefreshCookie(res: Response) {
    res.clearCookie(PARTNER_REFRESH_COOKIE, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: this.env.COOKIE_SAMESITE,
      path: '/partner/auth',
    });
  }

  // ---- Auth endpoints ----

  /** The categories an applicant can choose from: the ones staff have not retired. */
  @Get('categories')
  categories() {
    return this.auth.openCategories();
  }

  @Post('auth/apply')
  async apply(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parse(applySchema, body);
    const session = await this.auth.apply(input, {
      ua: req.header('user-agent'),
      ip: req.ip,
    });
    this.setRefreshCookie(res, session.refreshToken);
    return {
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      partner: session.partner,
    };
  }

  @Post('auth/login')
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = parse(loginSchema, body);
    const session = await this.auth.login(input, {
      ua: req.header('user-agent'),
      ip: req.ip,
    });
    this.setRefreshCookie(res, session.refreshToken);
    return {
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      partner: session.partner,
    };
  }

  @Post('auth/refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const raw = readCookie(req, PARTNER_REFRESH_COOKIE);
    const session = await this.auth.refresh(raw, {
      ua: req.header('user-agent'),
      ip: req.ip,
    });
    this.setRefreshCookie(res, session.refreshToken);
    return {
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      partner: session.partner,
    };
  }

  @Post('auth/logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(readCookie(req, PARTNER_REFRESH_COOKIE));
    this.clearRefreshCookie(res);
    return { ok: true };
  }

  // ---- Protected Partner Hub workspace endpoints ----

  @UseGuards(PartnerGuard)
  @Get('me')
  me(@Req() req: PartnerRequest) {
    return { partner: req.partner };
  }

  @UseGuards(PartnerGuard)
  @Get('dashboard')
  dashboard(@Req() req: PartnerRequest) {
    return this.portal.getDashboard(req.partner!);
  }

  @UseGuards(PartnerGuard)
  @Post('onboarding/kyc')
  submitKyc(@Req() req: PartnerRequest, @Body() body: unknown) {
    return this.portal.submitKyc(req.partner!, parse(kycSchema, body));
  }

  @UseGuards(PartnerGuard)
  @Post('onboarding/agreement')
  signAgreement(@Req() req: PartnerRequest, @Body() body: unknown) {
    const data = parse(z.object({ signatureName: z.string().min(2).max(120) }), body);
    return this.portal.signAgreement(req.partner!, data);
  }

  @UseGuards(PartnerGuard)
  @Post('onboarding/training')
  completeTraining(@Req() req: PartnerRequest) {
    return this.portal.completeTraining(req.partner!);
  }

  @UseGuards(PartnerGuard)
  @Get('onboarding/training')
  trainingProgress(@Req() req: PartnerRequest) {
    return this.portal.getTrainingProgress(req.partner!);
  }

  @UseGuards(PartnerGuard)
  @Post('onboarding/training/progress')
  @HttpCode(200)
  recordTrainingProgress(@Req() req: PartnerRequest, @Body() body: unknown) {
    return this.portal.recordTrainingProgress(req.partner!, parse(trainingProgressSchema, body));
  }

  @UseGuards(PartnerGuard)
  @Get('referrals')
  referrals(@Req() req: PartnerRequest) {
    return this.portal.getReferralTools(req.partner!);
  }

  @UseGuards(PartnerGuard)
  @Get('prospects')
  listProspects(@Req() req: PartnerRequest) {
    return this.portal.listProspects(req.partner!);
  }

  @UseGuards(PartnerGuard)
  @Post('prospects')
  createProspect(@Req() req: PartnerRequest, @Body() body: unknown) {
    return this.portal.createProspect(req.partner!, parse(prospectSchema, body));
  }

  @UseGuards(PartnerGuard)
  @Patch('prospects/:id')
  updateProspect(@Req() req: PartnerRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.portal.updateProspect(req.partner!, id, parse(prospectPatchSchema, body));
  }

  @UseGuards(PartnerGuard)
  @Delete('prospects/:id')
  deleteProspect(@Req() req: PartnerRequest, @Param('id') id: string) {
    return this.portal.deleteProspect(req.partner!, id);
  }

  @UseGuards(PartnerGuard)
  @Get('network')
  network(@Req() req: PartnerRequest) {
    return this.portal.getNetwork(req.partner!);
  }

  @UseGuards(PartnerGuard)
  @Get('ledger')
  ledger(
    @Req() req: PartnerRequest,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const l = Math.min(Math.max(Number(limit || 50), 1), 100);
    const o = Math.max(Number(offset || 0), 0);
    return this.portal.listLedger(req.partner!, l, o);
  }

  @UseGuards(PartnerGuard)
  @Post('payouts/withdraw')
  withdraw(@Req() req: PartnerRequest, @Body() body: unknown) {
    const data = parse(withdrawSchema, body);
    return this.portal.requestWithdrawal(req.partner!, {
      amountKobo: BigInt(data.amountKobo),
      notes: data.notes,
    });
  }

  @UseGuards(PartnerGuard)
  @Get('disputes')
  disputes(@Req() req: PartnerRequest) {
    return this.portal.listDisputes(req.partner!);
  }

  @UseGuards(PartnerGuard)
  @Post('disputes')
  createDispute(@Req() req: PartnerRequest, @Body() body: unknown) {
    return this.portal.createDispute(req.partner!, parse(disputeSchema, body));
  }

  @UseGuards(PartnerGuard)
  @Get('support')
  support(@Req() req: PartnerRequest) {
    return this.portal.listTicketsAndAlerts(req.partner!);
  }

  @UseGuards(PartnerGuard)
  @Post('support/tickets')
  createTicket(@Req() req: PartnerRequest, @Body() body: unknown) {
    return this.portal.createTicket(req.partner!, parse(ticketSchema, body));
  }

  @UseGuards(PartnerGuard)
  @Post('support/alerts/:id/read')
  markRead(@Req() req: PartnerRequest, @Param('id') id: string) {
    return this.portal.markAlertRead(req.partner!, id);
  }
}
