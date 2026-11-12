import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type Env, ENV } from '../config/env.js';
import {
  type Bank,
  GatewayError,
  type InitializeInput,
  type InitializeResult,
  type ParsedWebhook,
  PaymentGateway,
  type VerifiedTransaction,
} from './payment-gateway.js';

/**
 * Paystack adapter, written from Paystack's published API: POST /transaction/initialize, GET /transaction/verify/:reference,
 * and webhooks signed with HMAC-SHA512 of the raw body in the x-paystack-signature header. It has NOT yet been run against
 * the live service (no keys exist yet): the first test-mode payment, with the Client's test keys, must be run before launch.
 * Amounts are in kobo, as Paystack expects.
 */
@Injectable()
export class PaystackGateway extends PaymentGateway {
  readonly name = 'paystack';
  private readonly key: string;
  private readonly base: string;

  constructor(@Inject(ENV) env: Env) {
    super();
    this.key = env.PAYSTACK_SECRET_KEY ?? '';
    this.base = env.PAYSTACK_BASE_URL.replace(/\/$/, '');
  }

  private async call(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
    const res = await fetch(`${this.base}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${this.key}`,
        'content-type': 'application/json',
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(10_000),
    }).catch((e) => {
      throw new GatewayError(`Paystack is unreachable: ${e instanceof Error ? e.message : e}`);
    });
    const body = await res.json().catch(() => ({}));
    if (res.status >= 500) throw new GatewayError(`Paystack error ${res.status}`);
    return { status: res.status, body };
  }

  async initialize(i: InitializeInput): Promise<InitializeResult> {
    const { status, body } = await this.call('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({
        email: i.email,
        amount: i.amountKobo.toString(),
        currency: i.currency,
        reference: i.reference,
        callback_url: i.callbackUrl,
        metadata: i.metadata,
        // paid out to the business's own account; the business bears the card fee, and the platform keeps nothing
        ...(i.subaccount ? { subaccount: i.subaccount, bearer: 'subaccount' } : {}),
      }),
    });
    if (status >= 400 || !body?.status || !body.data?.authorization_url)
      throw new GatewayError(body?.message ?? 'Paystack refused the request', false);
    return {
      authorizationUrl: body.data.authorization_url,
      reference: body.data.reference ?? i.reference,
    };
  }

  async verify(reference: string): Promise<VerifiedTransaction | null> {
    const { status, body } = await this.call(
      `/transaction/verify/${encodeURIComponent(reference)}`,
    );
    if (status === 404 || body?.data?.status === undefined) return null;
    const d = body.data;
    const map: Record<string, VerifiedTransaction['status']> = {
      success: 'success',
      failed: 'failed',
      abandoned: 'abandoned',
    };
    return {
      status: map[d.status] ?? 'pending',
      reference: d.reference,
      amountKobo: BigInt(d.amount),
      currency: d.currency,
      paidAt: d.paid_at ? new Date(d.paid_at) : null,
      providerId: String(d.id),
      channel: d.channel,
    };
  }

  async listBanks(): Promise<Bank[]> {
    const { status, body } = await this.call('/bank?country=nigeria&currency=NGN&perPage=200');
    if (status >= 400 || !Array.isArray(body?.data))
      throw new GatewayError(body?.message ?? 'Could not load the banks');
    return (body.data as Array<{ name: string; code: string; active?: boolean }>)
      .filter((b) => b.active !== false)
      .map((b) => ({ name: b.name, code: b.code }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async resolveAccount(bankCode: string, accountNumber: string) {
    const { status, body } = await this.call(
      `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
    );
    if (status >= 400 || !body?.data?.account_name) return null;
    return { accountName: String(body.data.account_name) };
  }

  async createSubaccount(i: { businessName: string; bankCode: string; accountNumber: string }) {
    const { status, body } = await this.call('/subaccount', {
      method: 'POST',
      body: JSON.stringify({
        business_name: i.businessName,
        settlement_bank: i.bankCode,
        account_number: i.accountNumber,
        percentage_charge: 0,
      }),
    });
    if (status >= 400 || !body?.data?.subaccount_code)
      throw new GatewayError(body?.message ?? 'Paystack refused the account', false);
    return { code: String(body.data.subaccount_code) };
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean {
    if (!signature || !this.key) return false;
    const expected = createHmac('sha512', this.key).update(rawBody).digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  parseWebhook(body: any): ParsedWebhook | null {
    if (typeof body?.event !== 'string' || !body.data) return null;
    const id = body.data.id ?? body.data.reference;
    if (id === undefined) return null;
    return {
      eventKey: `${body.event}:${id}`,
      type: body.event,
      reference: typeof body.data.reference === 'string' ? body.data.reference : undefined,
    };
  }
}
