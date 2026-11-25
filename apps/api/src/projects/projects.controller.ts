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
import {
  budgetCeilingSchema,
  linkProjectDocumentSchema,
  projectBudgetLineSchema,
  projectSchema,
  projectTaskSchema,
  projectTimesheetSchema,
  updateProjectSchema,
  updateProjectTaskSchema,
} from '@barakah/contracts';
import { RequireModule, RequirePermission } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { actor } from '../org/org.guards.js';
import { ExportService } from '../reports/export.service.js';
import { ProjectsService } from './projects.service.js';

const uuid = new ParseUUIDPipe();

@Controller('projects')
@RequireModule('projects')
export class ProjectsController {
  constructor(
    @Inject(ProjectsService) private readonly svc: ProjectsService,
    @Inject(ExportService) private readonly exp: ExportService,
  ) {}

  @Get('settings/ceiling')
  @RequirePermission('projects:project:read')
  getCeiling() {
    return this.svc.getBudgetCeiling(actor().tenantId);
  }

  @Patch('settings/ceiling')
  @RequirePermission('projects:project:approve')
  setCeiling(
    @Body(new ZodValidationPipe(budgetCeilingSchema))
    body: ReturnType<typeof budgetCeilingSchema.parse>,
  ) {
    return this.svc.setBudgetCeiling(actor(), body);
  }

  @Get('reports/profitability')
  @RequirePermission('projects:project:read')
  async reportProfitability(
    @Query('status') status: string | undefined,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = actor();
    if (format === 'xlsx' || format === 'pdf') {
      if (!a.permissions.has('projects:project:export')) {
        throw new DomainError('FORBIDDEN', 403, 'You do not have permission to export this');
      }
      const doc = await this.svc.profitabilityDoc(a.tenantId, status || undefined, a.branchScope);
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
    return this.svc.profitability(a.tenantId, status || undefined, a.branchScope);
  }

  @Get()
  @RequirePermission('projects:project:read')
  list(
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const a = actor();
    return this.svc.listProjects(
      a.tenantId,
      {
        status: status || undefined,
        search: search || undefined,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      },
      a.branchScope,
    );
  }

  @Post()
  @RequirePermission('projects:project:create')
  create(@Body(new ZodValidationPipe(projectSchema)) body: ReturnType<typeof projectSchema.parse>) {
    return this.svc.createProject(actor(), body);
  }

  @Get(':id')
  @RequirePermission('projects:project:read')
  get(@Param('id', uuid) id: string) {
    const a = actor();
    return this.svc.getProject(a.tenantId, id, a.branchScope);
  }

  @Patch(':id')
  @RequirePermission('projects:project:edit')
  update(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateProjectSchema))
    body: ReturnType<typeof updateProjectSchema.parse>,
  ) {
    return this.svc.updateProject(actor(), id, body);
  }

  @Post(':id/budget-lines')
  @RequirePermission('projects:project:edit')
  addBudgetLine(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(projectBudgetLineSchema))
    body: ReturnType<typeof projectBudgetLineSchema.parse>,
  ) {
    return this.svc.addBudgetLine(actor(), id, body);
  }

  @Delete(':id/budget-lines/:lineId')
  @RequirePermission('projects:project:edit')
  deleteBudgetLine(@Param('id', uuid) id: string, @Param('lineId', uuid) lineId: string) {
    return this.svc.deleteBudgetLine(actor(), id, lineId);
  }

  @Post(':id/tasks')
  @RequirePermission('projects:project:edit')
  addTask(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(projectTaskSchema))
    body: ReturnType<typeof projectTaskSchema.parse>,
  ) {
    return this.svc.addTask(actor(), id, body);
  }

  @Patch(':id/tasks/:taskId')
  @RequirePermission('projects:project:edit')
  updateTask(
    @Param('id', uuid) id: string,
    @Param('taskId', uuid) taskId: string,
    @Body(new ZodValidationPipe(updateProjectTaskSchema))
    body: ReturnType<typeof updateProjectTaskSchema.parse>,
  ) {
    return this.svc.updateTask(actor(), id, taskId, body);
  }

  @Delete(':id/tasks/:taskId')
  @RequirePermission('projects:project:edit')
  deleteTask(@Param('id', uuid) id: string, @Param('taskId', uuid) taskId: string) {
    return this.svc.deleteTask(actor(), id, taskId);
  }

  @Post(':id/timesheets')
  @RequirePermission('projects:project:edit')
  addTimesheet(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(projectTimesheetSchema))
    body: ReturnType<typeof projectTimesheetSchema.parse>,
  ) {
    return this.svc.addTimesheet(actor(), id, body);
  }

  @Delete(':id/timesheets/:timesheetId')
  @RequirePermission('projects:project:edit')
  deleteTimesheet(@Param('id', uuid) id: string, @Param('timesheetId', uuid) timesheetId: string) {
    return this.svc.deleteTimesheet(actor(), id, timesheetId);
  }

  @Post(':id/link-document')
  @HttpCode(200)
  @RequirePermission('projects:project:edit')
  linkDocument(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(linkProjectDocumentSchema))
    body: ReturnType<typeof linkProjectDocumentSchema.parse>,
  ) {
    return this.svc.linkDocument(actor(), id, body);
  }

  @Post(':id/unlink-document')
  @HttpCode(200)
  @RequirePermission('projects:project:edit')
  unlinkDocument(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(linkProjectDocumentSchema))
    body: ReturnType<typeof linkProjectDocumentSchema.parse>,
  ) {
    return this.svc.unlinkDocument(actor(), id, body);
  }
}
