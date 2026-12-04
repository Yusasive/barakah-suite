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
}

const store = new AsyncLocalStorage<RequestContext>();

export const runWithContext = <T>(ctx: RequestContext, fn: () => T): T => store.run(ctx, fn);
export const currentContext = (): RequestContext | undefined => store.getStore();
