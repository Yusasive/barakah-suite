import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { TenantMember } from '../access/require.decorators.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { DocumentsService } from './documents.service.js';

const uuid = new ParseUUIDPipe();

const createFolderSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    parentId: z.string().uuid().optional(),
  })
  .strict();

const createDocSchema = z
  .object({
    folderId: z.string().uuid().optional(),
    title: z.string().trim().min(2).max(160),
    fileName: z.string().trim().min(1).max(180),
    mimeType: z.string().trim().min(3).max(120),
    contentBase64: z.string().min(4).max(7_500_000),
    category: z.string().trim().min(2).max(60).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    relatedEntityType: z.string().trim().max(60).optional(),
    relatedEntityId: z.string().uuid().optional(),
  })
  .strict();

const versionDocSchema = z
  .object({
    fileName: z.string().trim().min(1).max(180).optional(),
    mimeType: z.string().trim().min(3).max(120).optional(),
    contentBase64: z.string().min(4).max(7_500_000),
  })
  .strict();

@Controller('documents')
@TenantMember()
export class DocumentsController {
  constructor(@Inject(DocumentsService) private readonly svc: DocumentsService) {}

  @Get()
  list(
    @Query('folderId') folderId?: string,
    @Query('category') category?: string,
    @Query('search') search?: string,
  ) {
    return this.svc.list(actor().tenantId, {
      folderId: folderId || undefined,
      category: category || undefined,
      search: search || undefined,
    });
  }

  @Post('folders')
  createFolder(
    @Body(new ZodValidationPipe(createFolderSchema)) body: z.infer<typeof createFolderSchema>,
  ) {
    const a = actor();
    return this.svc.createFolder(a.tenantId, a.userId, body);
  }

  @Post()
  create(@Body(new ZodValidationPipe(createDocSchema)) body: z.infer<typeof createDocSchema>) {
    const a = actor();
    return this.svc.createDocument(a.tenantId, a.userId, body);
  }

  @Post(':id/versions')
  uploadVersion(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(versionDocSchema)) body: z.infer<typeof versionDocSchema>,
  ) {
    const a = actor();
    return this.svc.uploadNewVersion(a.tenantId, a.userId, id, body);
  }

  @Get(':id/download')
  async download(@Param('id', uuid) id: string, @Res() res: Response) {
    const file = await this.svc.download(actor().tenantId, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }
}
