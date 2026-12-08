import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { scanDeliverSchema } from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { Public } from '../common/public.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { AuditService } from '../audit/audit.service.js';
import { actor } from '../org/org.guards.js';
import { safeFileName } from '../reports/table-doc.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { DocumentsService } from './documents.service.js';
import type { DocLayout } from './document-pdf.js';

const uuid = new ParseUUIDPipe();
const shareSchema = z
  .object({ expiresInDays: z.number().int().min(1).max(90).optional() })
  .strict();
const sendSchema = z
  .object({
    to: z.string().trim().toLowerCase().email().max(254).optional(),
    reminder: z.boolean().optional(),
  })
  .strict();

@Controller('accounting')
@RequireModule('accounting')
export class DocumentsController {
  constructor(
    @Inject(DocumentsService) private readonly docs: DocumentsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private async file(res: Response, layout: DocLayout, entity: string, id: string) {
    const a = actor();
    const buffer = await this.docs.pdf(layout);
    await this.audit.recordStandalone({
      module: 'accounting',
      action: 'document_downloaded',
      category: 'data',
      entityType: entity,
      entityId: id,
      summary: `${layout.kind} ${layout.number ?? '(draft)'} downloaded as PDF`,
      tenantId: a.tenantId,
      actorId: a.userId,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeFileName(`${layout.kind}-${layout.number ?? 'draft'}`)}.pdf"`,
    );
    return new StreamableFile(buffer);
  }

  @Get('invoices/:id/pdf')
  @RequirePermission('accounting:invoice:export')
  async invoicePdf(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    return this.file(res, await this.docs.invoiceLayout(actor().tenantId, id), 'sales_invoice', id);
  }
  @Get('receipts/:id/pdf')
  @RequirePermission('accounting:payment:export')
  async receiptPdf(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    return this.file(res, await this.docs.receiptLayout(actor().tenantId, id), 'receipt', id);
  }
  @Get('credit-notes/:id/pdf')
  @RequirePermission('accounting:credit_note:export')
  async creditNotePdf(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    return this.file(
      res,
      await this.docs.creditNoteLayout(actor().tenantId, id),
      'credit_note',
      id,
    );
  }
  @Get('waybills/:id/pdf')
  @RequirePermission('accounting:waybill:export')
  async waybillPdf(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    return this.file(res, await this.docs.waybillLayout(actor().tenantId, id), 'waybill', id);
  }

  @Post('invoices/:id/share')
  @RequirePermission('accounting:invoice:export')
  @RateLimit({ name: 'invoice-share', limit: 60, windowSeconds: 3600, by: 'ip' })
  async share(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(shareSchema)) b: z.infer<typeof shareSchema>,
  ) {
    const s = await this.docs.createShare(actor(), id, b.expiresInDays);
    return { url: s.url, expiresAt: s.expiresAt };
  }
  @Delete('invoices/:id/share')
  @RequirePermission('accounting:invoice:export')
  @HttpCode(200)
  revoke(@Param('id', uuid) id: string) {
    return this.docs.revokeShares(actor(), id);
  }
  @Post('invoices/:id/send')
  @HttpCode(200)
  @RequirePermission('accounting:invoice:export')
  @RateLimit({ name: 'invoice-send', limit: 30, windowSeconds: 3600, by: 'ip' })
  send(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(sendSchema)) b: z.infer<typeof sendSchema>,
  ) {
    return this.docs.send(actor(), id, b.to, b.reminder);
  }

  @Post('receipts/:id/send')
  @HttpCode(200)
  @RequirePermission('accounting:payment:export')
  @RateLimit({ name: 'receipt-send', limit: 30, windowSeconds: 3600, by: 'ip' })
  sendReceipt(
    @Param('id', uuid) id: string,
    @Body(
      new ZodValidationPipe(
        z.object({ to: z.string().trim().toLowerCase().email().max(254).optional() }).strict(),
      ),
    )
    b: { to?: string },
  ) {
    return this.docs.sendReceipt(actor(), id, b.to);
  }
}

@Controller('public')
export class PublicDocumentsController {
  constructor(@Inject(DocumentsService) private readonly docs: DocumentsService) {}

  @Get('invoices/:token')
  @Public()
  @RateLimit({ name: 'public-invoice', limit: 60, windowSeconds: 60, by: 'ip' })
  invoice(@Param('token') token: string) {
    return this.docs.publicInvoice(token);
  }

  @Get('waybills/:token')
  @Public()
  @RateLimit({ name: 'public-waybill', limit: 60, windowSeconds: 60, by: 'ip' })
  waybill(@Param('token') token: string) {
    return this.docs.publicWaybill(token);
  }

  @Post('waybills/:token/confirm')
  @HttpCode(200)
  @Public()
  @RateLimit({ name: 'public-waybill-confirm', limit: 10, windowSeconds: 600, by: 'ip' })
  confirmWaybill(
    @Param('token') token: string,
    @Body(new ZodValidationPipe(scanDeliverSchema)) b: z.infer<typeof scanDeliverSchema>,
  ) {
    return this.docs.publicConfirmWaybill(token, b);
  }

  @Get('invoices/:token/logo')
  @Public()
  @RateLimit({ name: 'public-invoice-logo', limit: 60, windowSeconds: 60, by: 'ip' })
  async logo(@Param('token') token: string, @Res({ passthrough: true }) res: Response) {
    const l = await this.docs.publicLogo(token);
    res.setHeader('Content-Type', l.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    return new StreamableFile(l.content);
  }

  @Get('invoices/:token/pdf')
  @Public()
  @RateLimit({ name: 'public-invoice-pdf', limit: 30, windowSeconds: 60, by: 'ip' })
  async invoicePdf(@Param('token') token: string, @Res({ passthrough: true }) res: Response) {
    const { buffer, number } = await this.docs.publicInvoicePdf(token);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${safeFileName(`INVOICE-${number}`)}.pdf"`,
    );
    return new StreamableFile(buffer);
  }
}
