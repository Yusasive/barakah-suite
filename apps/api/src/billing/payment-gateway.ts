/** The port every payment provider implements (Paystack now, Flutterwave later: PRD BILL-005). Business code depends only on this. */
export interface InitializeInput {
  reference: string;
  amountKobo: bigint;
  currency: string;
  email: string;
  callbackUrl: string;
  metadata: Record<string, string>;
  /** Pays the money out to this business's own settlement account (a provider "subaccount"), and not to the platform. */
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
  /** The provider's own transaction id. Unique, and used to stop one payment being applied twice. */
  providerId: string;
  channel?: string;
}
export interface ParsedWebhook {
  /** Identifies this delivery so a replay is recognised: the provider's event plus transaction. */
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
  /** Asks the provider what really happened to a reference. Null when the provider has never heard of it. */
  abstract verify(reference: string): Promise<VerifiedTransaction | null>;
  /** Checks the signature over the exact bytes received. Must be constant-time. */
  abstract verifyWebhookSignature(rawBody: Buffer, signature: string | undefined): boolean;
  abstract parseWebhook(body: unknown): ParsedWebhook | null;
  /** Banks a business can be paid into. */
  abstract listBanks(): Promise<Bank[]>;
  /** The name the bank holds for an account number, or null when the bank cannot find it. */
  abstract resolveAccount(
    bankCode: string,
    accountNumber: string,
  ): Promise<{ accountName: string } | null>;
  /** Registers a business's settlement account so customer payments go straight to it. The platform takes no share. */
  abstract createSubaccount(i: {
    businessName: string;
    bankCode: string;
    accountNumber: string;
  }): Promise<{ code: string }>;
}
