import { Inject, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { PERMISSION_CATALOGUE } from '@barakah/contracts';
import { DbService } from '../db/db.service.js';
import { Logger } from '../logger/logger.js';

@Injectable()
export class CatalogueSyncService implements OnApplicationBootstrap {
  private synced = false;

  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(Logger) private readonly log: Logger,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.ensureSynced();
  }

  async ensureSynced(): Promise<boolean> {
    if (this.synced) return true;
    try {
      await this.sync();
      this.synced = true;
    } catch (err) {
      this.log.warn({ err }, 'permission catalogue not synchronised yet');
    }
    return this.synced;
  }

  async sync(): Promise<number> {
    return this.db.withoutTenant(async (tx) => {
      let added = 0;
      for (const key of PERMISSION_CATALOGUE) {
        const [module, resource, action] = key.split(':');
        const r = await tx.query(
          `INSERT INTO permissions (key, module, resource, action) VALUES ($1,$2,$3,$4) ON CONFLICT (key) DO NOTHING`,
          [key, module, resource, action],
        );
        added += r.rowCount ?? 0;
      }
      return added;
    });
  }
}
