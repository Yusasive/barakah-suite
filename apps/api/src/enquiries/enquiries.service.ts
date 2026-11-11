import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { enquirySchema } from '@barakah/contracts';
import { DbService } from '../db/db.service.js';

@Injectable()
export class EnquiriesService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  /** Stores a request from the public site. A filled-in hidden field means a robot: say thanks and keep nothing. */
  async receive(i: z.infer<typeof enquirySchema>, ip: string | undefined): Promise<void> {
    if (i.website) return;
    await this.db.withoutTenant((tx) =>
      tx.query(
        `INSERT INTO enquiries (id, kind, name, email, phone, business, message, ip_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          randomUUID(),
          i.kind,
          i.name,
          i.email.toLowerCase(),
          i.phone ?? null,
          i.business ?? null,
          i.message ?? null,
          ip ? createHash('sha256').update(ip).digest('hex') : null,
        ],
      ),
    );
  }
}
