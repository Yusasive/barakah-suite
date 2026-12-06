import { createHash } from 'node:crypto';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  NotFoundException,
  Patch,
  Post,
  Put,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  acceptInvitationSchema,
  branchSchema,
  companyProfileSchema,
  companySettingsSchema,
  documentSettingsSchema,
  createRoleSchema,
  inviteSchema,
  updateBranchSchema,
  updateMemberSchema,
  updateRoleSchema,
} from '@barakah/contracts';
import { z } from 'zod';
import {
  AllowWhenReadOnly,
  AuthenticatedOnly,
  RequirePermission,
  TenantMember,
} from '../access/require.decorators.js';
import { DomainError } from '../common/domain-error.js';
import { currentContext } from '../common/request-context.js';
import { Public } from '../common/public.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { RateLimit } from '../security/rate-limit.decorator.js';
import { OrgService } from './org.service.js';

const logoSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    dataBase64: z.string().min(1).max(2_796_204),
  })
  .strict();

const uuid = new ParseUUIDPipe();
const acceptAsMeSchema = z.object({ token: z.string().min(40).max(200) });

@Controller('org')
export class OrgController {
  constructor(@Inject(OrgService) private readonly org: OrgService) {}

  // ---- roles
  @Get('permissions')
  @RequirePermission('org:role:read')
  permissions() {
    return this.org.permissionCatalogue();
  }

  @Get('roles')
  @RequirePermission('org:role:read')
  roles() {
    return this.org.listRoles();
  }

  @Get('roles/:id')
  @RequirePermission('org:role:read')
  role(@Param('id', uuid) id: string) {
    return this.org.getRole(id);
  }

  @Post('roles')
  @RequirePermission('org:role:create')
  createRole(@Body(new ZodValidationPipe(createRoleSchema)) b: z.infer<typeof createRoleSchema>) {
    return this.org.createRole(b);
  }

  @Patch('roles/:id')
  @HttpCode(200)
  @RequirePermission('org:role:edit')
  updateRole(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateRoleSchema)) b: z.infer<typeof updateRoleSchema>,
  ) {
    return this.org.updateRole(id, b);
  }

  @Delete('roles/:id')
  @HttpCode(204)
  @RequirePermission('org:role:delete')
  async deleteRole(@Param('id', uuid) id: string) {
    await this.org.deleteRole(id);
  }

  // ---- members
  @Get('users/:userId/avatar')
  @RequirePermission('org:user:read')
  async memberAvatar(
    @Param('userId', uuid) userId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const a = await this.org.getMemberAvatar(userId);
    if (!a) throw new NotFoundException('No picture');
    const etag = `"avatar-${a.version}"`;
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

  @Get('users')
  @RequirePermission('org:user:read')
  members() {
    return this.org.listMembers();
  }

  @Patch('users/:id')
  @HttpCode(200)
  @RequirePermission('org:user:edit')
  updateMember(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateMemberSchema)) b: z.infer<typeof updateMemberSchema>,
  ) {
    return this.org.updateMember(id, b);
  }

  @Post('users/:id/deactivate')
  @HttpCode(204)
  @RequirePermission('org:user:edit')
  async deactivate(@Param('id', uuid) id: string) {
    await this.org.setMemberStatus(id, 'deactivated');
  }

  @Post('users/:id/reactivate')
  @HttpCode(204)
  @RequirePermission('org:user:edit')
  async reactivate(@Param('id', uuid) id: string) {
    await this.org.setMemberStatus(id, 'active');
  }

  // ---- invitations
  @Get('invitations')
  @RequirePermission('org:user:read')
  invitations() {
    return this.org.listInvitations();
  }

  @Post('invitations')
  @RequirePermission('org:user:create')
  invite(@Body(new ZodValidationPipe(inviteSchema)) b: z.infer<typeof inviteSchema>) {
    return this.org.invite(b);
  }

  @Delete('invitations/:id')
  @HttpCode(204)
  @RequirePermission('org:user:edit')
  async revoke(@Param('id', uuid) id: string) {
    await this.org.revokeInvitation(id);
  }

  @Public()
  @RateLimit({ name: 'invite-accept', limit: 20, windowSeconds: 600, by: 'ip' })
  @Post('invitations/accept')
  accept(
    @Body(new ZodValidationPipe(acceptInvitationSchema)) b: z.infer<typeof acceptInvitationSchema>,
  ) {
    return this.org.acceptInvitation(b);
  }

  @AuthenticatedOnly()
  @RateLimit({ name: 'invite-accept', limit: 20, windowSeconds: 600, by: 'ip' })
  @Post('invitations/accept-as-me')
  @HttpCode(200)
  acceptAsMe(@Body(new ZodValidationPipe(acceptAsMeSchema)) b: z.infer<typeof acceptAsMeSchema>) {
    const userId = currentContext()?.userId;
    if (!userId) throw new DomainError('UNAUTHENTICATED', 401, 'Sign in to continue');
    return this.org.acceptInvitation({ token: b.token }, userId);
  }

  // ---- branches
  @Get('branches')
  @RequirePermission('org:branch:read')
  branches() {
    return this.org.listBranches();
  }

  @Post('branches')
  @RequirePermission('org:branch:create')
  createBranch(@Body(new ZodValidationPipe(branchSchema)) b: z.infer<typeof branchSchema>) {
    return this.org.createBranch(b);
  }

  @Patch('branches/:id')
  @HttpCode(204)
  @RequirePermission('org:branch:edit')
  async updateBranch(
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateBranchSchema)) b: z.infer<typeof updateBranchSchema>,
  ) {
    await this.org.updateBranch(id, b);
  }

  // ---- company profile and settings
  @Get('profile')
  @RequirePermission('org:settings:read')
  profile() {
    return this.org.getProfile();
  }

  @Patch('profile')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  async updateProfile(
    @Body(new ZodValidationPipe(companyProfileSchema)) b: z.infer<typeof companyProfileSchema>,
  ) {
    await this.org.updateProfile(b);
  }

  @Put('logo')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  async setLogo(@Body(new ZodValidationPipe(logoSchema)) b: z.infer<typeof logoSchema>) {
    await this.org.setLogo(b);
  }

  @Delete('logo')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  async removeLogo() {
    await this.org.removeLogo();
  }

  @Get('logo')
  @RequirePermission('org:settings:read')
  async logo(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const l = await this.org.getLogo();
    if (!l) throw new NotFoundException('No logo');
    const etag = `"logo-${createHash('sha256').update(l.content).digest('hex').slice(0, 16)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300, must-revalidate');
    if (req.header('if-none-match') === etag) {
      res.status(304);
      return;
    }
    res.setHeader('Content-Type', l.mime);
    return new StreamableFile(l.content);
  }

  @Get('document-branding')
  @TenantMember()
  documentBranding() {
    return this.org.getDocumentBranding();
  }

  @Get('document-settings')
  @RequirePermission('org:settings:read')
  documentSettings() {
    return this.org.getDocumentSettings();
  }

  @Patch('document-settings')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  async updateDocumentSettings(
    @Body(new ZodValidationPipe(documentSettingsSchema)) b: z.infer<typeof documentSettingsSchema>,
  ) {
    await this.org.updateDocumentSettings(b);
  }

  @Get('settings')
  @RequirePermission('org:settings:read')
  settings() {
    return this.org.getSettings();
  }

  @Patch('settings')
  @HttpCode(204)
  @RequirePermission('org:settings:edit')
  async updateSettings(
    @Body(new ZodValidationPipe(companySettingsSchema)) b: z.infer<typeof companySettingsSchema>,
  ) {
    await this.org.updateSettings(b);
  }

  // FEAT-08: where members are signed in, and ending a sign-in
  @Get('sessions')
  @RequirePermission('org:user:read')
  teamSessions() {
    return this.org.teamSessions();
  }

  @Post('sessions/:id/end')
  @HttpCode(200)
  @RequirePermission('org:user:edit')
  @AllowWhenReadOnly()
  endTeamSession(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.org.endTeamSession(id);
  }
}
