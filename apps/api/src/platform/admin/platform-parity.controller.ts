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
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { DomainError } from '../../common/domain-error.js';
import { Public } from '../../common/public.decorator.js';
import { ZodValidationPipe } from '../../common/zod.pipe.js';
import { PlatformParityService } from './platform-parity.service.js';
import { PlatformGuard, type StaffRequest } from './platform.guard.js';
import { need, staffCan } from './staff-permissions.js';
import { readPage } from './paging.js';

const uuid = new ParseUUIDPipe();

const createRoleBody = z
  .object({
    key: z
      .string()
      .trim()
      .min(2)
      .max(40)
      .regex(/^[a-z][a-z0-9_]+$/),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(300).optional(),
    permissions: z.array(z.string().trim().min(1)).default([]),
  })
  .strict();

const updateRoleBody = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    description: z.string().trim().max(300).nullable().optional(),
    permissions: z.array(z.string().trim().min(1)).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

const createCompanyBody = z
  .object({
    businessName: z.string().trim().min(2).max(120),
    ownerName: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email().max(254),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9][0-9 \-]{6,18}[0-9]$/),
    password: z.string().min(12).max(200),
    planKey: z.string().trim().max(60).optional(),
    referralCode: z.string().trim().max(40).optional(),
  })
  .strict();

const revokeBankBody = z
  .object({
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

const createFoundationBody = z
  .object({
    name: z.string().trim().min(2).max(160),
    registrationNo: z.string().trim().max(80).optional(),
    email: z.string().trim().email().max(200).optional(),
    phone: z.string().trim().max(40).optional(),
    bankName: z.string().trim().min(2).max(100),
    bankAccountNo: z.string().trim().min(6).max(20),
    bankAccountName: z.string().trim().min(2).max(150),
  })
  .strict();

const updateFoundationBody = z
  .object({
    status: z.enum(['active', 'inactive']).optional(),
    bankName: z.string().trim().min(2).max(100).optional(),
    bankAccountNo: z.string().trim().min(6).max(20).optional(),
    isFeatured: z.boolean().optional(),
  })
  .strict();

const decideFoundationRequestBody = z
  .object({
    decision: z.enum(['approved', 'declined']),
    note: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((v) => v.decision === 'approved' || Boolean(v.note), {
    message: 'Say why the request is declined',
    path: ['note'],
  });

const decideRemittanceBody = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    decisionNote: z.string().trim().max(400).optional(),
  })
  .strict();

const createProviderBody = z
  .object({
    name: z.string().trim().min(2).max(160),
    licenseNo: z.string().trim().max(80).optional(),
    contactEmail: z.string().trim().email().max(200).optional(),
    contactPhone: z.string().trim().max(40).optional(),
    website: z.string().trim().max(200).optional(),
  })
  .strict();

const updateProviderBody = z
  .object({
    status: z.enum(['active', 'inactive']),
  })
  .strict();

@Public()
@UseGuards(PlatformGuard)
@Controller('admin')
export class PlatformParityController {
  constructor(@Inject(PlatformParityService) private readonly parity: PlatformParityService) {}

  @Get('roles')
  listRoles(@Req() req: StaffRequest) {
    need(req.staff!, 'settings:manage');
    return this.parity.listRoles();
  }

  @Post('roles')
  createRole(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createRoleBody)) body: z.infer<typeof createRoleBody>,
  ) {
    need(req.staff!, 'settings:manage');
    return this.parity.createRole(req.staff!, body, req.ip);
  }

  @Patch('roles/:key')
  updateRole(
    @Req() req: StaffRequest,
    @Param('key') key: string,
    @Body(new ZodValidationPipe(updateRoleBody)) body: z.infer<typeof updateRoleBody>,
  ) {
    need(req.staff!, 'settings:manage');
    return this.parity.updateRole(req.staff!, key, body, req.ip);
  }

  @Delete('roles/:key')
  deleteRole(@Req() req: StaffRequest, @Param('key') key: string) {
    need(req.staff!, 'settings:manage');
    return this.parity.deleteRole(req.staff!, key, req.ip);
  }

  /** Partners a new business can be credited to, for the onboarding form. */
  @Get('onboarding/partner-options')
  partnerOptions(@Req() req: StaffRequest) {
    if (
      !staffCan(req.staff!.role, 'companies:status', req.staff!.permissions) &&
      !staffCan(req.staff!.role, 'settings:manage', req.staff!.permissions)
    ) {
      throw new DomainError('FORBIDDEN', 403, 'Your role cannot create companies.');
    }
    return this.parity.partnerOptions();
  }

  @Post('companies')
  createCompany(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createCompanyBody)) body: z.infer<typeof createCompanyBody>,
  ) {
    if (
      !staffCan(req.staff!.role, 'companies:status', req.staff!.permissions) &&
      !staffCan(req.staff!.role, 'settings:manage', req.staff!.permissions)
    ) {
      throw new DomainError('FORBIDDEN', 403, 'Your role cannot create companies.');
    }
    return this.parity.createCompany(req.staff!, body, req.ip);
  }

  @Get('linked-accounts')
  listLinkedAccounts(
    @Req() req: StaffRequest,
    @Query('tenantId') tenantId?: string,
    @Query('reveal') reveal?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    need(req.staff!, 'finance:read');
    const canReveal = reveal === 'true' && req.staff!.role === 'super_admin';
    return this.parity.listLinkedAccounts(
      tenantId || undefined,
      canReveal,
      readPage(limit, offset),
    );
  }

  @Post('linked-accounts/:id/revoke')
  @HttpCode(200)
  revokeLinkedAccount(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(revokeBankBody)) body: z.infer<typeof revokeBankBody>,
  ) {
    need(req.staff!, 'finance:read');
    return this.parity.revokeLinkedAccount(req.staff!, id, body.reason, req.ip);
  }

  @Get('customers')
  listCustomers(
    @Req() req: StaffRequest,
    @Query('tenantId') tenantId?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    need(req.staff!, 'companies:read');
    return this.parity.listCustomers({ tenantId, status, search }, readPage(limit, offset));
  }

  @Get('customers/export.csv')
  async exportCustomers(
    @Req() req: StaffRequest,
    @Query('tenantId') tenantId: string | undefined,
    @Query('status') status: string | undefined,
    @Query('search') search: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    need(req.staff!, 'companies:read');
    const csv = await this.parity.exportCustomersCsv(
      req.staff!,
      { tenantId, status, search },
      req.ip,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="customers.csv"');
    res.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  @Get('finance/tenant-invoices')
  tenantInvoices(
    @Req() req: StaffRequest,
    @Query('tenantId') tenantId?: string,
    @Query('interval') interval?: string,
    @Query('status') status?: string,
  ) {
    need(req.staff!, 'finance:read');
    return this.parity.getTenantInvoices(req.staff!, { tenantId, interval, status }, req.ip);
  }

  @Get('zakah-foundations')
  listFoundations(@Req() req: StaffRequest) {
    need(req.staff!, 'funding:review');
    return this.parity.listZakahFoundations();
  }

  @Post('zakah-foundations')
  createFoundation(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createFoundationBody)) body: z.infer<typeof createFoundationBody>,
  ) {
    need(req.staff!, 'funding:review');
    return this.parity.createZakahFoundation(req.staff!, body, req.ip);
  }

  @Patch('zakah-foundations/:id')
  updateFoundation(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateFoundationBody)) body: z.infer<typeof updateFoundationBody>,
  ) {
    need(req.staff!, 'funding:review');
    return this.parity.updateZakahFoundation(req.staff!, id, body, req.ip);
  }

  @Get('foundation-requests')
  listFoundationRequests(@Req() req: StaffRequest, @Query('status') status?: string) {
    need(req.staff!, 'funding:review');
    return this.parity.listFoundationRequests(status);
  }

  @Post('foundation-requests/:id/decision')
  decideFoundationRequest(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(decideFoundationRequestBody))
    body: z.infer<typeof decideFoundationRequestBody>,
  ) {
    need(req.staff!, 'funding:review');
    return this.parity.decideFoundationRequest(req.staff!, id, body, req.ip);
  }

  @Get('zakah-remittances')
  listRemittances(
    @Req() req: StaffRequest,
    @Query('status') status?: string,
    @Query('method') method?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    need(req.staff!, 'funding:review');
    return this.parity.listZakahRemittances({ status, method, search }, readPage(limit, offset));
  }

  @Post('zakah-remittances/:id/decide')
  @HttpCode(200)
  decideRemittance(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(decideRemittanceBody)) body: z.infer<typeof decideRemittanceBody>,
  ) {
    need(req.staff!, 'funding:review');
    return this.parity.decideZakahRemittance(req.staff!, id, body, req.ip);
  }

  @Get('takaful-providers')
  listTakaful(@Req() req: StaffRequest) {
    need(req.staff!, 'funding:review');
    return this.parity.listTakafulAdmin();
  }

  @Post('takaful-providers')
  createProvider(
    @Req() req: StaffRequest,
    @Body(new ZodValidationPipe(createProviderBody)) body: z.infer<typeof createProviderBody>,
  ) {
    need(req.staff!, 'funding:review');
    return this.parity.createTakafulProvider(req.staff!, body, req.ip);
  }

  @Patch('takaful-providers/:id')
  updateProvider(
    @Req() req: StaffRequest,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateProviderBody)) body: z.infer<typeof updateProviderBody>,
  ) {
    need(req.staff!, 'funding:review');
    return this.parity.updateTakafulProvider(req.staff!, id, body, req.ip);
  }
}
