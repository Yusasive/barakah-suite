import { Controller, Get, HttpCode, Inject } from '@nestjs/common';
import { CatalogueSyncService } from '../access/catalogue-sync.service.js';
import { DbService } from '../db/db.service.js';
import { Public } from '../common/public.decorator.js';
import { DomainError } from '../common/problem.js';

@Public()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(CatalogueSyncService) private readonly catalogue: CatalogueSyncService,
  ) {}

  /** Liveness: the process is up. Never touches dependencies. */
  @Get('live')
  @HttpCode(200)
  live() {
    return { status: 'ok' };
  }

  /** Readiness: dependencies are reachable. The load balancer uses this. */
  @Get('ready')
  async ready() {
    try {
      await this.db.ping();
      if (!(await this.catalogue.ensureSynced())) throw new Error('catalogue not synchronised');
    } catch {
      throw new DomainError('NOT_READY', 503, 'Database is not reachable');
    }
    return { status: 'ok', checks: { database: 'ok' } };
  }
}
