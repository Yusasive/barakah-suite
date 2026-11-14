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
import { TenantMember } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { AttachmentsService, MAX_ATTACHMENT_BASE64 } from './attachments.service.js';

const uuid = new ParseUUIDPipe();
const fileSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    dataBase64: z.string().min(1).max(MAX_ATTACHMENT_BASE64),
  })
  .strict();

/** Documents on a record. Who may look or add is decided per record type in the service (permission of the record itself). */
@Controller('attachments')
@TenantMember()
export class AttachmentsController {
  constructor(@Inject(AttachmentsService) private readonly svc: AttachmentsService) {}

  @Get(':type/:id')
  list(@Param('type') type: string, @Param('id', uuid) id: string) {
    return this.svc.list(type, id);
  }

  @Post(':type/:id')
  add(
    @Param('type') type: string,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(fileSchema)) b: z.infer<typeof fileSchema>,
  ) {
    return this.svc.add(type, id, b);
  }

  @Get(':type/:id/:attId')
  async download(
    @Param('type') type: string,
    @Param('id', uuid) id: string,
    @Param('attId', uuid) attId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.svc.download(type, id, attId);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${f.fileName.replace(/[^\w. -]/g, '_')}"`,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(f.content);
  }

  @Delete(':type/:id/:attId')
  @HttpCode(204)
  async remove(
    @Param('type') type: string,
    @Param('id', uuid) id: string,
    @Param('attId', uuid) attId: string,
  ) {
    await this.svc.remove(type, id, attId);
  }
}
