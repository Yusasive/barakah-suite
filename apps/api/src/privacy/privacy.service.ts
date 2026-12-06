import { Inject, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import JSZip from 'jszip';
import { AuditService } from '../audit/audit.service.js';
import { Clock } from '../common/clock.js';
import { csvRow } from '../common/csv.js';
import { type Env, ENV } from '../config/env.js';
import { DbService } from '../db/db.service.js';
import { Logger } from '../logger/logger.js';
import { PlatformDbService } from '../platform/admin/platform-db.service.js';

/** Columns never put in a business export: secrets, token hashes, encrypted values and file bytes. */
const HIDDEN_COLUMN = /(secret|token|hash|password|_enc$|api_key|private)/i;
const ROWS_PER_TABLE = 200_000;

/**
 * Data rights under Nigeria's data protection law (SEC-10): a person can take a copy of what the platform holds
 * about them, an owner can take every record of their business, and a deleted account is anonymised once its
 * 14 days of grace are over.
 */
@Injectable()
export class PrivacyService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PlatformDbService) private readonly platform: PlatformDbService,
    @Inject(AuditService) private readonly audits: AuditService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Logger) private readonly log: Logger,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.JOBS_ENABLED !== 'true' || !this.platform.enabled) return;
    this.timer = setInterval(
      () =>
        void this.anonymiseDue().catch((err) =>
          this.log.error({ err }, 'account deletion job failed'),
        ),
      60 * 60_000,
    );
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Everything held about one person, readable by them. Secrets (password hash, authenticator key) are left out. */
  async exportPersonal(userId: string) {
    const profile = await this.db.forUser(userId, async (tx) => {
      const u = (
        await tx.query(
          `SELECT id, email, name, phone, status, created_at, email_verified_at, totp_enabled_at,
                  deletion_requested_at, deletion_due_at
             FROM users WHERE id = $1`,
          [userId],
        )
      ).rows[0];
      const sessions = (
        await tx.query(
          `SELECT created_at, expires_at, revoked_at, ip, user_agent FROM refresh_tokens
            WHERE user_id = $1 ORDER BY created_at DESC LIMIT 500`,
          [userId],
        )
      ).rows;
      const memberships = (
        await tx.query(
          `SELECT t.id AS company_id, t.name AS company, r.name AS role, tu.status, tu.created_at AS joined_at
             FROM tenant_users tu JOIN tenants t ON t.id = tu.tenant_id
             JOIN roles r ON r.tenant_id = tu.tenant_id AND r.id = tu.role_id
            WHERE tu.user_id = $1`,
          [userId],
        )
      ).rows;
      const avatar = (
        await tx.query(`SELECT updated_at FROM user_avatars WHERE user_id = $1`, [userId])
      ).rows[0];
      return { u, sessions, memberships, avatar };
    });
    // what they did in each business they belong to
    const activity: Record<string, unknown[]> = {};
    for (const m of profile.memberships as Array<{ company_id: string; company: string }>) {
      activity[m.company] = (
        await this.db.forTenant(
          m.company_id,
          (tx) =>
            tx.query(
              `SELECT created_at, module, action, summary FROM audit_log
                WHERE actor_id = $1 ORDER BY created_at DESC LIMIT 2000`,
              [userId],
            ),
          { job: true },
        )
      ).rows;
    }
    await this.audits.recordStandalone({
      tenantId: null,
      actorId: userId,
      module: 'auth',
      action: 'personal_data_exported',
      category: 'security',
      entityType: 'user',
      entityId: userId,
      summary: 'Downloaded a copy of their personal data',
    });
    return {
      exportedAt: this.clock.now().toISOString(),
      about:
        'Everything Barakah Suite holds about you as a person. Records of the businesses you work in belong to those businesses; ask an owner for a business export.',
      profile: profile.u,
      profilePicture: profile.avatar ? { updatedAt: profile.avatar.updated_at } : null,
      memberships: profile.memberships,
      signIns: profile.sessions,
      activityByCompany: activity,
    };
  }

  /** Every record of one business, one CSV per table, in a zip. Row-level security keeps it to this business. */
  async exportBusiness(tenantId: string, actorId: string): Promise<{ zip: Buffer; name: string }> {
    const zip = new JSZip();
    const { company, tables } = await this.db.forTenant(
      tenantId,
      async (tx) => {
        const company = (await tx.query<{ name: string }>(`SELECT name FROM tenants LIMIT 1`))
          .rows[0]?.name;
        const cols = (
          await tx.query<{ table_name: string; column_name: string; data_type: string }>(
            `SELECT c.table_name, c.column_name, c.data_type
               FROM information_schema.columns c
               JOIN pg_class k ON k.relname = c.table_name AND k.relnamespace = 'public'::regnamespace
              WHERE c.table_schema = 'public' AND NOT k.relispartition AND k.relkind IN ('r', 'p')
                AND c.table_name IN (SELECT table_name FROM information_schema.columns
                                      WHERE table_schema = 'public' AND column_name = 'tenant_id')
              ORDER BY c.table_name, c.ordinal_position`,
          )
        ).rows;
        const byTable = new Map<string, string[]>();
        for (const c of cols) {
          if (c.data_type === 'bytea' || HIDDEN_COLUMN.test(c.column_name)) continue;
          byTable.set(c.table_name, [...(byTable.get(c.table_name) ?? []), c.column_name]);
        }
        const tables: Array<{ name: string; csv: string; rows: number }> = [];
        // the company profile itself (row-level security shows only this one)
        const profile = await tx.query(`SELECT * FROM tenants`);
        const profileCols = profile.fields
          .map((f) => f.name)
          .filter((c) => !HIDDEN_COLUMN.test(c) && !Buffer.isBuffer(profile.rows[0]?.[c]));
        tables.push({
          name: 'company',
          rows: profile.rowCount ?? 0,
          csv:
            '\ufeff' +
            csvRow(profileCols) +
            profile.rows.map((row) => csvRow(profileCols.map((c) => row[c]))).join(''),
        });
        for (const [table, columns] of byTable) {
          const list = columns.map((c) => `"${c.replace(/"/g, '""')}"`).join(', ');
          const r = await tx.query(
            `SELECT ${list} FROM "${table.replace(/"/g, '""')}" LIMIT ${ROWS_PER_TABLE}`,
          );
          if (!r.rowCount) continue;
          tables.push({
            name: table,
            rows: r.rowCount,
            csv:
              '\ufeff' +
              csvRow(columns) +
              r.rows.map((row) => csvRow(columns.map((c) => row[c]))).join(''),
          });
        }
        return { company: company ?? 'company', tables };
      },
      { job: true },
    );
    for (const t of tables) zip.file(`${t.name}.csv`, t.csv);
    zip.file(
      'README.txt',
      [
        `Export of ${company} from Barakah Suite, ${this.clock.now().toISOString()}.`,
        '',
        'One CSV file per kind of record. Files open in Excel, Google Sheets or LibreOffice.',
        'Left out for safety: passwords, sign-in tokens, encrypted bank account numbers and the bytes',
        'of uploaded files (download those from the records they are attached to).',
        '',
        ...tables.map((t) => `${t.name}.csv: ${t.rows} rows`),
      ].join('\r\n'),
    );
    await this.audits.recordStandalone({
      tenantId,
      actorId,
      module: 'org',
      action: 'business_data_exported',
      category: 'data',
      entityType: 'tenant',
      entityId: tenantId,
      summary: `Downloaded a full export of the business (${tables.length} kinds of record)`,
    });
    const slug =
      company
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'company';
    return {
      zip: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
      name: `${slug}-export-${this.clock.now().toISOString().slice(0, 10)}.zip`,
    };
  }

  /** Accounts whose 14 days are over lose everything that identifies the person; their records stay. */
  async anonymiseDue(): Promise<{ anonymised: number }> {
    // The platform role already reads accounts for the staff console; the queue worker never sees users at all.
    if (this.running || !this.platform.enabled) return { anonymised: 0 };
    this.running = true;
    let anonymised = 0;
    try {
      const due = (
        await this.platform.tx((tx) =>
          tx.query<{ id: string }>(
            `SELECT id FROM users WHERE deletion_due_at <= $1 AND deleted_at IS NULL LIMIT 200`,
            [this.clock.now().toISOString()],
          ),
        )
      ).rows;
      for (const { id } of due) {
        try {
          await this.anonymise(id);
          anonymised += 1;
        } catch (err) {
          this.log.error({ err, userId: id }, 'could not anonymise an account');
        }
      }
    } finally {
      this.running = false;
    }
    return { anonymised };
  }

  private async anonymise(userId: string): Promise<void> {
    const memberships = (
      await this.db.forUser(userId, (tx) =>
        tx.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM tenant_users WHERE user_id = $1 AND status <> 'deactivated'`,
          [userId],
        ),
      )
    ).rows;
    for (const m of memberships)
      await this.db.forTenant(
        m.tenant_id,
        async (tx) => {
          await tx.query(
            `UPDATE tenant_users SET status = 'deactivated' WHERE user_id = $1 AND tenant_id = $2`,
            [userId, m.tenant_id],
          );
          await this.audits.record(tx, {
            tenantId: m.tenant_id,
            module: 'org',
            action: 'member_account_deleted',
            category: 'access',
            entityType: 'user',
            entityId: userId,
            actorType: 'system',
            summary:
              'A member deleted their account; their access ended and their name was removed',
          });
        },
        { job: true },
      );
    await this.db.forUser(userId, async (tx) => {
      await tx.query(
        `UPDATE users SET name = 'Deleted user', email = 'deleted+' || id || '@deleted.invalid', phone = NULL,
                password_hash = NULL, totp_secret_enc = NULL, totp_enabled_at = NULL, totp_last_step = NULL,
                recovery_codes = '{}', status = 'disabled', deleted_at = $2
          WHERE id = $1`,
        [userId, this.clock.now().toISOString()],
      );
      await tx.query(`DELETE FROM user_avatars WHERE user_id = $1`, [userId]);
      await tx.query(
        `UPDATE refresh_tokens SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId, this.clock.now().toISOString()],
      );
    });
  }
}
