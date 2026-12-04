export interface InitializeInput {
  reference: string;
  amountKobo: bigint;
  currency: string;
  email: string;
  callbackUrl: string;
  metadata: Record<string, string>;

  subaccount?: string;
}
export interface InitializeResult {
  authorizationUrl: string;
  reference: string;
}
export interface VerifiedTransaction {
  status: 'success' | 'failed' | 'abandoned' | 'pending';
  reference: string;
  amountKobo: bigint;
  currency: string;
  paidAt: Date | null;

  providerId: string;
  channel?: string;
}
export interface ParsedWebhook {
  eventKey: string;
  type: string;
  reference?: string;
}

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly retryable = true,
  ) {
    super(message);
  }
}

export interface Bank {
  name: string;
  code: string;
}

export abstract class PaymentGateway {
  abstract readonly name: string;
  abstract initialize(input: InitializeInput): Promise<InitializeResult>;

  abstract verify(reference: string): Promise<VerifiedTransaction | null>;

  abstract verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean;
  abstract parseWebhook(body: unknown): ParsedWebhook | null;

  abstract listBanks(): Promise<Bank[]>;

  abstract resolveAccount(
    bankCode: string,
    accountNumber: string,
  ): Promise<{ accountName: string } | null>;

  abstract createSubaccount(i: {
    businessName: string;
    bankCode: string;
    accountNumber: string;
  }): Promise<{ code: string }>;
}
