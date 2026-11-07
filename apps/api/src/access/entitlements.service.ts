import { Injectable } from '@nestjs/common';

/**
 * Which modules a company's plan includes (PRD RBAC-005). Billing (slice S5) replaces this with the real plan catalogue.
 * Until then every company has every module, so nothing is blocked by accident.
 */
@Injectable()
export class EntitlementsService {
  async modulesFor(_tenantId: string): Promise<ReadonlySet<string> | 'all'> {
    return 'all';
  }
}
