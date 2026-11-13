import { Inject, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service.js';
import { checkAvatar } from '../files/avatar.js';

/** A person's profile picture. Checked by content and size on the way in; the browser has already cropped and shrunk it. */
@Injectable()
export class AvatarService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  /** Stores (or replaces) the picture. Returns its version, which changes every time so the app can refresh what it has cached. */
  async set(userId: string, dataBase64: string): Promise<{ version: number }> {
    const { mime, content } = checkAvatar(dataBase64);
    const r = await this.db.forUser(userId, (tx) =>
      tx.query(
        `INSERT INTO user_avatars (user_id, mime, content) VALUES ($1,$2,$3)
         ON CONFLICT (user_id) DO UPDATE SET mime=EXCLUDED.mime, content=EXCLUDED.content, updated_at=now()
         RETURNING (extract(epoch from updated_at) * 1000)::bigint AS v`,
        [userId, mime, content],
      ),
    );
    return { version: Number(r.rows[0].v) };
  }

  async remove(userId: string): Promise<void> {
    await this.db.forUser(userId, (tx) =>
      tx.query(`DELETE FROM user_avatars WHERE user_id=$1`, [userId]),
    );
  }

  async get(userId: string): Promise<{ mime: string; content: Buffer; version: number } | null> {
    const r = (
      await this.db.forUser(userId, (tx) =>
        tx.query(
          `SELECT mime, content, (extract(epoch from updated_at) * 1000)::bigint AS v FROM user_avatars WHERE user_id=$1`,
          [userId],
        ),
      )
    ).rows[0];
    return r
      ? { mime: r.mime as string, content: r.content as Buffer, version: Number(r.v) }
      : null;
  }
}
