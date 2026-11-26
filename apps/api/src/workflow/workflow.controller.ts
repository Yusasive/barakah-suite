import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { transitionSchema, workflowActionParam, workflowSettingsSchema } from '@barakah/contracts';
import type { z } from 'zod';
import { RequirePermission, TenantMember } from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { DbService } from '../db/db.service.js';
import { WORKFLOWS } from './definitions.js';
import { type WorkflowActor, WorkflowService } from './workflow.service.js';

function actor(): WorkflowActor {
  const c = currentContext();
  if (!c?.userId || !c.tenantId || !c.permissions)
    throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
  return {
    userId: c.userId,
    tenantId: c.tenantId,
    permissions: c.permissions,
    branchScope: c.branchScope,
    roleId: c.roleId,
    roleKey: c.roleKey,
  };
}

@Controller('workflow')
export class WorkflowController {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(WorkflowService) private readonly wf: WorkflowService,
  ) {}

  /** Everything waiting for me to approve (PRD WF-003). */
  @Get('inbox')
  @TenantMember()
  inbox() {
    const a = actor();
    return this.db.forTenant(a.tenantId, (tx) => this.wf.inbox(tx, a));
  }

  @Get('mine')
  @TenantMember()
  mine() {
    const a = actor();
    return this.db.forTenant(a.tenantId, (tx) => this.wf.mine(tx, a));
  }

  @Get('definitions')
  @TenantMember()
  async definitions() {
    const a = actor();
    const enabled = await this.db.forTenant(a.tenantId, async (tx) => {
      const out = new Map<string, boolean>();
      for (const d of Object.values(WORKFLOWS))
        out.set(d.docType, await this.wf.isEnabled(tx, d.docType));
      return out;
    });
    return {
      workflows: Object.values(WORKFLOWS).map((d) => ({
        docType: d.docType,
        label: d.label,
        states: d.states,
        configurable: d.configurable,
        /** Whether this company has approval switched on for new documents of this kind. */
        enabled: enabled.get(d.docType) ?? true,
        actions: d.transitions
          .filter((t) => !t.system)
          .map((t) => ({
            action: t.action,
            from: t.from,
            to: t.to,
            requireComment: !!t.requireComment,
          })),
      })),
    };
  }

  @Get('instances/:id')
  @TenantMember()
  get(@Param('id', new ParseUUIDPipe()) id: string) {
    const a = actor();
    return this.db.forTenant(a.tenantId, (tx) => this.wf.get(tx, a, id));
  }

  @Post('instances/:id/:action')
  @HttpCode(200)
  @TenantMember()
  act(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('action', new ZodValidationPipe(workflowActionParam)) action: string,
    @Body(new ZodValidationPipe(transitionSchema)) body: z.infer<typeof transitionSchema>,
  ) {
    const a = actor();
    return this.db.forTenant(a.tenantId, (tx) => this.wf.transition(tx, a, id, action, body));
  }

  @Get('settings')
  @RequirePermission('org:settings:read')
  settings() {
    const a = actor();
    return this.db.forTenant(a.tenantId, (tx) => this.wf.listSettings(tx));
  }

  @Put('settings/:docType')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  async updateSettings(
    @Param('docType', new ZodValidationPipe(workflowActionParam)) docType: string,
    @Body(new ZodValidationPipe(workflowSettingsSchema))
    body: z.infer<typeof workflowSettingsSchema>,
  ) {
    const a = actor();
    await this.db.forTenant(a.tenantId, (tx) => this.wf.updateSettings(tx, a, docType, body));
  }
}
