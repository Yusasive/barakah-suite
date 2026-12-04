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
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  assetCategorySchema,
  assetImportSchema,
  depreciationRunSchema,
  disposeAssetSchema,
  fixedAssetSchema,
  maintenanceLogSchema,
  transferAssetSchema,
  updateAssetCategorySchema,
  updateFixedAssetSchema,
} from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { ExportService } from '../reports/export.service.js';
import { AssetsService } from './assets.service.js';

const uuid = new ParseUUIDPipe();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An optional id in the query string must be a UUID when given. */
function assertUuid(v: string | undefined) {
  if (v && !UUID_RE.test(v)) throw new DomainError('VALIDATION_FAILED', 422, 'Invalid id');
}

@Controller('assets')
@RequireModule('assets')
export class AssetsController {
  constructor(
    @Inject(AssetsService) private readonly svc: AssetsService,
    @Inject(ExportService) private readonly exp: ExportService,
  ) {}

  // ---------------------------------------------------------------- categories (FA-002)

  @Get('categories')
  @RequirePermission('assets:asset:read')
  listCategories() {
    return this.svc.listCategories(actor().tenantId);
  }

  @Post('categories')
  @RequirePermission('assets:asset:create')
  createCategory(
    @Body(new ZodValidationPipe(assetCategorySchema))
    body: ReturnType<typeof assetCategorySchema.parse>,
  ) {
    return this.svc.createCategory(actor(), body);
  }

  @Patch('categories/:id')
  @RequirePermission('assets:asset:edit')
  updateCategory(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateAssetCategorySchema))
    body: ReturnType<typeof updateAssetCategorySchema.parse>,
  ) {
    return this.svc.updateCategory(actor(), id, body);
  }

  // ---------------------------------------------------------------- register (FA-001, FA-005)

  @Get()
  @RequirePermission('assets:asset:read')
  listAssets(
    @Query('status') status?: string,
    @Query('categoryId') categoryId?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const a = actor();
    return this.svc.listAssets(
      a.tenantId,
      {
        status: status || undefined,
        categoryId: categoryId || undefined,
        search: search || undefined,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      },
      a.branchScope,
    );
  }

  @Post()
  @RequirePermission('assets:asset:create')
  createAsset(
    @Body(new ZodValidationPipe(fixedAssetSchema)) body: ReturnType<typeof fixedAssetSchema.parse>,
  ) {
    return this.svc.createAsset(actor(), body);
  }

  // ---------------------------------------------------------------- tag codes (labelling)

  /** Is this tag code free? If not, which asset holds it (only if this person may see that asset). */
  @Get('tags/check')
  @RequirePermission('assets:asset:read')
  checkTag(@Query('code') code?: string, @Query('exceptId') exceptId?: string) {
    assertUuid(exceptId);
    return this.svc.checkTag(actor(), code ?? '', exceptId || undefined);
  }

  /** The next free tag code for an unlabelled item, e.g. LAP-0043. */
  @Get('tags/suggest')
  @RequirePermission('assets:asset:read')
  suggestTag(@Query('prefix') prefix?: string, @Query('categoryId') categoryId?: string) {
    assertUuid(categoryId);
    return this.svc.suggestTag(actor(), {
      prefix: prefix || undefined,
      categoryId: categoryId || undefined,
    });
  }

  /** The asset a label belongs to: what a scanned QR label opens. */
  @Get('by-tag')
  @RequirePermission('assets:asset:read')
  getByTag(@Query('code') code?: string) {
    return this.svc.getAssetByTag(actor(), code ?? '');
  }

  @Post('import')
  @HttpCode(200)
  @RequirePermission('assets:asset:create')
  importAssets(
    @Body(new ZodValidationPipe(assetImportSchema))
    body: ReturnType<typeof assetImportSchema.parse>,
  ) {
    return this.svc.importCsv(actor(), body);
  }

  @Get('depreciation-runs')
  @RequirePermission('assets:asset:read')
  listDepreciationRuns() {
    return this.svc.listDepreciationRuns(actor().tenantId);
  }

  @Get('depreciation-runs/:id')
  @RequirePermission('assets:asset:read')
  getDepreciationRun(@Param('id', uuid) id: string) {
    return this.svc.getDepreciationRun(actor().tenantId, id);
  }

  @Post('depreciation-runs')
  @HttpCode(200)
  @RequirePermission('assets:asset:approve')
  runDepreciation(
    @Body(new ZodValidationPipe(depreciationRunSchema))
    body: ReturnType<typeof depreciationRunSchema.parse>,
  ) {
    return this.svc.runDepreciation(actor(), body);
  }

  @Get('maintenance-due')
  @RequirePermission('assets:asset:read')
  maintenanceDue() {
    const a = actor();
    return this.svc.maintenanceDue(a.tenantId, a.branchScope);
  }

  @Get('reports/summary')
  @RequirePermission('assets:asset:read')
  async reportSummary(
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    if (format === 'xlsx' || format === 'pdf') {
      if (!a.permissions.has('assets:asset:export')) {
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      }
      const doc = await this.svc.summaryDoc(a.tenantId, a.branchScope);
      const buf =
        format === 'xlsx' ? await this.exp.xlsx(doc) : await this.exp.pdf(doc, new Date());
      res
        .setHeader(
          'Content-Type',
          format === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf',
        )
        .setHeader('Content-Disposition', `attachment; filename="${doc.slug}.${format}"`)
        .send(buf);
      return;
    }
    return this.svc.summary(a.tenantId, a.branchScope);
  }

  @Get(':id')
  @RequirePermission('assets:asset:read')
  getAsset(@Param('id', uuid) id: string) {
    const a = actor();
    return this.svc.getAsset(a.tenantId, id, a.branchScope);
  }

  @Patch(':id')
  @RequirePermission('assets:asset:edit')
  updateAsset(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateFixedAssetSchema))
    body: ReturnType<typeof updateFixedAssetSchema.parse>,
  ) {
    return this.svc.updateAsset(actor(), id, body);
  }

  @Post(':id/dispose')
  @HttpCode(200)
  @RequirePermission('assets:asset:approve')
  disposeAsset(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(disposeAssetSchema))
    body: ReturnType<typeof disposeAssetSchema.parse>,
  ) {
    return this.svc.disposeAsset(actor(), id, body);
  }

  @Post(':id/transfer')
  @HttpCode(200)
  @RequirePermission('assets:asset:edit')
  transferAsset(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(transferAssetSchema))
    body: ReturnType<typeof transferAssetSchema.parse>,
  ) {
    return this.svc.transferAsset(actor(), id, body);
  }

  @Post(':id/maintenance')
  @RequirePermission('assets:asset:edit')
  addMaintenance(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(maintenanceLogSchema))
    body: ReturnType<typeof maintenanceLogSchema.parse>,
  ) {
    return this.svc.addMaintenance(actor(), id, body);
  }
}
