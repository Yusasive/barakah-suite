import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type Env, ENV } from '../config/env.js';
import {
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
