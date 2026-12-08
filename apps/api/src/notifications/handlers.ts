import { Inject, Injectable, Optional } from '@nestjs/common';
import { AttachmentsService } from '../attachments/attachments.service.js';
import type { Tx } from '../db/db.service.js';
import { WORKFLOWS } from '../workflow/definitions.js';
import { WorkflowService } from '../workflow/workflow.service.js';
import { WebhookDispatcher } from '../developer/webhook-dispatcher.js';
import { formatNaira } from './format.js';
import { NotificationsService } from './notifications.service.js';
import { membersWithPermission, type Recipient, userById } from './recipients.js';

export interface QueuedEvent {
  id: number;
  tenantId: string;
  type: string;
  aggregateId: string;
  payload: Record<string, any>;
}

@Injectable()
export class NotificationHandlers {
  constructor(
    @Inject(NotificationsService) private readonly notify: NotificationsService,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
    @Optional() @Inject(AttachmentsService) private readonly attachments?: AttachmentsService,
    @Optional() @Inject(WebhookDispatcher) private readonly webhooks?: WebhookDispatcher,
  ) {}

  async handle(tx: Tx, e: QueuedEvent): Promise<void> {
    if (e.type === 'webhook.deliver')
      return this.webhooks?.deliver(tx, e.tenantId, e.payload.deliveryId as string);
    if (e.type.startsWith('workflow.')) return this.onWorkflow(tx, e);
    if (e.type === 'org.member.role_changed') return this.onRoleChanged(tx, e);
    if (e.type === 'org.invitation.accepted') return this.onInvitationAccepted(tx, e);
    if (e.type.startsWith('billing.')) return this.onBilling(tx, e);
    if (e.type === 'inventory.low_stock') return this.onLowStock(tx, e);
    if (e.type === 'attachment.uploaded') return this.onAttachmentUploaded(tx, e);
    if (e.type === 'crm.activity_overdue') return this.onCrmActivityOverdue(tx, e);
    if (e.type === 'assets.maintenance_due') return this.onAssetMaintenanceDue(tx, e);
    // Unknown types are consumed and ignored, so the queue never grows with events nobody listens to.
  }

  // ------------------------------------------------------------ approvals

  private async eligibleApprovers(
    tx: Tx,
    docType: string,
    createdBy: string,
    exclude: string[],
  ): Promise<Recipient[]> {
    const def = WORKFLOWS[docType];
    const permission = def?.transitions.find((t) => t.approval)?.permission;
    if (!def || !permission) return [];
    const settings = await this.workflow.settingsFor(tx, docType);
    return (await membersWithPermission(tx, permission)).filter(
      (m) =>
        !(settings.separationOfDuties && m.userId === createdBy) &&
        !exclude.includes(m.userId) &&
        (!settings.approverRoleId || m.roleId === settings.approverRoleId),
    );
  }

  private async onWorkflow(tx: Tx, e: QueuedEvent): Promise<void> {
    const [, docType, action] = e.type.split('.');
    const def = WORKFLOWS[docType ?? ''];
    if (!def || !action) return;
    const p = e.payload;
    const what = `${def.label.toLowerCase()} "${p.title}"${p.amount ? ` (${formatNaira(p.amount)})` : ''}`;
    const author = await userById(tx, p.createdBy);

    if (action === 'submit') {
      for (const a of await this.eligibleApprovers(tx, docType!, p.createdBy, [])) {
        await this.notify.create(tx, e.tenantId, {
          userId: a.userId,
          email: a.email,
          category: 'approvals',
          title: `Approval needed: ${what}`,
          body: `${author?.name ?? 'A colleague'} is waiting for your decision.`,
          link: '/approvals',
          data: { instanceId: p.instanceId, docType },
          sourceEventId: e.id,
        });
      }
    } else if (action === 'approve' && p.to === 'pending_approval') {
      for (const a of await this.eligibleApprovers(tx, docType!, p.createdBy, [p.actorId])) {
        await this.notify.create(tx, e.tenantId, {
          userId: a.userId,
          email: a.email,
          category: 'approvals',
          title: `Second approval needed: ${what}`,
          body: `${p.approvals} of ${p.required} approvals given.`,
          link: '/approvals',
          data: { instanceId: p.instanceId, docType },
          sourceEventId: e.id,
        });
      }
    } else if (
      (action === 'approve' && ['approved', 'issued'].includes(p.to)) ||
      action === 'reject' ||
      action === 'request_changes'
    ) {
      if (!author) return;
      const approved = action === 'approve';
      await this.notify.create(tx, e.tenantId, {
        userId: author.userId,
        email: author.email,
        category: 'approvals',
        title: `${approved ? 'Approved' : action === 'reject' ? 'Rejected' : 'Changes requested'}: ${what}`,
        body: p.comment ? `Reviewer's note: ${p.comment}` : undefined,
        link: '/approvals',
        data: { instanceId: p.instanceId, docType },
        sourceEventId: e.id,
      });
    }
  }

  // ------------------------------------------------------------------ org

  private async onRoleChanged(tx: Tx, e: QueuedEvent): Promise<void> {
    const who = await userById(tx, e.payload.userId);
    if (!who) return;
    // A change to someone's access is a security matter: it is e-mailed whatever their preferences say.
    await this.notify.create(tx, e.tenantId, {
      userId: who.userId,
      email: who.email,
      category: 'security',
      title: 'Your access changed',
      body: `Your role is now ${e.payload.to}${e.payload.from ? ` (it was ${e.payload.from})` : ''}.`,
      link: '/profile',
      sourceEventId: e.id,
    });
  }

  private async onBilling(tx: Tx, e: QueuedEvent): Promise<void> {
    const p = e.payload;
    let title: string;
    let body: string;
    if (e.type === 'billing.payment_succeeded') {
      title = `Payment received: ${p.planName}`;
      body = `Invoice ${p.number} (${formatNaira(p.total)}) is paid.${p.periodEnd ? ` Your plan runs until ${String(p.periodEnd).slice(0, 10)}.` : ''}`;
    } else if (e.type === 'billing.status_changed') {
      if (p.downgradedTo) {
        title = 'Your free trial has ended';
        body =
          'You are now on Free Bookkeeping, so your books keep working at no cost. Choose a plan any time to get the other modules back; nothing has been deleted.';
      } else if (p.to === 'past_due') {
        title = 'Your subscription payment is overdue';
        body = `The company is view-only until payment is made.${p.graceEndsAt ? ` Pay by ${String(p.graceEndsAt).slice(0, 10)} to avoid expiry.` : ''}`;
      } else if (p.to === 'expired') {
        title = 'Your subscription has expired';
        body =
          'Access is paused until you renew. Your plan and records are kept, and you can renew, upgrade or downgrade in Plan and billing.';
      } else if (p.to === 'cancelled') {
        title = 'Your subscription has ended';
        body = 'As you asked, the subscription ended. Choose a plan any time to come back.';
      } else return;
    } else if (e.type === 'billing.reminder') {
      const [when, n] = String(p.kind).split('_');
      const days = Number(n);
      const what = p.trial ? 'free trial' : 'subscription';
      title =
        when === 'before'
          ? `Your ${what} ends in ${days} day${days === 1 ? '' : 's'}`
          : `Your ${what} ended ${days} day${days === 1 ? '' : 's'} ago`;
      body =
        when === 'before'
          ? 'Choose a plan to keep working without interruption.'
          : p.trial
            ? 'You are on Free Bookkeeping now. Choose a plan to get the other modules back.'
            : 'Access is paused until you renew in Plan and billing.';
    } else return;
    for (const m of await membersWithPermission(tx, 'billing:subscription:approve')) {
      await this.notify.create(tx, e.tenantId, {
        userId: m.userId,
        email: m.email,
        category: 'billing',
        title,
        body,
        link: '/billing',
        sourceEventId: e.id,
      });
    }
  }

  private async onLowStock(tx: Tx, e: QueuedEvent): Promise<void> {
    const p = e.payload;
    for (const m of await membersWithPermission(tx, 'inventory:item:read')) {
      await this.notify.create(tx, e.tenantId, {
        userId: m.userId,
        email: m.email,
        category: 'reminders',
        title: `Low stock: ${p.itemName}`,
        body: `${p.itemName} is down to ${p.onHand}${p.unit ? ` ${p.unit}` : ''} (reorder level: ${p.reorderLevel}${p.unit ? ` ${p.unit}` : ''}).`,
        link: '/inventory',
        data: { itemId: p.itemId },
        sourceEventId: e.id,
      });
    }
  }

  private async onInvitationAccepted(tx: Tx, e: QueuedEvent): Promise<void> {
    const inviter = await userById(tx, e.payload.invitedBy);
    if (!inviter) return;
    await this.notify.create(tx, e.tenantId, {
      userId: inviter.userId,
      email: inviter.email,
      category: 'system',
      title: `${e.payload.email} accepted your invitation`,
      link: '/settings/users',
      sourceEventId: e.id,
    });
  }

  private async onAttachmentUploaded(tx: Tx, e: QueuedEvent): Promise<void> {
    if (!this.attachments) return;
    const res = await this.attachments.scanIn(tx, e.aggregateId);
    if (res.status === 'infected' && res.uploadedBy) {
      const uploader = await userById(tx, res.uploadedBy);
      if (!uploader) return;
      await this.notify.create(tx, e.tenantId, {
        userId: uploader.userId,
        email: uploader.email,
        category: 'security',
        title: `File quarantined: ${res.fileName ?? 'document'}`,
        body: `Malware was detected (${res.signature ?? 'threat'}). The file was quarantined and removed from storage.`,
        link: '/notifications',
        data: { attachmentId: e.aggregateId, signature: res.signature },
        sourceEventId: e.id,
      });
    }
  }

  private async onCrmActivityOverdue(tx: Tx, e: QueuedEvent): Promise<void> {
    const p = e.payload;
    const owner = p.ownerId ? await userById(tx, p.ownerId) : null;
    const recipients = owner ? [owner] : await membersWithPermission(tx, 'crm:lead:read');
    for (const m of recipients) {
      await this.notify.create(tx, e.tenantId, {
        userId: m.userId,
        email: m.email,
        category: 'reminders',
        title: `Overdue CRM task: ${p.subject ?? 'Follow-up'}`,
        body: p.dueAt
          ? `Was due on ${String(p.dueAt).slice(0, 10)}.`
          : 'This follow-up is past due.',
        link: '/crm/activities',
        data: { activityId: e.aggregateId },
        sourceEventId: e.id,
      });
    }
  }

  private async onAssetMaintenanceDue(tx: Tx, e: QueuedEvent): Promise<void> {
    const p = e.payload;
    for (const m of await membersWithPermission(tx, 'assets:asset:edit')) {
      await this.notify.create(tx, e.tenantId, {
        userId: m.userId,
        email: m.email,
        category: 'reminders',
        title: `Maintenance due: ${p.assetCode ?? ''} ${p.assetName ?? 'Fixed asset'}`.trim(),
        body: p.nextDueDate
          ? `Scheduled maintenance is due on ${String(p.nextDueDate).slice(0, 10)}.`
          : 'Scheduled maintenance is due.',
        link: `/assets/${e.aggregateId}`,
        data: { assetId: e.aggregateId },
        sourceEventId: e.id,
      });
    }
  }
}
