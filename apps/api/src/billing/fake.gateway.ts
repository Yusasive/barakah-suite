import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type Bank,
  GatewayError,
  type InitializeInput,
  type InitializeResult,
  type ParsedWebhook,
  PaymentGateway,
  type VerifiedTransaction,
} from './payment-gateway.js';

interface Txn {
  input: InitializeInput;
  status: VerifiedTransaction['status'];
  providerId: string;
  paidAt: Date | null;
  amountKobo: bigint;
}

@Injectable()
export class FakeGateway extends PaymentGateway {
  readonly name = 'fake';
  readonly secret = 'fake-gateway-secret';
  readonly transactions = new Map<string, Txn>();
  failInitialize = false;
  failVerify = false;
  private n = 1000;

  constructor(private readonly appBaseUrl = 'http://localhost:3001') {
    super();
  }

  async initialize(i: InitializeInput): Promise<InitializeResult> {
    if (this.failInitialize) throw new GatewayError('fake gateway is down');
    if (this.transactions.has(i.reference)) throw new GatewayError('duplicate reference', false);
    this.transactions.set(i.reference, {
      input: i,
      status: 'pending',
      providerId: String(++this.n),
      paidAt: null,
      amountKobo: i.amountKobo,
    });
    return {
      authorizationUrl: `${this.appBaseUrl}/dev/fake-pay?reference=${encodeURIComponent(i.reference)}`,
      reference: i.reference,
    };
  }

  succeed(reference: string, over: { amountKobo?: bigint; now?: Date } = {}): void {
    const t = this.transactions.get(reference)!;
    t.status = 'success';
    t.paidAt = over.now ?? new Date();
    if (over.amountKobo !== undefined) t.amountKobo = over.amountKobo;
  }
  fail(reference: string, status: 'failed' | 'abandoned' = 'failed'): void {
    this.transactions.get(reference)!.status = status;
  }

  async verify(reference: string): Promise<VerifiedTransaction | null> {
    if (this.failVerify) throw new GatewayError('fake gateway verify is down');
    const t = this.transactions.get(reference);
    if (!t) return null;
    return {
      status: t.status,
      reference,
      amountKobo: t.amountKobo,
      currency: t.input.currency,
      paidAt: t.paidAt,
      providerId: t.providerId,
      channel: 'card',
    };
  }

  readonly banks: Bank[] = [
    { name: 'Access Bank', code: '044' },
    { name: 'GTBank', code: '058' },
    { name: 'Zenith Bank', code: '057' },
  ];

  async listBanks(): Promise<Bank[]> {
    return this.banks;
  }
  async resolveAccount(bankCode: string, accountNumber: string) {
    if (!this.banks.some((b) => b.code === bankCode) || accountNumber.endsWith('0000')) return null;
    return { accountName: 'TEST ACCOUNT HOLDER' };
  }
  readonly subaccounts = new Map<
    string,
    { businessName: string; bankCode: string; accountNumber: string }
  >();
  async createSubaccount(i: { businessName: string; bankCode: string; accountNumber: string }) {
    if (this.failInitialize) throw new GatewayError('fake gateway is down');
    const code = `ACCT_fake${this.subaccounts.size + 1}`;
    this.subaccounts.set(code, i);
    return { code };
  }

  webhookFor(reference: string, event = 'charge.success'): { body: Buffer; signature: string } {
    const t = this.transactions.get(reference)!;
    const body = Buffer.from(
      JSON.stringify({
        event,
        data: {
          id: Number(t.providerId),
          reference,
          status: t.status,
          amount: Number(t.amountKobo),
          currency: t.input.currency,
        },
      }),
    );
    return { body, signature: createHmac('sha512', this.secret).update(body).digest('hex') };
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
    if (!signature) return false;
    const a = Buffer.from(createHmac('sha512', this.secret).update(rawBody).digest('hex'));
    const b = Buffer.from(signature);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  parseWebhook(body: any): ParsedWebhook | null {
    if (typeof body?.event !== 'string' || !body.data) return null;
    const id = body.data.id ?? body.data.reference;
    return id === undefined
      ? null
      : { eventKey: `${body.event}:${id}`, type: body.event, reference: body.data.reference };
  }
}
