import { Controller, Get, HttpCode, Inject } from '@nestjs/common';
import { DbService } from '../db/db.service.js';
import { DomainError } from '../common/problem.js';

@Controller('health')
export class HealthController {
  constructor(@Inject(DbService) private readonly db: DbService) {}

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
    } catch {
      throw new DomainError('NOT_READY', 503, 'Database is not reachable');
    }
    return { status: 'ok', checks: { database: 'ok' } };
  }
}
