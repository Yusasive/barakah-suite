import { createHmac, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { randomToken, safeEqual, sha256Hex } from '../auth/crypto.js';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';
import { DbService, type Tx } from '../db/db.service.js';
import { MailService } from '../notifications/email.service.js';
import { type DocLayout, qty, renderDocument } from './document-pdf.js';
import { SalesService } from './sales.service.js';
import { WaybillsService } from './waybills.service.js';
import { formatKobo, safeFileName } from '../reports/table-doc.js';
import { EntitlementsService } from '../access/entitlements.service.js';
import { loadDocumentSettings } from './document-settings.js';
import { fail } from './shared.js';

function qrText(
  company: string,
  kind: string,
  number: string | null,
  date: string,
  amount: bigint,
  extra: Record<string, bigint> = {},
): string {
  return [
    `${company}`,
    `${kind} ${number ?? 'DRAFT'}`,
    `Date: ${date}`,
    `Amount: NGN ${formatKobo(amount)}`,
    ...Object.entries(extra).map(([k, v]) => `${k}: NGN ${formatKobo(v)}`),
    'Barakah Suite',
  ].join('\n');
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const WAYBILL_TOKEN = new RegExp(`^(${UUID})\\.(${UUID})\\.([A-Za-z0-9_-]{32})$`, 'i');

const TOKEN_FORMAT =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[A-Za-z0-9_-]{20,64}$/i;
const money = (v: unknown) => formatKobo(BigInt(String(v)));
const METHOD: Record<string, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  cheque: 'Cheque',
  card: 'Card',
  pos: 'POS',
  mobile_money: 'Mobile money',
};

interface Company {
  name: string;
  lines: string[];
  bank: { title: string; lines: string[] } | undefined;
  logo: Buffer | undefined;
}

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(SalesService) private readonly sales: SalesService,
    @Inject(WaybillsService) private readonly waybills: WaybillsService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
    @Inject(EntitlementsService) private readonly entitlements: EntitlementsService,
  ) {}

  private async company(
    tx: Tx,
    branchId?: string | null,
  ): Promise<Company & { phone: string | null; email: string | null; address: string | null }> {
    const t = (await tx.query(`SELECT name, address, state, phone, email FROM tenants LIMIT 1`))
      .rows[0];
    const br = branchId
      ? (
          await tx.query(
            `SELECT name, is_default, address, phone, email, bank_account_id FROM branches WHERE id=$1`,
            [branchId],
          )
        ).rows[0]
      : undefined;
    const b = (
      br?.bank_account_id
        ? await tx.query(
            `SELECT name, bank_name, account_number FROM bank_accounts WHERE id=$1 AND account_number IS NOT NULL`,
            [br.bank_account_id],
          )
        : await tx.query(
            `SELECT name, bank_name, account_number FROM bank_accounts WHERE is_default AND account_number IS NOT NULL`,
          )
    ).rows[0];
    if (br && !br.is_default && (br.address || br.phone || br.email)) {
      t.address = br.address ?? t.address;
      t.state = br.address ? null : t.state;
      t.phone = br.phone ?? t.phone;
      t.email = br.email ?? t.email;
    }
    const logo = (await tx.query(`SELECT content FROM tenant_logos`)).rows[0]?.content as
      | Buffer
      | undefined;
    const lines = [
      ...(br && !br.is_default ? [`${br.name} branch`] : []),
      [t.address, t.state].filter(Boolean).join(', '),
      [t.phone, t.email].filter(Boolean).join('  ·  '),
    ].filter(Boolean);
    return {
      name: t.name,
      logo,
      lines,
      phone: t.phone,
      email: t.email,
      address: [t.address, t.state].filter(Boolean).join(', ') || null,
      bank: b
        ? {
            title: 'Payment details',
            lines: [
              b.bank_name ? `Bank: ${b.bank_name}` : null,
              `Account name: ${t.name}`,
              `Account number: ${b.account_number}`,
            ].filter(Boolean) as string[],
          }
        : undefined,
    };
  }

  private async party(tx: Tx, contactId: string) {
    const c = (
      await tx.query(`SELECT name, address, email, phone, tax_id FROM contacts WHERE id=$1`, [
        contactId,
      ])
    ).rows[0];
    return [
      c.name,
      c.address,
      [c.phone, c.email].filter(Boolean).join('  ·  '),
      c.tax_id ? `Tax ID: ${c.tax_id}` : null,
    ].filter(Boolean) as string[];
  }

  /**
   * Whether an invoice will print anywhere for the customer to pay: payment details typed in
   * Invoice settings (paid plans) or a bank account with an account number, the company's default
   * one or one a branch uses.
   */
  async paymentDetailsReady(tenantId: string): Promise<boolean> {
    return this.db.forTenant(tenantId, async (tx) => {
      const { settings } = await loadDocumentSettings(tx, this.entitlements);
      if (settings.paymentDetails?.trim()) return true;
      const r = await tx.query(
        `SELECT 1 FROM bank_accounts b
          WHERE b.account_number IS NOT NULL
            AND (b.is_default OR EXISTS (SELECT 1 FROM branches br WHERE br.bank_account_id = b.id))
          LIMIT 1`,
      );
      return r.rows.length > 0;
    });
  }

  // ----------------------------------------------------------------- layouts

  private async look(tx: Tx) {
    const { settings } = await loadDocumentSettings(tx, this.entitlements);
    return {
      settings,
      base: { template: settings.template, branding: settings.showBranding } as Pick<
        DocLayout,
        'template' | 'branding'
      >,
    };
  }

  async invoiceLayout(tenantId: string, id: string): Promise<DocLayout> {
    const inv = await this.sales.get(tenantId, id);
    return this.db.forTenant(tenantId, async (tx) => {
      const co = await this.company(tx, inv.branchId);
      const { settings, base } = await this.look(tx);
      const discount = BigInt(inv.totals.discount);
      const settled = BigInt(inv.settled);
      const full = await this.party(tx, inv.contact.id);
      // addressed to one of the customer's sites: the site's address and contact replace the head office's
      const party = inv.location
        ? ([
            full[0],
            inv.location.label,
            inv.location.address,
            [inv.location.contactPerson, inv.location.phone].filter(Boolean).join('  ·  ') || null,
            ...full.filter((l) => l.startsWith('Tax ID')),
          ].filter(Boolean) as string[])
        : full;
      const issued = inv.status !== 'draft' && inv.status !== 'cancelled';
      // typed payment details win; otherwise the (branch's or company's) bank account
      const typed = settings.paymentDetails
        ?.split(/\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const payLines = typed?.length ? typed : (co.bank?.lines ?? []);
      return {
        ...base,
        company: { name: co.name, lines: co.lines, logo: co.logo },
        kind: 'INVOICE',
        number: inv.number,
        status: inv.status,
        watermark:
          inv.status === 'draft' ? 'DRAFT' : inv.status === 'cancelled' ? 'CANCELLED' : undefined,
        meta: [
          ['Invoice date', inv.issueDate],
          ['Due date', inv.dueDate],
          ['Currency', inv.currency],
          ...(inv.salesPerson
            ? ([['Sales person', inv.salesPerson.name]] as Array<[string, string]>)
            : []),
          ...(inv.project
            ? ([['Project', `${inv.project.code} ${inv.project.name}`]] as Array<[string, string]>)
            : []),
        ],
        party: { label: inv.location ? 'Bill to (location)' : 'Bill to', lines: party },
        columns: [
          { label: '#', weight: 0.6 },
          { label: 'Description', weight: 5 },
          { label: 'Qty', align: 'right', weight: 1.2 },
          { label: 'Unit price', align: 'right', weight: 2 },
          { label: 'Disc.', align: 'right', weight: 1 },
          { label: 'VAT', align: 'right', weight: 1 },
          { label: 'Amount', align: 'right', weight: 2 },
        ],
        rows: inv.lines.map((l) => [
          String(l.lineNo),
          l.description,
          qty(l.quantityMilli),
          money(l.unitPrice),
          l.discountBp ? `${l.discountBp / 100}%` : '-',
          `${l.taxRateBp / 100}%`,
          money(l.net),
        ]),
        totals: [
          { label: 'Subtotal', value: BigInt(inv.totals.gross) },
          ...(discount > 0n ? [{ label: 'Discount', value: -discount }] : []),
          { label: 'VAT', value: BigInt(inv.totals.vat) },
          { label: 'Total', value: BigInt(inv.totals.total), strong: true },
          ...(settled > 0n ? [{ label: 'Paid or credited', value: -settled }] : []),
          ...(inv.status !== 'draft' && inv.status !== 'cancelled'
            ? [{ label: 'Balance due', value: BigInt(inv.outstanding), strong: true }]
            : []),
        ],
        payment:
          payLines.length && inv.status !== 'draft'
            ? {
                title: 'Payment details',
                lines: [...payLines, `Please quote ${inv.number} as the payment reference.`],
              }
            : undefined,
        notes: inv.notes,
        terms: settings.terms,
        signatures: settings.showSignatures
          ? [
              `Sales person${inv.salesPerson ? `: ${inv.salesPerson.name}` : ''}`,
              'Received by (name, signature, date)',
            ]
          : undefined,
        qr:
          settings.showQrCode && issued
            ? qrText(co.name, 'Invoice', inv.number, inv.issueDate, BigInt(inv.totals.total), {
                'Balance due': BigInt(inv.outstanding),
              })
            : null,
      };
    });
  }

  async receiptLayout(tenantId: string, id: string): Promise<DocLayout> {
    const r = await this.sales.getReceipt(tenantId, id);
    return this.db.forTenant(tenantId, async (tx) => {
      const co = await this.company(tx, r.branchId);
      const { settings, base } = await this.look(tx);
      const unallocated = BigInt(r.unallocated);
      return {
        ...base,
        qr: settings.showQrCode
          ? qrText(co.name, 'Receipt', r.number, r.date, BigInt(r.amount))
          : null,
        company: { name: co.name, lines: co.lines, logo: co.logo },
        kind: 'RECEIPT',
        number: r.number,
        meta: [
          ['Date', r.date],
          ['Paid by', r.methodName ?? METHOD[r.method] ?? r.method],
          // only when someone was named: a blank stays off the receipt
          ...(r.salesPerson
            ? ([['Sales person', r.salesPerson.name]] as Array<[string, string]>)
            : []),
          ...(r.reference ? ([['Reference', r.reference]] as Array<[string, string]>) : []),
        ],
        party: { label: 'Received from', lines: await this.party(tx, r.contact.id) },
        columns: [
          { label: 'Applied to', weight: 6 },
          { label: 'Amount', align: 'right', weight: 2 },
        ],
        rows: [
          ...r.allocations.map((x) => [`Invoice ${x.invoice}`, money(x.amount)]),
          ...(unallocated > 0n ? [['Held on account as credit', money(unallocated)]] : []),
        ],
        totals: [{ label: 'Amount received', value: BigInt(r.amount), strong: true }],
        notes: 'Thank you for your payment.',
      };
    });
  }

  async creditNoteLayout(tenantId: string, id: string): Promise<DocLayout> {
    const c = await this.sales.getCreditNote(tenantId, id);
    return this.db.forTenant(tenantId, async (tx) => {
      const co = await this.company(tx);
      const { settings, base } = await this.look(tx);
      const lines = c.lines as Array<Record<string, any>>;
      return {
        ...base,
        qr:
          settings.showQrCode && c.status !== 'draft'
            ? qrText(co.name, 'Credit note', c.number, c.date, BigInt(c.totals.total), {})
            : null,
        company: { name: co.name, lines: co.lines, logo: co.logo },
        kind: 'CREDIT NOTE',
        number: c.number,
        status: c.status,
        watermark: c.status === 'draft' ? 'DRAFT' : undefined,
        meta: [
          ['Date', c.date],
          ['Against invoice', c.invoice.number ?? '-'],
        ],
        party: { label: 'Credit to', lines: await this.party(tx, c.contact.id) },
        columns: [
          { label: '#', weight: 0.6 },
          { label: 'Description', weight: 5 },
          { label: 'Qty', align: 'right', weight: 1.2 },
          { label: 'Unit price', align: 'right', weight: 2 },
          { label: 'VAT', align: 'right', weight: 1 },
          { label: 'Amount', align: 'right', weight: 2 },
        ],
        rows: lines.map((l) => [
          String(l.lineNo),
          l.description,
          qty(l.quantityMilli),
          money(l.unitPrice),
          `${l.taxRateBp / 100}%`,
          money(l.net),
        ]),
        totals: [
          { label: 'Subtotal', value: BigInt(c.totals.net) },
          { label: 'VAT', value: BigInt(c.totals.vat) },
          { label: 'Total credit', value: BigInt(c.totals.total), strong: true },
        ],
        notes: `Reason: ${c.reason}`,
      };
    });
  }

  async waybillLayout(tenantId: string, id: string): Promise<DocLayout> {
    const w = await this.waybills.get(tenantId, id);
    return this.db.forTenant(tenantId, async (tx) => {
      const co = await this.company(tx, w.branchId);
      const { base } = await this.look(tx);
      const party = await this.party(tx, w.contact.id);
      if (w.deliveryAddress) party.splice(1, 0, `Deliver to: ${w.deliveryAddress}`);
      const delivered = w.status === 'delivered' || w.status === 'partially_delivered';
      return {
        ...base,
        company: { name: co.name, lines: co.lines, logo: co.logo },
        kind: 'WAYBILL',
        number: w.number,
        // the waybill number as a barcode on every printed copy; a draft has no number yet
        barcode: w.number,
        status: w.status,
        watermark:
          w.status === 'draft' ? 'DRAFT' : w.status === 'cancelled' ? 'CANCELLED' : undefined,
        meta: [
          ...(w.dispatchDate ? ([['Dispatched', w.dispatchDate]] as Array<[string, string]>) : []),
          ...(w.invoice?.number
            ? ([['Invoice', w.invoice.number]] as Array<[string, string]>)
            : []),
          ...(w.vehicle ? ([['Vehicle', w.vehicle]] as Array<[string, string]>) : []),
          ...(w.driver ? ([['Driver', w.driver]] as Array<[string, string]>) : []),
          ...(w.driverPhone ? ([['Driver phone', w.driverPhone]] as Array<[string, string]>) : []),
        ],
        party: { label: 'Deliver to', lines: party },
        // Every numbered copy carries the waybill's link. On the way, the receiver scans it, enters
        // what arrived, and the waybill is marked delivered; before and after, it shows the waybill's status.
        ...(w.status === 'dispatched'
          ? {
              qr: this.waybillConfirmUrl(tenantId, w.id),
              qrCaption: 'Scan to confirm',
              payment: {
                title: 'Receiving these goods?',
                lines: [
                  'Scan the code with your phone camera, enter how much of each item you received and confirm. The waybill is marked as delivered straight away.',
                ],
              },
            }
          : w.number && w.status !== 'draft'
            ? { qr: this.waybillConfirmUrl(tenantId, w.id), qrCaption: 'Scan to check' }
            : {}),
        columns: [
          { label: '#', weight: 0.6 },
          { label: 'Description', weight: 6 },
          { label: 'Qty sent', align: 'right', weight: 1.6 },
          { label: 'Qty delivered', align: 'right', weight: 1.8 },
        ],
        rows: w.lines.map((l) => [
          String(l.lineNo),
          l.description,
          qty(l.quantityMilli),
          l.deliveredMilli === null ? '' : qty(l.deliveredMilli),
        ]),
        totals: [],
        notes:
          [
            w.notes,
            delivered && w.receiver
              ? `Received by ${w.receiver.name}${w.receiver.phone ? ` (${w.receiver.phone})` : ''}`
              : null,
            w.cancelReason ? `Cancelled: ${w.cancelReason}` : null,
          ]
            .filter(Boolean)
            .join('\n') || null,
        signatures: ['Inventory officer', 'Driver', 'Customer'],
        // each signs, names themselves and dates it: goods leave, travel and arrive on paper
        signatureFields: ['Name', 'Signature', 'Date'],
      };
    });
  }

  async pdf(layout: DocLayout): Promise<Buffer> {
    return renderDocument(layout, this.clock.now());
  }

  // ------------------------------------------------- waybill delivery by scan

  private waybillSig(tenantId: string, waybillId: string) {
    return createHmac('sha256', this.env.JWT_SECRET)
      .update(`waybill-confirm:${tenantId}:${waybillId}`)
      .digest('base64url')
      .slice(0, 32);
  }

  /** The link in a waybill's QR code: it confirms delivery while the waybill is out, and shows it otherwise. */
  waybillConfirmUrl(tenantId: string, waybillId: string) {
    return `${this.env.APP_BASE_URL}/waybill/${tenantId}.${waybillId}.${this.waybillSig(tenantId, waybillId)}`;
  }

  private resolveWaybill(token: string) {
    const m = WAYBILL_TOKEN.exec(token);
    if (!m || !safeEqual(m[3]!, this.waybillSig(m[1]!.toLowerCase(), m[2]!.toLowerCase())))
      throw fail('LINK_INVALID', 404, 'This waybill link is not valid');
    return { tenantId: m[1]!.toLowerCase(), waybillId: m[2]!.toLowerCase() };
  }

  async publicWaybill(token: string) {
    const { tenantId, waybillId } = this.resolveWaybill(token);
    const w = await this.waybills.get(tenantId, waybillId);
    const co = await this.db.forTenant(tenantId, (tx) => this.company(tx, w.branchId));
    return {
      company: co.name,
      number: w.number,
      status: w.status,
      customer: w.contact.name,
      dispatchDate: w.dispatchDate,
      deliveryAddress: w.deliveryAddress,
      vehicle: w.vehicle,
      driver: w.driver,
      driverPhone: w.driverPhone,
      receiver: w.receiver ? { name: w.receiver.name, receivedAt: w.receiver.receivedAt } : null,
      lines: w.lines.map((l) => ({
        lineNo: l.lineNo,
        description: l.description,
        quantityMilli: l.quantityMilli,
        deliveredMilli: l.deliveredMilli,
      })),
    };
  }

  async publicConfirmWaybill(
    token: string,
    input: {
      receiverName: string;
      receiverPhone?: string;
      lines: Array<{ lineNo: number; delivered: string }>;
    },
  ) {
    const { tenantId, waybillId } = this.resolveWaybill(token);
    await this.waybills.deliver({ tenantId }, waybillId, input, true);
    return this.publicWaybill(token);
  }

  // ------------------------------------------------------------ share links

  async createShare(a: { tenantId: string; userId: string }, invoiceId: string, days = 30) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const inv = (
        await tx.query(`SELECT id, number, status FROM sales_invoices WHERE id=$1`, [invoiceId])
      ).rows[0];
      if (!inv) throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found');
      if (inv.status === 'draft')
        throw fail('INVOICE_NOT_ISSUED', 409, 'Issue the invoice before sharing it');
      const token = `${a.tenantId}.${randomToken(24)}`;
      const expiresAt = new Date(this.clock.now().getTime() + days * 86_400_000);
      await tx.query(
        `INSERT INTO document_shares (id, tenant_id, invoice_id, token_hash, expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6)`,
        [randomUUID(), a.tenantId, invoiceId, sha256Hex(token), expiresAt.toISOString(), a.userId],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'invoice_shared',
        category: 'data',
        entityType: 'sales_invoice',
        entityId: invoiceId,
        summary: `Share link created for ${inv.number}`,
        changes: { expiresAt: { from: null, to: expiresAt.toISOString() } },
      });
      return {
        token,
        url: `${this.env.APP_BASE_URL}/invoice/${token}`,
        expiresAt: expiresAt.toISOString(),
        number: inv.number as string,
      };
    });
  }

  async revokeShares(a: { tenantId: string }, invoiceId: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE document_shares SET revoked_at=$2 WHERE invoice_id=$1 AND revoked_at IS NULL`,
        [invoiceId, this.clock.now().toISOString()],
      );
      if (r.rowCount)
        await this.audit.record(tx, {
          module: 'accounting',
          action: 'invoice_share_revoked',
          category: 'data',
          entityType: 'sales_invoice',
          entityId: invoiceId,
          summary: `${r.rowCount} share link(s) revoked`,
        });
      return { revoked: r.rowCount ?? 0 };
    });
  }

  async send(
    a: { tenantId: string; userId: string },
    invoiceId: string,
    to?: string,
    reminder = false,
  ) {
    const contact = await this.db.forTenant(
      a.tenantId,
      async (tx) =>
        (
          await tx.query(
            `SELECT c.email, c.name FROM sales_invoices i JOIN contacts c ON c.id = i.contact_id AND c.tenant_id = i.tenant_id WHERE i.id=$1`,
            [invoiceId],
          )
        ).rows[0],
    );
    if (!contact) throw fail('INVOICE_NOT_FOUND', 404, 'Invoice not found');
    const address = to ?? contact.email;
    if (!address)
      throw new DomainError(
        'NO_EMAIL',
        422,
        'This customer has no e-mail address. Add one, or say where to send it',
      );
    const share = await this.createShare(a, invoiceId);
    const company = await this.db.forTenant(
      a.tenantId,
      async (tx) => (await this.company(tx)).name,
    );
    const delivered = await this.mail.send(
      {
        to: address,
        kind: 'document_share',
        token: share.token,
        subject: reminder
          ? `Reminder: invoice ${share.number} from ${company}`
          : `Invoice ${share.number} from ${company}`,
        text: `Hello ${contact.name},\n\n${
          reminder
            ? `This is a friendly reminder that invoice ${share.number} from ${company} is still waiting for payment.`
            : `${company} has sent you invoice ${share.number}.`
        }\n\nView, print or save it here:\n${share.url}\n\nThe link works until ${share.expiresAt.slice(0, 10)}.`,
      },
      { tenantId: a.tenantId, userId: a.userId },
    );
    return { sentTo: address, delivered, expiresAt: share.expiresAt };
  }

  async sendReceipt(a: { tenantId: string; userId: string }, receiptId: string, to?: string) {
    const r = await this.sales.getReceipt(a.tenantId, receiptId);
    const contact = await this.db.forTenant(
      a.tenantId,
      async (tx) =>
        (await tx.query(`SELECT email, name FROM contacts WHERE id=$1`, [r.contact.id])).rows[0],
    );
    const address = to ?? contact?.email;
    if (!address)
      throw new DomainError(
        'NO_EMAIL',
        422,
        'This customer has no e-mail address. Add one, or say where to send it',
      );
    const layout = await this.receiptLayout(a.tenantId, receiptId);
    const buffer = await this.pdf(layout);
    const company = await this.db.forTenant(
      a.tenantId,
      async (tx) => (await this.company(tx, r.branchId)).name,
    );
    const delivered = await this.mail.send(
      {
        to: address,
        kind: 'notification',
        brand: { name: company },
        token: receiptId,
        subject: `Receipt ${r.number} from ${company}`,
        text: `Hello ${contact?.name ?? r.contact.name},\n\nThank you for your payment of ${money(r.amount)} on ${r.date}.\nYour payment receipt (${r.number}) from ${company} is attached.`,
        attachments: [
          {
            filename: `${safeFileName(`RECEIPT-${r.number}`)}.pdf`,
            contentType: 'application/pdf',
            content: buffer,
          },
        ],
      },
      { tenantId: a.tenantId, userId: a.userId },
    );
    await this.audit.recordStandalone({
      module: 'accounting',
      action: 'receipt_emailed',
      category: 'data',
      entityType: 'receipt',
      entityId: receiptId,
      summary: `Emailed receipt ${r.number} to ${address}`,
      tenantId: a.tenantId,
      actorId: a.userId,
    });
    return { sentTo: address, delivered };
  }

  async resolve(token: string, count = true): Promise<{ tenantId: string; invoiceId: string }> {
    const bad = () => fail('INVALID_LINK', 404, 'This link is not valid or has expired');
    const m = TOKEN_FORMAT.exec(token);
    if (!m) throw bad();
    const tenantId = m[1]!.toLowerCase();
    const found = await this.db.forTenant(tenantId, async (tx) => {
      const s = (
        await tx.query(
          `SELECT id, invoice_id FROM document_shares WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > $2`,
          [sha256Hex(token), this.clock.now().toISOString()],
        )
      ).rows[0];
      if (s && count)
        await tx.query(
          `UPDATE document_shares SET view_count = view_count + 1, last_viewed_at=$2 WHERE id=$1`,
          [s.id, this.clock.now().toISOString()],
        );
      return s;
    });
    if (!found) throw bad();
    return { tenantId, invoiceId: found.invoice_id };
  }

  async publicLogo(token: string): Promise<{ mime: string; content: Buffer }> {
    const { tenantId } = await this.resolve(token);
    const r = await this.db.forTenant(
      tenantId,
      async (tx) => (await tx.query(`SELECT mime, content FROM tenant_logos`)).rows[0],
    );
    if (!r) throw fail('NO_LOGO', 404, 'No logo');
    return { mime: r.mime, content: r.content };
  }

  async publicInvoice(token: string) {
    const { tenantId, invoiceId } = await this.resolve(token);
    const inv = await this.sales.get(tenantId, invoiceId);
    const co = await this.db.forTenant(tenantId, (tx) => this.company(tx, inv.branchId));
    const { settings } = await this.db.forTenant(tenantId, (tx) => this.look(tx));
    const online = await this.db.forTenant(
      tenantId,
      async (tx) =>
        (await tx.query(`SELECT 1 FROM payment_accounts WHERE is_enabled`)).rowCount === 1,
    );
    return {
      payOnline:
        online &&
        BigInt(inv.outstanding) > 0n &&
        ['submitted', 'partially_paid', 'overdue'].includes(inv.status),
      company: {
        name: co.name,
        address: co.address,
        phone: co.phone,
        email: co.email,
        hasLogo: Boolean(co.logo),
      },
      number: inv.number,
      status: inv.status,
      billTo: inv.contact.name,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate,
      currency: inv.currency,
      lines: inv.lines.map((l) => ({
        lineNo: l.lineNo,
        description: l.description,
        quantityMilli: l.quantityMilli,
        unitPrice: l.unitPrice,
        discountBp: l.discountBp,
        taxRateBp: l.taxRateBp,
        net: l.net,
        vat: l.vat,
        total: l.total,
      })),
      totals: inv.totals,
      paid: inv.settled,
      balanceDue: inv.outstanding,
      notes: inv.notes,
      payment: settings.paymentDetails
        ? settings.paymentDetails
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
        : co.bank
          ? co.bank.lines
          : [],
      terms: settings.terms,
      salesPerson: inv.salesPerson?.name ?? null,
      location: inv.location
        ? [inv.location.label, inv.location.address].filter(Boolean).join(', ')
        : null,
      showSignatures: settings.showSignatures,
      branding: settings.showBranding,
    };
  }

  async publicInvoicePdf(token: string): Promise<{ buffer: Buffer; number: string }> {
    const { tenantId, invoiceId } = await this.resolve(token);
    const layout = await this.invoiceLayout(tenantId, invoiceId);
    return { buffer: await this.pdf(layout), number: layout.number ?? 'invoice' };
  }
}
