import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { BillingService, type SettleOutcome } from '../billing/billing.service.js';
import { GatewayError, PaymentGateway, type Bank } from '../billing/payment-gateway.js';
import { Clock } from '../common/clock.js';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';
import { DbService } from '../db/db.service.js';
import { DocumentsService } from './documents.service.js';
import { lagosDate, SalesService } from './sales.service.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);
const PREFIX = 'bsp-';
const OPEN = ['submitted', 'partially_paid', 'overdue'];
const MAX_ATTEMPTS_PER_HOUR = 10;

/** The reference carries the company id (not a secret) so the provider's message, which has no company, can still run under row-level security. */
const newReference = (tenantId: string) => `${PREFIX}${tenantId}-${randomBytes(6).toString('hex')}`;
const tenantOf = (ref: string): string | null =>
  /^bsp-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-[0-9a-f]{12}$/i
    .exec(ref)?.[1]
    ?.toLowerCase() ?? null;

const gatewayDown = () =>
  fail(
    'TEMPORARILY_UNAVAILABLE',
    503,
    'The payment service is not available right now. Please try again shortly',
  );

/**
 * A customer paying an invoice by card (ACC-050). The money is settled straight into the business's own bank account through a
 * provider subaccount, never through the platform. A payment is only believed after asking the provider what really happened, and it
 * becomes a receipt applied to the invoice exactly once, however many times the customer returns or the provider repeats itself.
 */
@Injectable()
export class InvoicePaymentsService implements OnModuleInit {
  private banksCache: { at: number; banks: Bank[] } | null = null;

  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PaymentGateway) private readonly gateway: PaymentGateway,
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(SalesService) private readonly sales: SalesService,
    @Inject(DocumentsService) private readonly docs: DocumentsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit() {
    this.billing.registerSettler(PREFIX, (ref) => this.settle(ref));
  }

  // ------------------------------------------------------------ the business's side

  async status(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = (
        await tx.query(
          `SELECT bank_name, account_last4, account_name, is_enabled FROM payment_accounts`,
        )
      ).rows[0];
      return r
        ? {
            connected: true,
            enabled: r.is_enabled as boolean,
            bankName: r.bank_name as string,
            accountLast4: r.account_last4 as string,
            accountName: r.account_name as string,
          }
        : {
            connected: false,
            enabled: false,
            bankName: null,
            accountLast4: null,
            accountName: null,
          };
    });
  }

  async banks(): Promise<Bank[]> {
    if (this.banksCache && Date.now() - this.banksCache.at < 3_600_000)
      return this.banksCache.banks;
    try {
      const banks = await this.gateway.listBanks();
      this.banksCache = { at: Date.now(), banks };
      return banks;
    } catch (e) {
      if (e instanceof GatewayError) throw gatewayDown();
      throw e;
    }
  }

  /** Asks the bank whose account this is, so the owner can check the name before any money is pointed at it. */
  async lookup(bankCode: string, accountNumber: string) {
    const r = await this.gateway.resolveAccount(bankCode, accountNumber).catch((e) => {
      if (e instanceof GatewayError) throw gatewayDown();
      throw e;
    });
    if (!r)
      throw fail(
        'ACCOUNT_NOT_FOUND',
        422,
        'The bank could not find that account. Check the bank and the 10-digit number',
      );
    return r;
  }

  async connect(
    a: { tenantId: string; userId: string },
    i: { bankCode: string; accountNumber: string },
  ) {
    const bank = (await this.banks()).find((b) => b.code === i.bankCode);
    if (!bank) throw fail('UNKNOWN_BANK', 422, 'Choose a bank from the list');
    const { accountName } = await this.lookup(i.bankCode, i.accountNumber);
    const business = await this.db.forTenant(
      a.tenantId,
      async (tx) => (await tx.query(`SELECT name FROM tenants LIMIT 1`)).rows[0].name as string,
    );
    let code: string;
    try {
      code = (
        await this.gateway.createSubaccount({
          businessName: business,
          bankCode: i.bankCode,
          accountNumber: i.accountNumber,
        })
      ).code;
    } catch (e) {
      if (e instanceof GatewayError)
        throw e.retryable
          ? gatewayDown()
          : fail('ACCOUNT_REFUSED', 422, 'The payment provider did not accept that account');
      throw e;
    }
    await this.db.forTenant(a.tenantId, async (tx) => {
      const before = (await tx.query(`SELECT bank_name, account_last4 FROM payment_accounts`))
        .rows[0];
      await tx.query(
        `INSERT INTO payment_accounts (tenant_id, provider, subaccount_code, bank_code, bank_name, account_last4, account_name, is_enabled, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8)
         ON CONFLICT (tenant_id) DO UPDATE SET provider=EXCLUDED.provider, subaccount_code=EXCLUDED.subaccount_code, bank_code=EXCLUDED.bank_code,
           bank_name=EXCLUDED.bank_name, account_last4=EXCLUDED.account_last4, account_name=EXCLUDED.account_name, is_enabled=true, updated_at=now()`,
        [
          a.tenantId,
          this.gateway.name,
          code,
          i.bankCode,
          bank.name,
          i.accountNumber.slice(-4),
          accountName,
          a.userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'accounting',
        action: 'payment_account_connected',
        category: 'financial',
        entityType: 'payment_account',
        entityId: a.tenantId,
        summary: `Online payments now settle to ${bank.name} ending ${i.accountNumber.slice(-4)}`,
        changes: {
          account: {
            from: before ? `${before.bank_name} ending ${before.account_last4}` : null,
            to: `${bank.name} ending ${i.accountNumber.slice(-4)}`,
          },
        },
      });
    });
    return this.status(a.tenantId);
  }

  async setEnabled(a: { tenantId: string }, enabled: boolean) {
    await this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE payment_accounts SET is_enabled=$1, updated_at=now() WHERE is_enabled <> $1`,
        [enabled],
      );
      if (r.rowCount)
        await this.audit.record(tx, {
          module: 'accounting',
          action: enabled ? 'online_payments_on' : 'online_payments_off',
          category: 'financial',
          entityType: 'payment_account',
          entityId: a.tenantId,
          summary: `Online payment of invoices turned ${enabled ? 'on' : 'off'}`,
        });
    });
    return this.status(a.tenantId);
  }

  // ------------------------------------------------------------ the customer's side

  /** Starts a payment of the full balance. Only a valid, live invoice link can do this. */
  async start(token: string, email: string) {
    const { tenantId, invoiceId } = await this.docs.resolve(token, false);
    const inv = await this.sales.get(tenantId, invoiceId);
    const owing = BigInt(inv.outstanding);
    if (!OPEN.includes(inv.status) || owing <= 0n)
      throw fail('NOTHING_TO_PAY', 409, 'This invoice has nothing left to pay');
    const reference = newReference(tenantId);
    const sub = await this.db.forTenant(tenantId, async (tx) => {
      const acct = (await tx.query(`SELECT subaccount_code FROM payment_accounts WHERE is_enabled`))
        .rows[0];
      if (!acct)
        throw fail(
          'ONLINE_PAYMENT_OFF',
          409,
          'This business does not take payment online. Use the bank details on the invoice',
        );
      const recent = (
        await tx.query(
          `SELECT count(*)::int AS n FROM invoice_payment_attempts WHERE invoice_id=$1 AND created_at > $2`,
          [invoiceId, new Date(this.clock.now().getTime() - 3_600_000).toISOString()],
        )
      ).rows[0].n as number;
      if (recent >= MAX_ATTEMPTS_PER_HOUR)
        throw fail(
          'TOO_MANY_ATTEMPTS',
          429,
          'Too many attempts. Please wait a little and try again',
        );
      await tx.query(
        `INSERT INTO invoice_payment_attempts (id, tenant_id, invoice_id, reference, amount, payer_email) VALUES ($1,$2,$3,$4,$5,$6)`,
        [randomUUID(), tenantId, invoiceId, reference, owing.toString(), email],
      );
      return acct.subaccount_code as string;
    });
    try {
      const r = await this.gateway.initialize({
        reference,
        amountKobo: owing,
        currency: 'NGN',
        email,
        callbackUrl: `${this.env.APP_BASE_URL}/invoice/${encodeURIComponent(token)}`,
        metadata: { invoice: inv.number ?? '', kind: 'invoice_payment' },
        subaccount: sub,
      });
      return { authorizationUrl: r.authorizationUrl, reference };
    } catch (e) {
      await this.db.forTenant(tenantId, (tx) =>
        tx.query(
          `UPDATE invoice_payment_attempts SET status='failed', note='could not start' WHERE reference=$1`,
          [reference],
        ),
      );
      if (e instanceof GatewayError) throw gatewayDown();
      throw e;
    }
  }

  /** The customer is back from the payment page: settle now rather than wait for the provider's message. Only for this link's own invoice. */
  async confirm(token: string, reference: string) {
    const { tenantId, invoiceId } = await this.docs.resolve(token, false);
    if (tenantOf(reference) !== tenantId) return { outcome: 'ignored' as const };
    const own = await this.db.forTenant(
      tenantId,
      async (tx) =>
        (
          await tx.query(
            `SELECT 1 FROM invoice_payment_attempts WHERE reference=$1 AND invoice_id=$2`,
            [reference, invoiceId],
          )
        ).rowCount === 1,
    );
    if (!own) return { outcome: 'ignored' as const };
    try {
      const r = await this.settle(reference);
      return { outcome: r.outcome };
    } catch (e) {
      if (e instanceof GatewayError) return { outcome: 'pending' as const };
      throw e;
    }
  }

  /** Believes a payment only after asking the provider, checks it against what was asked for, and applies it once. */
  async settle(reference: string): Promise<SettleOutcome> {
    const tenantId = tenantOf(reference);
    if (!tenantId) return { outcome: 'ignored', note: 'not one of our references' };
    const peek = await this.db.forTenant(
      tenantId,
      async (tx) =>
        (
          await tx.query(`SELECT status FROM invoice_payment_attempts WHERE reference=$1`, [
            reference,
          ])
        ).rows[0],
    );
    if (!peek) return { outcome: 'ignored', note: 'no such payment' };
    if (peek.status === 'paid') return { outcome: 'already_paid' };
    const v = await this.gateway.verify(reference); // a GatewayError here is for the caller to retry
    if (!v) return { outcome: 'ignored', note: 'the provider does not know this reference' };
    if (v.status === 'pending') return { outcome: 'pending' };
    if (v.status !== 'success') {
      await this.db.forTenant(tenantId, (tx) =>
        tx.query(
          `UPDATE invoice_payment_attempts SET status='failed', note=$2 WHERE reference=$1 AND status='pending'`,
          [reference, v.status],
        ),
      );
      return { outcome: 'not_paid', note: v.status };
    }
    return this.db.forTenant(tenantId, async (tx) => {
      const at = (
        await tx.query(`SELECT * FROM invoice_payment_attempts WHERE reference=$1 FOR UPDATE`, [
          reference,
        ])
      ).rows[0];
      if (!at) return { outcome: 'ignored', note: 'no such payment' } as SettleOutcome;
      if (at.status === 'paid') return { outcome: 'already_paid' } as SettleOutcome;
      if (
        v.amountKobo !== BigInt(at.amount) ||
        v.currency !== at.currency ||
        v.reference !== reference
      ) {
        await tx.query(
          `UPDATE invoice_payment_attempts SET status='rejected', note='amount or currency did not match' WHERE id=$1`,
          [at.id],
        );
        await this.audit.record(tx, {
          actorType: 'system',
          actorId: null,
          module: 'accounting',
          action: 'online_payment_mismatch',
          category: 'security',
          entityType: 'invoice',
          entityId: at.invoice_id,
          summary: 'An online payment did not match what was asked for, and was not applied',
          changes: {
            expected: { from: null, to: `${at.amount} ${at.currency}` },
            received: { from: null, to: `${v.amountKobo} ${v.currency}` },
          },
        });
        return { outcome: 'rejected', note: 'amount or currency does not match' } as SettleOutcome;
      }
      const inv = await this.sales.get(tenantId, at.invoice_id);
      const owing = BigInt(inv.outstanding);
      const apply = owing < v.amountKobo ? owing : v.amountKobo; // anything beyond what is owed stays as the customer's credit
      const paidAt = v.paidAt ?? this.clock.now();
      const receipt = await this.sales.receiptWithin(
        tx,
        { tenantId, userId: null },
        {
          contactId: inv.contact.id,
          receivedDate: lagosDate(paidAt),
          method: 'card',
          amount: v.amountKobo.toString(),
          reference: v.providerId,
          notes: `Paid online by card (${inv.number})`,
          allocations: apply > 0n ? [{ invoiceId: at.invoice_id, amount: apply.toString() }] : [],
        },
        `online-${reference}`,
      );
      await tx.query(
        `UPDATE invoice_payment_attempts SET status='paid', provider_ref=$2, receipt_id=$3, settled_at=$4 WHERE id=$1`,
        [at.id, v.providerId, receipt.id, this.clock.now().toISOString()],
      );
      await this.audit.record(tx, {
        actorType: 'system',
        actorId: null,
        module: 'accounting',
        action: 'invoice_paid_online',
        category: 'financial',
        entityType: 'invoice',
        entityId: at.invoice_id,
        summary: `${inv.number} paid online`,
        changes: { amount: { from: null, to: v.amountKobo.toString() } },
      });
      return { outcome: 'applied', invoiceId: at.invoice_id } as SettleOutcome;
    });
  }
}
