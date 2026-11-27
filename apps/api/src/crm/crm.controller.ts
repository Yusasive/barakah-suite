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
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  activitySchema,
  contactSchema,
  convertLeadSchema,
  crmImportSchema,
  LEAD_STAGES,
  leadSchema,
  leadSourceSchema,
  leadStageSchema,
  updateContactSchema,
  updateLeadSchema,
  updateLeadSourceSchema,
} from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { ContactsService } from '../accounting/contacts.service.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { ExportService } from '../reports/export.service.js';
import { CrmService } from './crm.service.js';

const uuid = new ParseUUIDPipe();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const bool = z.enum(['true', 'false']).optional();

const contactQuery = z
  .object({
    search: z.string().max(100).optional(),
    kind: z.enum(['customer', 'supplier']).optional(),
    tag: z.string().max(40).optional(),
    ownerId: z.string().uuid().optional(),
    contactType: z.enum(['person', 'company']).optional(),
    active: bool,
    limit: z.coerce.number().int().min(1).max(200).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  })
  .strict();
const leadQuery = z
  .object({
    stage: z.enum(LEAD_STAGES).optional(),
    ownerId: z.string().uuid().optional(),
    sourceId: z.string().uuid().optional(),
    search: z.string().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(500).optional(),
  })
  .strict();
const activityQuery = z
  .object({
    status: z.enum(['open', 'done', 'overdue']).optional(),
    leadId: z.string().uuid().optional(),
    contactId: z.string().uuid().optional(),
    ownerId: z.string().uuid().optional(),
  })
  .strict();
const conversionQuery = z
  .object({
    by: z.enum(['owner', 'source']).default('owner'),
    from: date.optional(),
    to: date.optional(),
    format: z.enum(['json', 'xlsx', 'pdf']).optional(),
  })
  .strict();
const staffReportQuery = z
  .object({
    ownerId: z.string().uuid().optional(),
    from: date.optional(),
    to: date.optional(),
    format: z.enum(['json', 'xlsx', 'pdf']).optional(),
  })
  .strict();
const doneBody = z.object({ done: z.boolean() }).strict();
const emailLeadBody = z
  .object({
    subject: z.string().trim().min(1, 'Enter a subject').max(200),
    message: z.string().trim().min(1, 'Enter a message').max(5000),
  })
  .strict();
const prospectQuery = z
  .object({
    search: z.string().trim().max(100).optional(),
    sourceId: z.string().uuid().optional(),
    ownerId: z.string().uuid().optional(),
    status: z.enum(['pending', 'converted', 'all']).optional(),
  })
  .strict();
const createProspectBody = z
  .object({
    name: z.string().trim().min(2, 'Enter the prospect name').max(200),
    company: z.string().trim().max(200).nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    email: z.string().trim().email().max(254).nullable().optional().or(z.literal('')),
    sourceId: z.string().uuid().nullable().optional(),
    ownerId: z.string().uuid().nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();
const updateProspectBody = createProspectBody.partial().strict();
const convertProspectBody = z
  .object({
    title: z.string().trim().min(1, 'Enter a lead title').max(200),
    sourceId: z.string().uuid().nullable().optional(),
    expectedValue: z.string().regex(/^\d+$/).optional(),
    expectedCloseDate: date.nullable().optional(),
    ownerId: z.string().uuid().nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

@Controller('crm')
@RequireModule('crm')
export class CrmController {
  constructor(
    @Inject(CrmService) private readonly crm: CrmService,
    @Inject(ContactsService) private readonly contacts: ContactsService,
    @Inject(ExportService) private readonly exp: ExportService,
  ) {}

  @Get('summary')
  @RequirePermission('crm:lead:read')
  summary() {
    return this.crm.summary(actor().tenantId);
  }

  // ---------------------------------------------------------------- contacts (CRM-001, CRM-006, CRM-007)

  @Get('contacts')
  @RequirePermission('crm:contact:read')
  listContacts(@Query(new ZodValidationPipe(contactQuery)) q: z.infer<typeof contactQuery>) {
    return this.contacts.list(actor().tenantId, {
      ...q,
      active: q.active === undefined ? undefined : q.active === 'true',
    });
  }

  @Get('contacts/export')
  @RequirePermission('crm:contact:export')
  async exportContacts(@Res() res: Response) {
    const csv = await this.crm.exportContactsCsv(actor());
    res
      .setHeader('Content-Type', 'text/csv; charset=utf-8')
      .setHeader('Content-Disposition', 'attachment; filename="contacts.csv"')
      .send(csv);
  }

  @Post('contacts/import')
  @HttpCode(200)
  @RequirePermission('crm:contact:create')
  importContacts(@Body(new ZodValidationPipe(crmImportSchema)) b: z.infer<typeof crmImportSchema>) {
    const a = actor();
    return this.contacts.importCsv(a.tenantId, a.userId, { ...b, kind: 'customer' });
  }

  @Post('contacts')
  @RequirePermission('crm:contact:create')
  createContact(@Body(new ZodValidationPipe(contactSchema)) b: z.infer<typeof contactSchema>) {
    const a = actor();
    return this.contacts.create(a.tenantId, a.userId, b);
  }

  @Get('contacts/:id')
  @RequirePermission('crm:contact:read')
  contact(@Param('id', uuid) id: string) {
    return this.contacts.get(actor().tenantId, id);
  }

  @Patch('contacts/:id')
  @HttpCode(200)
  @RequirePermission('crm:contact:edit')
  updateContact(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateContactSchema)) b: z.infer<typeof updateContactSchema>,
  ) {
    return this.contacts.update(actor().tenantId, id, b);
  }

  // ---------------------------------------------------------------- lead sources (CRM-002)

  @Get('lead-sources')
  @RequirePermission('crm:lead:read')
  sources() {
    return this.crm.listSources(actor().tenantId);
  }

  @Post('lead-sources')
  @RequirePermission('crm:lead:create')
  createSource(@Body(new ZodValidationPipe(leadSourceSchema)) b: z.infer<typeof leadSourceSchema>) {
    return this.crm.createSource(actor(), b);
  }

  @Patch('lead-sources/:id')
  @HttpCode(200)
  @RequirePermission('crm:lead:edit')
  updateSource(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateLeadSourceSchema)) b: z.infer<typeof updateLeadSourceSchema>,
  ) {
    return this.crm.updateSource(actor(), id, b);
  }

  // ---------------------------------------------------------------- leads (CRM-003, CRM-004, CRM-006)

  @Get('leads')
  @RequirePermission('crm:lead:read')
  listLeads(@Query(new ZodValidationPipe(leadQuery)) q: z.infer<typeof leadQuery>) {
    return this.crm.listLeads(actor().tenantId, q);
  }

  @Get('leads/export')
  @RequirePermission('crm:lead:export')
  async exportLeads(@Res() res: Response) {
    const csv = await this.crm.exportLeadsCsv(actor());
    res
      .setHeader('Content-Type', 'text/csv; charset=utf-8')
      .setHeader('Content-Disposition', 'attachment; filename="leads.csv"')
      .send(csv);
  }

  @Post('leads/import')
  @HttpCode(200)
  @RequirePermission('crm:lead:create')
  importLeads(@Body(new ZodValidationPipe(crmImportSchema)) b: z.infer<typeof crmImportSchema>) {
    return this.crm.importLeadsCsv(actor(), b);
  }

  @Post('leads')
  @RequirePermission('crm:lead:create')
  createLead(@Body(new ZodValidationPipe(leadSchema)) b: z.infer<typeof leadSchema>) {
    return this.crm.createLead(actor(), b);
  }

  @Get('leads/:id')
  @RequirePermission('crm:lead:read')
  lead(@Param('id', uuid) id: string) {
    return this.crm.getLead(actor().tenantId, id);
  }

  @Patch('leads/:id')
  @HttpCode(200)
  @RequirePermission('crm:lead:edit')
  updateLead(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateLeadSchema)) b: z.infer<typeof updateLeadSchema>,
  ) {
    return this.crm.updateLead(actor(), id, b);
  }

  @Post('leads/:id/stage')
  @HttpCode(200)
  @RequirePermission('crm:lead:edit')
  setStage(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(leadStageSchema)) b: z.infer<typeof leadStageSchema>,
  ) {
    return this.crm.setStage(actor(), id, b);
  }

  @Post('leads/:id/convert')
  @HttpCode(200)
  @RequirePermission('crm:lead:edit')
  convert(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(convertLeadSchema)) b: z.infer<typeof convertLeadSchema>,
  ) {
    return this.crm.convertLead(actor(), id, b);
  }

  @Post('leads/:id/email')
  @HttpCode(200)
  @RequirePermission('crm:lead:edit')
  emailLead(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(emailLeadBody)) b: z.infer<typeof emailLeadBody>,
  ) {
    return this.crm.emailLead(actor(), id, b);
  }

  // ---------------------------------------------------------------- activities (CRM-005)

  @Get('activities')
  @RequirePermission('crm:lead:read')
  activities(@Query(new ZodValidationPipe(activityQuery)) q: z.infer<typeof activityQuery>) {
    return this.crm.listActivities(actor().tenantId, q);
  }

  @Post('activities')
  @RequirePermission('crm:lead:create')
  createActivity(@Body(new ZodValidationPipe(activitySchema)) b: z.infer<typeof activitySchema>) {
    return this.crm.createActivity(actor(), b);
  }

  @Post('activities/:id/complete')
  @HttpCode(200)
  @RequirePermission('crm:lead:edit')
  completeActivity(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(doneBody)) b: z.infer<typeof doneBody>,
  ) {
    return this.crm.completeActivity(actor(), id, b.done);
  }

  // ---------------------------------------------------------------- reports (CRM-008)

  @Get('reports/pipeline')
  @RequirePermission('crm:lead:read')
  pipeline() {
    return this.crm.pipeline(actor().tenantId);
  }

  @Get('reports/conversion')
  @RequirePermission('crm:lead:read')
  async conversion(
    @Query(new ZodValidationPipe(conversionQuery)) q: z.infer<typeof conversionQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    if (q.format === 'xlsx' || q.format === 'pdf') {
      if (!a.permissions.has('crm:lead:export'))
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      const doc = await this.crm.conversionDoc(a.tenantId, q);
      const buf =
        q.format === 'xlsx' ? await this.exp.xlsx(doc) : await this.exp.pdf(doc, new Date());
      res
        .setHeader(
          'Content-Type',
          q.format === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf',
        )
        .setHeader('Content-Disposition', `attachment; filename="${doc.slug}.${q.format}"`)
        .send(buf);
      return;
    }
    return this.crm.conversion(a.tenantId, q);
  }

  @Get('reports/staff')
  @RequirePermission('crm:lead:read')
  async staffReport(
    @Query(new ZodValidationPipe(staffReportQuery)) q: z.infer<typeof staffReportQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    if (q.format === 'xlsx' || q.format === 'pdf') {
      if (!a.permissions.has('crm:lead:export'))
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      const doc = await this.crm.staffPerformanceDoc(a.tenantId, q);
      const buf =
        q.format === 'xlsx' ? await this.exp.xlsx(doc) : await this.exp.pdf(doc, new Date());
      res
        .setHeader(
          'Content-Type',
          q.format === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf',
        )
        .setHeader('Content-Disposition', `attachment; filename="${doc.slug}.${q.format}"`)
        .send(buf);
      return;
    }
    return this.crm.staffPerformance(a.tenantId, q);
  }

  // ---------------------------------------------------------------- prospects (potential customers -> leads)

  @Get('prospects')
  @RequirePermission('crm:lead:read')
  listProspects(@Query(new ZodValidationPipe(prospectQuery)) q: z.infer<typeof prospectQuery>) {
    return this.crm.listProspects(actor().tenantId, q);
  }

  @Post('prospects')
  @RequirePermission('crm:lead:create')
  createProspect(
    @Body(new ZodValidationPipe(createProspectBody)) b: z.infer<typeof createProspectBody>,
  ) {
    return this.crm.createProspect(actor(), b);
  }

  @Patch('prospects/:id')
  @HttpCode(200)
  @RequirePermission('crm:lead:edit')
  updateProspect(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateProspectBody)) b: z.infer<typeof updateProspectBody>,
  ) {
    return this.crm.updateProspect(actor(), id, b);
  }

  @Delete('prospects/:id')
  @HttpCode(200)
  @RequirePermission('crm:lead:edit')
  deleteProspect(@Param('id', uuid) id: string) {
    return this.crm.deleteProspect(actor(), id);
  }

  @Post('prospects/:id/convert')
  @HttpCode(200)
  @RequirePermission('crm:lead:create')
  convertProspect(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(convertProspectBody)) b: z.infer<typeof convertProspectBody>,
  ) {
    return this.crm.convertProspectToLead(actor(), id, b);
  }
}
