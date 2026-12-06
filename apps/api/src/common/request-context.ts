import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContext {
  requestId: string;
  actor: 'anonymous' | 'tenant_user' | 'platform_user' | 'system';
  userId?: string;
  tenantId?: string;

  sessionId?: string;
  branchScope: 'all' | string[];
  ip?: string;

  source?: 'web' | 'api' | 'system';
  roleKey?: string;
  roleId?: string;
  membershipId?: string;
  permissions?: ReadonlySet<string>;
  /** set when Barakah staff view the company through a read-only support session the business approved (SEC-06) */
  /** how this sign-in began: password or Google (FEAT-08) */
  signInMethod?: 'password' | 'google';
  /** the member still has to set up the two-step sign-in their business requires (SEC-09) */
  twoFactorMissing?: boolean;
  /** set when this sign-in's method is one the business does not allow (FEAT-08) */
  signInBlocked?: 'password' | 'google';
  /** the business's idle limit for the app, in minutes (FEAT-08) */
  sessionIdleMinutes?: number | null;
  support?: { grantId: string; staffId: string; staffName: string; endsAt: string };
  /** set when the request is made with a business's API key (FEAT-05); it acts for the member who made the key */
  apiKey?: { id: string; name: string; scopes: string[] };
}

const store = new AsyncLocalStorage<RequestContext>();

export const runWithContext = <T>(ctx: RequestContext, fn: () => T): T => store.run(ctx, fn);
export const currentContext = (): RequestContext | undefined => store.getStore();
