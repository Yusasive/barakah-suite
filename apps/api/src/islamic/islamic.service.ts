import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import {
  ZAKAH_ASNAF,
  type createBeneficiarySchema,
  type createDisbursementSchema,
  type createIslamicCampaignSchema,
  type createIslamicDonorSchema,
  type createIslamicFundSchema,
  type createQardHasanLoanSchema,
  type createWaqfAssetSchema,
  type createZakahAssessmentSchema,
  type decideDisbursementSchema,
  type recordDonationSchema,
  type recordPurificationEntrySchema,
  type recordQardHasanRepaymentSchema,
  type recordWaqfTransactionSchema,
  type recordZakahPaymentSchema,
  type updateZakahSettingsSchema,
} from '@barakah/contracts';
import PDFDocument from 'pdfkit';
import { ensureQardStaffReceivable } from '../accounting/shared.js';
import { AuditService } from '../audit/audit.service.js';
import { safeEqual } from '../auth/crypto.js';
import { DomainError } from '../common/domain-error.js';
import { type Env, ENV } from '../config/env.js';
import { PostingEngine } from '../core/ledger/posting.engine.js';
import { DbService, type Tx } from '../db/db.service.js';
import { spendableFor } from './foundation-logic.js';
import { loadFundAvailability } from './fund-availability.js';
import {
  calculateZakah,
  computeFundMovement,
  computeWaqfDistributableIncome,
  generateQardHasanSchedule,
  generateQardHasanScheduleByRate,
  gregorianToHijri,
} from './islamic-logic.js';

const fail = (code: string, status: number, msg: string) => new DomainError(code, status, msg);

function refNo(prefix: string): string {
  return `${prefix}-${new Date().getUTCFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function formatKoboLabel(kobo: bigint): string {
  const whole = kobo / 100n;
  const frac = (kobo % 100n).toString().padStart(2, '0');
  return `NGN ${whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
}

async function buildSimplePdf(title: string, lines: Array<[string, string]>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(18).text('Barakah Suite — Halal Finance', { align: 'left' });
    doc.moveDown(0.3);
    doc.fontSize(14).text(title, { align: 'left' });
    doc.moveDown(1);

    for (const [k, v] of lines) {
      doc.fontSize(10).text(`${k}: `, { continued: true }).text(v);
      doc.moveDown(0.35);
    }

    doc.moveDown(1.5);
    doc.fontSize(9).text('Generated deterministically from verified Barakah Suite ledger records.');
    doc.end();
  });
}

/** What a Zakah calculator export holds: the lines typed in, the totals, and the nisab used. */
export const ZAKAH_CALC_ASSETS = [
  ['cash', 'Cash in hand and in the bank'],
  ['gold', 'Gold and silver (value today)'],
  ['stock', 'Stock held for sale (value at today’s selling price)'],
  ['receivables', 'Money owed to you that you expect to be paid'],
  ['investments', 'Shares and investments held for trading'],
  ['other', 'Other zakatable assets'],
] as const;
export const ZAKAH_CALC_LIABILITIES = [
  ['payables', 'Debts due within the year (suppliers, bills)'],
  ['wages', 'Wages, taxes and rent due now'],
] as const;

interface ZakahWorking {
  company: string;
  preparedOn: string;
  standard: 'gold' | 'silver';
  nisab: {
    kobo: bigint;
    grams: string;
    pricePerGramKobo: bigint;
    effectiveDate: string;
    source: string;
  } | null;
  rateBps: number;
  assets: Array<[string, bigint]>;
  liabilities: Array<[string, bigint]>;
  totalAssets: bigint;
  totalOwed: bigint;
  base: bigint;
  reaches: boolean | null;
  due: bigint;
}

const DISCLAIMER =
  'A guide, not a ruling: ask a scholar about anything particular to your situation. Zakah is due once wealth at or above the nisab has been held for a lunar year (hawl).';

function zakahWorkingPdf(w: ZakahWorking): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const left = 48;
    const right = doc.page.width - 48;
    const row = (label: string, value: string, bold = false) => {
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10);
      doc.text(label, left, y, { width: right - left - 160 });
      const h = doc.y;
      doc.text(value, right - 160, y, { width: 160, align: 'right' });
      doc.y = Math.max(h, doc.y) + 4;
    };
    const heading = (t: string) => {
      doc.moveDown(0.6);
      doc.font('Helvetica-Bold').fontSize(12).text(t, left);
      doc
        .moveTo(left, doc.y + 2)
        .lineTo(right, doc.y + 2)
        .strokeColor('#cccccc')
        .stroke();
      doc.moveDown(0.5);
    };
    doc.font('Helvetica-Bold').fontSize(18).text('Zakah calculation', left);
    doc.font('Helvetica').fontSize(10).fillColor('#555555');
    doc.text(`${w.company} · prepared ${w.preparedOn}`);
    doc.fillColor('#000000');

    heading('What you hold');
    for (const [l, v] of w.assets) row(l, formatKoboLabel(v));
    row('Zakatable assets', formatKoboLabel(w.totalAssets), true);
    heading('What you owe now');
    for (const [l, v] of w.liabilities) row(l, formatKoboLabel(v));
    row('Debts taken off', formatKoboLabel(w.totalOwed), true);

    heading('Result');
    row('Net zakatable wealth', formatKoboLabel(w.base), true);
    if (w.nisab) {
      row(
        `Nisab (${w.standard === 'gold' ? 'gold' : 'silver'}, ${w.nisab.grams} g at ${formatKoboLabel(w.nisab.pricePerGramKobo)} a gram, ${w.nisab.effectiveDate})`,
        formatKoboLabel(w.nisab.kobo),
      );
      row('Reaches the nisab', w.reaches ? 'Yes' : 'No');
    } else {
      row('Nisab', `No ${w.standard} price is set, so the nisab was not checked`);
    }
    row(`Zakah due (${(w.rateBps / 100).toFixed(1)}%)`, formatKoboLabel(w.due), true);

    doc.moveDown(1.2);
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#555555')
      .text(DISCLAIMER, left, doc.y, {
        width: right - left,
      });
    if (w.nisab?.source) doc.text(`Nisab source: ${w.nisab.source}`, { width: right - left });
    doc.end();
  });
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** A Word document (HTML that Word and Google Docs open as a .doc). */
function zakahWorkingDoc(w: ZakahWorking): Buffer {
  const tr = (l: string, v: string, bold = false) =>
    `<tr${bold ? ' class="b"' : ''}><td>${esc(l)}</td><td class="n">${esc(v)}</td></tr>`;
  const section = (title: string, rows: string) => `<h2>${esc(title)}</h2><table>${rows}</table>`;
  const html = `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>Zakah calculation</title>
<style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt}h1{font-size:20pt;margin:0}h2{font-size:13pt;margin:18pt 0 4pt;border-bottom:1px solid #ccc}table{width:100%;border-collapse:collapse}td{padding:3pt 0}td.n{text-align:right;white-space:nowrap}tr.b td{font-weight:bold;border-top:1px solid #ccc}.m{color:#555;font-size:9pt}</style></head><body>
<h1>Zakah calculation</h1><p class="m">${esc(w.company)} · prepared ${esc(w.preparedOn)}</p>
${section('What you hold', w.assets.map(([l, v]) => tr(l, formatKoboLabel(v))).join('') + tr('Zakatable assets', formatKoboLabel(w.totalAssets), true))}
${section('What you owe now', w.liabilities.map(([l, v]) => tr(l, formatKoboLabel(v))).join('') + tr('Debts taken off', formatKoboLabel(w.totalOwed), true))}
${section(
  'Result',
  tr('Net zakatable wealth', formatKoboLabel(w.base), true) +
    (w.nisab
      ? tr(
          `Nisab (${w.standard}, ${w.nisab.grams} g at ${formatKoboLabel(w.nisab.pricePerGramKobo)} a gram, ${w.nisab.effectiveDate})`,
          formatKoboLabel(w.nisab.kobo),
        ) + tr('Reaches the nisab', w.reaches ? 'Yes' : 'No')
      : tr('Nisab', `No ${w.standard} price is set, so the nisab was not checked`)) +
    tr(`Zakah due (${(w.rateBps / 100).toFixed(1)}%)`, formatKoboLabel(w.due), true),
)}
<p class="m">${esc(DISCLAIMER)}</p>${w.nisab?.source ? `<p class="m">Nisab source: ${esc(w.nisab.source)}</p>` : ''}
</body></html>`;
  return Buffer.from(html, 'utf8');
}

@Injectable()
export class IslamicService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(PostingEngine) private readonly posting: PostingEngine,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private appealSig(tenantId: string, campaignId: string): string {
    return createHmac('sha256', this.env.JWT_SECRET)
      .update(`appeal-share:${tenantId}:${campaignId}`)
      .digest('base64url')
      .slice(0, 32);
  }

  appealShareToken(tenantId: string, campaignId: string): string {
    return `${tenantId}.${campaignId}.${this.appealSig(tenantId, campaignId)}`;
  }

  appealShareUrl(tenantId: string, campaignId: string): string {
    return `${this.env.APP_BASE_URL.replace(/\/$/, '')}/appeal/${this.appealShareToken(tenantId, campaignId)}`;
  }

  async publicAppeal(token: string) {
    const m = /^([0-9a-f-]{36})\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{32})$/i.exec(token.trim());
    if (!m) throw fail('LINK_INVALID', 404, 'This appeal link is not valid');
    const tenantId = m[1]!.toLowerCase();
    const campaignId = m[2]!.toLowerCase();
    if (!safeEqual(m[3]!, this.appealSig(tenantId, campaignId))) {
      throw fail('LINK_INVALID', 404, 'This appeal link is not valid');
    }

    return this.db.forTenant(tenantId, async (tx) => {
      const c = (
        await tx.query<{
          id: string;
          name: string;
          description: string | null;
          target_amount_kobo: string;
          raised_kobo: string;
          start_date: string;
          end_date: string | null;
          status: string;
          payment_url: string | null;
          fund_name: string;
          fund_type: string;
          foundation_name: string;
        }>(
          `SELECT c.id, c.name, c.description, c.target_amount_kobo::text,
                  COALESCE((SELECT SUM(d.amount_kobo) FROM islamic_donations d WHERE d.campaign_id = c.id), 0)::text AS raised_kobo,
                  c.start_date::text, c.end_date::text, c.status, c.payment_url,
                  f.name AS fund_name, f.fund_type,
                  t.name AS foundation_name
             FROM islamic_campaigns c
             JOIN islamic_funds f ON f.id = c.fund_id
             JOIN tenants t ON t.id = c.tenant_id
            WHERE c.id = $1`,
          [campaignId],
        )
      ).rows[0];
      if (!c) throw fail('NOT_FOUND', 404, 'Appeal not found');

      const bank = (
        await tx.query<{
          bank_name: string | null;
          account_name: string | null;
          account_number: string | null;
          name: string;
        }>(
          `SELECT name, bank_name, account_name, account_number
             FROM bank_accounts
            WHERE is_active = true
            ORDER BY is_default DESC, created_at ASC
            LIMIT 1`,
        )
      ).rows[0];

      return {
        foundationName: c.foundation_name,
        appealName: c.name,
        description: c.description,
        fundName: c.fund_name,
        fundType: c.fund_type,
        targetAmountKobo: c.target_amount_kobo,
        raisedKobo: c.raised_kobo,
        startDate: c.start_date,
        endDate: c.end_date,
        status: c.status,
        paymentUrl: c.payment_url,
        bankAccount: bank
          ? {
              bankName: bank.bank_name || bank.name,
              accountName: bank.account_name || c.foundation_name,
              accountNumber: bank.account_number,
            }
          : null,
      };
    });
  }

  private cashOrBankKey(method: string): 'CASH' | 'BANK_DEFAULT' {
    return method === 'cash' ? 'CASH' : 'BANK_DEFAULT';
  }

  private async tryPost(
    tx: Tx,
    tenantId: string,
    req: Parameters<PostingEngine['post']>[2],
  ): Promise<string | null> {
    const periodQ = await tx.query(
      `SELECT id FROM fiscal_periods WHERE tenant_id = $1 AND status = 'open' AND $2::date BETWEEN start_date AND end_date LIMIT 1`,
      [tenantId, req.entryDate],
    );
    if (periodQ.rowCount === 0) return null;
    const posted = await this.posting.post(tx, tenantId, req);
    return posted.id;
  }

  // ---------------------------------------------------------------- Shariah Compliance Dashboard

  async getDashboard(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const zakahQ = await tx.query<{
        total_due: string;
        total_paid: string;
        open_count: number;
      }>(
        `SELECT COALESCE(SUM(zakah_due_kobo), 0)::text AS total_due,
                COALESCE(SUM(paid_kobo), 0)::text AS total_paid,
                COUNT(*) FILTER (WHERE status IN ('approved', 'partly_paid'))::int AS open_count
           FROM zakah_assessments`,
      );
      const purQ = await tx.query<{ inflows: string; outflows: string }>(
        `SELECT COALESCE(SUM(amount_kobo) FILTER (WHERE direction = 'inflow'), 0)::text AS inflows,
                COALESCE(SUM(amount_kobo) FILTER (WHERE direction = 'disbursement'), 0)::text AS outflows
           FROM purification_entries`,
      );
      const fundQ = await tx.query<{
        restricted_total: string;
        unrestricted_total: string;
        fund_count: number;
      }>(
        `SELECT COALESCE(SUM(current_balance_kobo) FILTER (WHERE restricted = true), 0)::text AS restricted_total,
                COALESCE(SUM(current_balance_kobo) FILTER (WHERE restricted = false), 0)::text AS unrestricted_total,
                COUNT(*)::int AS fund_count
           FROM islamic_funds`,
      );
      const waqfQ = await tx.query<{ capital_total: string; asset_count: number }>(
        `SELECT COALESCE(SUM(capital_value_kobo), 0)::text AS capital_total, COUNT(*)::int AS asset_count
           FROM waqf_assets WHERE status = 'active'`,
      );
      const qardQ = await tx.query<{ outstanding: string; active_count: number }>(
        `SELECT COALESCE(SUM(principal_kobo - repaid_kobo), 0)::text AS outstanding,
                COUNT(*) FILTER (WHERE status = 'active')::int AS active_count
           FROM qard_hasan_loans`,
      );
      const purEntries = await tx.query<{
        id: string;
        direction: string;
        amount_kobo: string;
        entry_date: string;
        source_or_recipient: string;
        notes: string;
        method: string;
      }>(
        `SELECT id, direction, amount_kobo::text, entry_date::text, source_or_recipient, notes, method
           FROM purification_entries ORDER BY entry_date DESC, created_at DESC LIMIT 50`,
      );

      const zakahDue = BigInt(zakahQ.rows[0]?.total_due ?? '0');
      const zakahPaid = BigInt(zakahQ.rows[0]?.total_paid ?? '0');
      const purIn = BigInt(purQ.rows[0]?.inflows ?? '0');
      const purOut = BigInt(purQ.rows[0]?.outflows ?? '0');

      return {
        zakahOutstandingKobo: (zakahDue > zakahPaid ? zakahDue - zakahPaid : 0n).toString(),
        zakahOpenCount: zakahQ.rows[0]?.open_count ?? 0,
        purificationBalanceKobo: (purIn - purOut).toString(),
        purificationInflowKobo: purIn.toString(),
        purificationDisbursedKobo: purOut.toString(),
        restrictedFundsBalanceKobo: fundQ.rows[0]?.restricted_total ?? '0',
        unrestrictedFundsBalanceKobo: fundQ.rows[0]?.unrestricted_total ?? '0',
        fundCount: fundQ.rows[0]?.fund_count ?? 0,
        waqfCapitalKobo: waqfQ.rows[0]?.capital_total ?? '0',
        waqfAssetCount: waqfQ.rows[0]?.asset_count ?? 0,
        qardOutstandingKobo: qardQ.rows[0]?.outstanding ?? '0',
        qardActiveCount: qardQ.rows[0]?.active_count ?? 0,
        purificationEntries: purEntries.rows,
      };
    });
  }

  // ---------------------------------------------------------------- Purification

  async recordPurification(
    tenantId: string,
    userId: string,
    input: z.infer<typeof recordPurificationEntrySchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      if (input.direction === 'disbursement') {
        const balQ = await tx.query<{ inflows: string; outflows: string }>(
          `SELECT COALESCE(SUM(amount_kobo) FILTER (WHERE direction = 'inflow'), 0)::text AS inflows,
                  COALESCE(SUM(amount_kobo) FILTER (WHERE direction = 'disbursement'), 0)::text AS outflows
             FROM purification_entries`,
        );
        const avail = BigInt(balQ.rows[0]?.inflows ?? '0') - BigInt(balQ.rows[0]?.outflows ?? '0');
        if (BigInt(input.amountKobo) > avail) {
          throw fail(
            'INSUFFICIENT_PURIFICATION_BALANCE',
            409,
            'Purification disbursement exceeds the available Purification Account balance.',
          );
        }
      }

      const id = randomUUID();
      const amount = BigInt(input.amountKobo);
      const bankKey = this.cashOrBankKey(input.method);

      const entryId = await this.tryPost(tx, tenantId, {
        entryDate: input.entryDate,
        sourceType: `purification_${input.direction}`,
        sourceId: id,
        currency: 'NGN',
        memo: `Purification ${input.direction}: ${input.sourceOrRecipient}`,
        postedBy: userId,
        lines:
          input.direction === 'inflow'
            ? [
                { accountKey: bankKey, debit: amount },
                { accountKey: 'NON_COMPLIANT_INCOME', credit: amount },
              ]
            : [
                { accountKey: 'NON_COMPLIANT_INCOME', debit: amount },
                { accountKey: bankKey, credit: amount },
              ],
      });

      await tx.query(
        `INSERT INTO purification_entries (
           id, tenant_id, direction, amount_kobo, entry_date, source_or_recipient, notes, method, journal_entry_id, created_by
         ) VALUES ($1, $2, $3, $4::bigint, $5::date, $6, $7, $8, $9, $10)`,
        [
          id,
          tenantId,
          input.direction,
          input.amountKobo,
          input.entryDate,
          input.sourceOrRecipient,
          input.notes,
          input.method,
          entryId,
          userId,
        ],
      );

      await this.audit.record(tx, {
        module: 'islamic',
        action: `purification.${input.direction}`,
        category: 'financial',
        entityType: 'purification_entry',
        entityId: id,
        changes: { amountKobo: { to: input.amountKobo } },
      });

      return { id, entryId };
    });
  }

  // ---------------------------------------------------------------- Zakah

  async getZakahOverview(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const nisabQ = await tx.query<{
        standard: string;
        weight_grams: string;
        price_per_gram_kobo: string;
        nisab_kobo: string;
        effective_date: string;
        source_note: string;
      }>(
        `SELECT DISTINCT ON (standard) standard, weight_grams::text, price_per_gram_kobo::text,
                nisab_kobo::text, effective_date::text, source_note
           FROM zakah_nisab_rates
          ORDER BY standard, effective_date DESC, created_at DESC`,
      );
      const settingsQ = await tx.query(`SELECT * FROM zakah_settings WHERE tenant_id = $1`, [
        tenantId,
      ]);
      const assessmentsQ = await tx.query(
        `SELECT id, assessment_no, mode, assessment_date::text, hijri_date, hijri_year,
                nisab_standard, nisab_kobo::text, zakatable_base_kobo::text, rate_bps,
                zakah_due_kobo::text, paid_kobo::text, status, override_reason, created_at::text
           FROM zakah_assessments ORDER BY assessment_date DESC, created_at DESC`,
      );
      const paymentsQ = await tx.query(
        `SELECT id, assessment_id, amount_kobo::text, paid_date::text, method, recipient_name, notes
           FROM zakah_payments ORDER BY paid_date DESC, created_at DESC`,
      );
      return {
        nisabRates: nisabQ.rows,
        settings: settingsQ.rows[0] ?? {
          nisab_standard: 'gold',
          calculation_method: 'net_zakatable_assets',
          hawl_day_hijri: 1,
          hawl_month_hijri: 9,
          rate_bps: 250,
          accrual_enabled: true,
        },
        assessments: assessmentsQ.rows,
        payments: paymentsQ.rows,
      };
    });
  }

  async updateZakahSettings(tenantId: string, input: z.infer<typeof updateZakahSettingsSchema>) {
    return this.db.forTenant(tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO zakah_settings (
           tenant_id, nisab_standard, calculation_method, hawl_day_hijri, hawl_month_hijri,
           rate_bps, accrual_enabled, default_beneficiary_id
         ) VALUES (
           $1, COALESCE($2, 'gold'), COALESCE($3, 'net_zakatable_assets'),
           COALESCE($4, 1), COALESCE($5, 9), COALESCE($6, 250), COALESCE($7, true), $8
         )
         ON CONFLICT (tenant_id) DO UPDATE SET
           nisab_standard = COALESCE($2, zakah_settings.nisab_standard),
           calculation_method = COALESCE($3, zakah_settings.calculation_method),
           hawl_day_hijri = COALESCE($4, zakah_settings.hawl_day_hijri),
           hawl_month_hijri = COALESCE($5, zakah_settings.hawl_month_hijri),
           rate_bps = COALESCE($6, zakah_settings.rate_bps),
           accrual_enabled = COALESCE($7, zakah_settings.accrual_enabled),
           default_beneficiary_id = CASE WHEN $9::boolean THEN $8 ELSE zakah_settings.default_beneficiary_id END,
           updated_at = now()`,
        [
          tenantId,
          input.nisabStandard ?? null,
          input.calculationMethod ?? null,
          input.hawlDayHijri ?? null,
          input.hawlMonthHijri ?? null,
          input.rateBps ?? null,
          input.accrualEnabled ?? null,
          input.defaultBeneficiaryId ?? null,
          input.defaultBeneficiaryId !== undefined,
        ],
      );
      await this.audit.record(tx, {
        module: 'islamic',
        action: 'zakah.settings_updated',
        category: 'data',
        entityType: 'zakah_settings',
        entityId: tenantId,
      });
      return { ok: true };
    });
  }

  async createZakahAssessment(
    tenantId: string,
    userId: string,
    input: z.infer<typeof createZakahAssessmentSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const settingsQ = await tx.query<{ rate_bps: number; nisab_standard: string }>(
        `SELECT rate_bps, nisab_standard FROM zakah_settings WHERE tenant_id = $1`,
        [tenantId],
      );
      const rateBps = settingsQ.rows[0]?.rate_bps ?? 250;
      const standard = input.nisabStandard ?? settingsQ.rows[0]?.nisab_standard ?? 'gold';

      const nisabQ = await tx.query<{ nisab_kobo: string }>(
        `SELECT nisab_kobo::text FROM zakah_nisab_rates
          WHERE standard = $1 ORDER BY effective_date DESC, created_at DESC LIMIT 1`,
        [standard],
      );
      const nisabKobo = BigInt(nisabQ.rows[0]?.nisab_kobo ?? '892500000');

      let cashKobo = BigInt(input.cashAndBankKobo ?? '0');
      let recvKobo = BigInt(input.receivablesKobo ?? '0');
      let invKobo = BigInt(input.inventoryKobo ?? '0');
      const investKobo = BigInt(input.shortTermInvestmentsKobo ?? '0');
      let liabKobo = BigInt(input.deductibleLiabilitiesKobo ?? '0');

      if (input.mode === 'ledger') {
        // Compute live ledger balances from journal_lines joined to accounts by code prefix
        const balQ = await tx.query<{ code: string; net: string }>(
          `SELECT a.code, (COALESCE(SUM(jl.debit), 0) - COALESCE(SUM(jl.credit), 0))::text AS net
             FROM accounts a
             LEFT JOIN journal_lines jl ON jl.account_id = a.id AND jl.tenant_id = a.tenant_id
            WHERE a.tenant_id = $1
              AND a.code IN ('1100', '1110', '1200', '1400', '2100', '2150', '2300', '2410', '2420', '2430', '2440')
            GROUP BY a.code`,
          [tenantId],
        );
        const byCode = new Map(balQ.rows.map((r) => [r.code, BigInt(r.net)]));
        const pos = (v: bigint) => (v > 0n ? v : 0n);
        if (input.cashAndBankKobo === undefined) {
          cashKobo = pos((byCode.get('1100') ?? 0n) + (byCode.get('1110') ?? 0n));
        }
        if (input.receivablesKobo === undefined) {
          recvKobo = pos(byCode.get('1200') ?? 0n);
        }
        if (input.inventoryKobo === undefined) {
          invKobo = pos(byCode.get('1400') ?? 0n);
        }
        if (input.deductibleLiabilitiesKobo === undefined) {
          const sumLiab =
            -(byCode.get('2100') ?? 0n) -
            (byCode.get('2150') ?? 0n) -
            (byCode.get('2300') ?? 0n) -
            (byCode.get('2410') ?? 0n) -
            (byCode.get('2420') ?? 0n) -
            (byCode.get('2430') ?? 0n) -
            (byCode.get('2440') ?? 0n);
          liabKobo = pos(sumLiab);
        }
      }

      const totalAssets = cashKobo + recvKobo + invKobo + investKobo;
      const calc = calculateZakah({
        zakatableAssetsKobo: totalAssets,
        deductibleLiabilitiesKobo: liabKobo,
        nisabKobo,
        rateBps,
      });

      const hijri = gregorianToHijri(input.assessmentDate);
      const id = randomUUID();
      const assessmentNo = refNo('ZAK');

      await tx.query(
        `INSERT INTO zakah_assessments (
           id, tenant_id, assessment_no, mode, assessment_date, hijri_date, hijri_year,
           nisab_standard, nisab_kobo, cash_and_bank_kobo, receivables_kobo, inventory_kobo,
           short_term_investments_kobo, deductible_liabilities_kobo, zakatable_base_kobo,
           rate_bps, zakah_due_kobo, override_reason, status, created_by
         ) VALUES (
           $1, $2, $3, $4, $5::date, $6, $7, $8, $9::bigint, $10::bigint, $11::bigint,
           $12::bigint, $13::bigint, $14::bigint, $15::bigint, $16, $17::bigint, $18, 'draft', $19
         )`,
        [
          id,
          tenantId,
          assessmentNo,
          input.mode,
          input.assessmentDate,
          hijri.formatted,
          hijri.year,
          standard,
          nisabKobo.toString(),
          cashKobo.toString(),
          recvKobo.toString(),
          invKobo.toString(),
          investKobo.toString(),
          liabKobo.toString(),
          calc.zakatableBaseKobo.toString(),
          rateBps,
          calc.zakahDueKobo.toString(),
          input.overrideReason ?? null,
          userId,
        ],
      );

      await this.audit.record(tx, {
        module: 'islamic',
        action: 'zakah.assessment_created',
        category: 'data',
        entityType: 'zakah_assessment',
        entityId: id,
        changes: { zakahDueKobo: { to: calc.zakahDueKobo.toString() } },
      });

      return {
        id,
        assessmentNo,
        hijriDate: hijri.formatted,
        zakatableBaseKobo: calc.zakatableBaseKobo.toString(),
        zakahDueKobo: calc.zakahDueKobo.toString(),
        meetsNisab: calc.meetsNisab,
      };
    });
  }

  async approveZakahAssessment(tenantId: string, userId: string, assessmentId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const q = await tx.query<{
        id: string;
        assessment_no: string;
        assessment_date: string;
        zakah_due_kobo: string;
        status: string;
      }>(
        `SELECT id, assessment_no, assessment_date::text, zakah_due_kobo::text, status
           FROM zakah_assessments WHERE id = $1 FOR UPDATE`,
        [assessmentId],
      );
      const a = q.rows[0];
      if (!a) throw fail('NOT_FOUND', 404, 'Zakah assessment not found.');
      if (a.status !== 'draft') {
        throw fail('INVALID_STATE', 409, 'Only draft assessments can be approved.');
      }

      const settingsQ = await tx.query<{ accrual_enabled: boolean }>(
        `SELECT accrual_enabled FROM zakah_settings WHERE tenant_id = $1`,
        [tenantId],
      );
      const accrual = settingsQ.rows[0]?.accrual_enabled ?? true;
      const due = BigInt(a.zakah_due_kobo);
      let entryId: string | null = null;

      if (accrual && due > 0n) {
        entryId = await this.tryPost(tx, tenantId, {
          entryDate: a.assessment_date,
          sourceType: 'zakah_accrual',
          sourceId: a.id,
          currency: 'NGN',
          memo: `Zakah accrual (${a.assessment_no})`,
          postedBy: userId,
          lines: [
            { accountKey: 'ZAKAH_DISTRIBUTION', debit: due },
            { accountKey: 'ZAKAH_PAYABLE', credit: due },
          ],
        });
      }

      const nextStatus = due === 0n ? 'paid' : 'approved';
      await tx.query(
        `UPDATE zakah_assessments
            SET status = $2, accrual_entry_id = $3, approved_by = $4, approved_at = now(), updated_at = now()
          WHERE id = $1`,
        [assessmentId, nextStatus, entryId, userId],
      );

      return { status: nextStatus, accrualEntryId: entryId };
    });
  }

  async recordZakahPayment(
    tenantId: string,
    userId: string,
    assessmentId: string,
    input: z.infer<typeof recordZakahPaymentSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const q = await tx.query<{
        id: string;
        assessment_no: string;
        zakah_due_kobo: string;
        paid_kobo: string;
        status: string;
        accrual_entry_id: string | null;
      }>(
        `SELECT id, assessment_no, zakah_due_kobo::text, paid_kobo::text, status, accrual_entry_id
           FROM zakah_assessments WHERE id = $1 FOR UPDATE`,
        [assessmentId],
      );
      const a = q.rows[0];
      if (!a) throw fail('NOT_FOUND', 404, 'Zakah assessment not found.');
      if (a.status === 'draft' || a.status === 'paid') {
        throw fail('INVALID_STATE', 409, `Cannot record payment for a ${a.status} assessment.`);
      }

      const due = BigInt(a.zakah_due_kobo);
      const paid = BigInt(a.paid_kobo);
      const amt = BigInt(input.amountKobo);
      if (paid + amt > due) {
        throw fail('VALIDATION_ERROR', 400, 'Payment exceeds remaining Zakah due.');
      }

      const payId = randomUUID();
      const debitKey = a.accrual_entry_id ? 'ZAKAH_PAYABLE' : 'ZAKAH_DISTRIBUTION';
      const entryId =
        input.method === 'in_kind'
          ? null
          : await this.tryPost(tx, tenantId, {
              entryDate: input.paidDate,
              sourceType: 'zakah_payment',
              sourceId: payId,
              currency: 'NGN',
              memo: `Zakah payment to ${input.recipientName} (${a.assessment_no})`,
              postedBy: userId,
              lines: [
                { accountKey: debitKey, debit: amt },
                { accountKey: this.cashOrBankKey(input.method), credit: amt },
              ],
            });

      await tx.query(
        `INSERT INTO zakah_payments (
           id, tenant_id, assessment_id, amount_kobo, paid_date, method, recipient_name, beneficiary_id, notes, entry_id, created_by
         ) VALUES ($1, $2, $3, $4::bigint, $5::date, $6, $7, $8, $9, $10, $11)`,
        [
          payId,
          tenantId,
          assessmentId,
          amt.toString(),
          input.paidDate,
          input.method,
          input.recipientName,
          input.beneficiaryId ?? null,
          input.notes ?? null,
          entryId,
          userId,
        ],
      );

      const newPaid = paid + amt;
      const nextStatus = newPaid >= due ? 'paid' : 'partly_paid';
      await tx.query(
        `UPDATE zakah_assessments SET paid_kobo = $2::bigint, status = $3, updated_at = now() WHERE id = $1`,
        [assessmentId, newPaid.toString(), nextStatus],
      );

      return { id: payId, status: nextStatus, entryId };
    });
  }

  /**
   * The Zakah calculator's working as a PDF or Word document. Nothing is saved: the figures typed in are worked
   * through here again, with today's nisab and the business's rate, so the document matches the rules, not the browser.
   */
  async zakahCalculatorExport(
    tenantId: string,
    input: { standard?: 'gold' | 'silver'; values: Record<string, string> },
    format: 'pdf' | 'doc',
  ): Promise<{ content: Buffer; mime: string; fileName: string }> {
    const ctx = await this.db.forTenant(tenantId, async (tx) => {
      const settings = (
        await tx.query<{ nisab_standard: 'gold' | 'silver'; rate_bps: number }>(
          `SELECT nisab_standard, rate_bps FROM zakah_settings WHERE tenant_id = $1`,
          [tenantId],
        )
      ).rows[0];
      const standard = input.standard ?? settings?.nisab_standard ?? 'gold';
      const nisab = (
        await tx.query<{
          weight_grams: string;
          price_per_gram_kobo: string;
          nisab_kobo: string;
          effective_date: string;
          source_note: string;
        }>(
          `SELECT weight_grams::text, price_per_gram_kobo::text, nisab_kobo::text, effective_date::text, source_note
             FROM zakah_nisab_rates WHERE standard = $1
            ORDER BY effective_date DESC, created_at DESC LIMIT 1`,
          [standard],
        )
      ).rows[0];
      const company = (
        await tx.query<{ name: string }>(`SELECT name FROM tenants WHERE id = $1`, [tenantId])
      ).rows[0]?.name;
      return {
        standard,
        rateBps: settings?.rate_bps || 250,
        nisab,
        company: company ?? 'Your business',
      };
    });
    const amount = (key: string) => {
      const raw = input.values[key];
      return raw && /^\d+$/.test(raw) ? BigInt(raw) : 0n;
    };
    const assets = ZAKAH_CALC_ASSETS.map(([k, l]) => [l, amount(k)] as [string, bigint]);
    const liabilities = ZAKAH_CALC_LIABILITIES.map(([k, l]) => [l, amount(k)] as [string, bigint]);
    const totalAssets = assets.reduce((s, [, v]) => s + v, 0n);
    const totalOwed = liabilities.reduce((s, [, v]) => s + v, 0n);
    const base = totalAssets > totalOwed ? totalAssets - totalOwed : 0n;
    const nisabKobo = ctx.nisab ? BigInt(ctx.nisab.nisab_kobo) : null;
    const reaches = nisabKobo === null ? null : base >= nisabKobo;
    const due = reaches ? (base * BigInt(ctx.rateBps) + 5000n) / 10000n : 0n;
    const preparedOn = new Date().toLocaleDateString('en-NG', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Africa/Lagos',
    });
    const w: ZakahWorking = {
      company: ctx.company,
      preparedOn,
      standard: ctx.standard,
      nisab: ctx.nisab
        ? {
            kobo: BigInt(ctx.nisab.nisab_kobo),
            grams: ctx.nisab.weight_grams,
            pricePerGramKobo: BigInt(ctx.nisab.price_per_gram_kobo),
            effectiveDate: ctx.nisab.effective_date,
            source: ctx.nisab.source_note,
          }
        : null,
      rateBps: ctx.rateBps,
      assets,
      liabilities,
      totalAssets,
      totalOwed,
      base,
      reaches,
      due,
    };
    const stamp = new Date().toISOString().slice(0, 10);
    return format === 'pdf'
      ? {
          content: await zakahWorkingPdf(w),
          mime: 'application/pdf',
          fileName: `zakah-calculation-${stamp}.pdf`,
        }
      : {
          content: zakahWorkingDoc(w),
          mime: 'application/msword',
          fileName: `zakah-calculation-${stamp}.doc`,
        };
  }

  async zakahCertificatePdf(tenantId: string, assessmentId: string): Promise<Buffer> {
    const data = await this.db.forTenant(tenantId, async (tx) => {
      const q = await tx.query<{
        assessment_no: string;
        assessment_date: string;
        hijri_date: string;
        nisab_standard: string;
        zakatable_base_kobo: string;
        zakah_due_kobo: string;
        paid_kobo: string;
        status: string;
      }>(`SELECT * FROM zakah_assessments WHERE id = $1`, [assessmentId]);
      const t = await tx.query<{ name: string }>(`SELECT name FROM tenants WHERE id = $1`, [
        tenantId,
      ]);
      if (!q.rows[0]) throw fail('NOT_FOUND', 404, 'Zakah assessment not found.');
      return { a: q.rows[0], company: t.rows[0]?.name ?? 'Barakah Business' };
    });

    return buildSimplePdf(`Zakah Assessment Certificate (${data.a.assessment_no})`, [
      ['Organisation', data.company],
      ['Assessment No', data.a.assessment_no],
      ['Gregorian Date', data.a.assessment_date],
      ['Hijri Date', data.a.hijri_date],
      ['Nisab Standard', data.a.nisab_standard.toUpperCase()],
      ['Zakatable Base', formatKoboLabel(BigInt(data.a.zakatable_base_kobo))],
      ['Zakah Due', formatKoboLabel(BigInt(data.a.zakah_due_kobo))],
      ['Zakah Paid', formatKoboLabel(BigInt(data.a.paid_kobo))],
      ['Status', data.a.status.toUpperCase()],
    ]);
  }

  // ---------------------------------------------------------------- Funds, Donors, Campaigns & Donations

  async listFundsOverview(tenantId: string, canSeeAnonymousDonors: boolean) {
    return this.db.forTenant(tenantId, async (tx) => {
      const funds = (
        await tx.query(
          `SELECT id, code, name, fund_type, purpose, restricted, opening_balance_kobo::text, current_balance_kobo::text, currency
             FROM islamic_funds ORDER BY name ASC`,
        )
      ).rows;
      const donors = (
        await tx.query(
          `SELECT id, donor_type,
                  CASE WHEN anonymous AND $1::boolean = false THEN 'Anonymous Donor' ELSE name END AS name,
                  CASE WHEN anonymous AND $1::boolean = false THEN NULL ELSE email END AS email,
                  CASE WHEN anonymous AND $1::boolean = false THEN NULL ELSE phone END AS phone,
                  anonymous
             FROM islamic_donors ORDER BY created_at DESC`,
          [canSeeAnonymousDonors],
        )
      ).rows;
      const campaigns = (
        await tx.query(
          `SELECT c.id, c.fund_id, f.name AS fund_name, c.name, c.description,
                  c.target_amount_kobo::text, c.start_date::text, c.end_date::text, c.status, c.payment_url,
                  COALESCE((SELECT SUM(d.amount_kobo) FROM islamic_donations d WHERE d.campaign_id = c.id), 0)::text AS raised_kobo
             FROM islamic_campaigns c
             JOIN islamic_funds f ON f.id = c.fund_id
            ORDER BY c.start_date DESC`,
        )
      ).rows.map((c) => ({
        ...c,
        share_token: this.appealShareToken(tenantId, c.id as string),
        share_url: this.appealShareUrl(tenantId, c.id as string),
      }));
      const donations = (
        await tx.query(
          `SELECT d.id, d.receipt_no, d.fund_id, f.name AS fund_name, d.campaign_id,
                  CASE WHEN dn.anonymous AND $1::boolean = false THEN 'Anonymous Donor' ELSE COALESCE(dn.name, 'Walk-in / General') END AS donor_name,
                  d.amount_kobo::text, d.donation_date::text, d.method, d.notes
             FROM islamic_donations d
             JOIN islamic_funds f ON f.id = d.fund_id
             LEFT JOIN islamic_donors dn ON dn.id = d.donor_id
            ORDER BY d.donation_date DESC, d.created_at DESC
            LIMIT 100`,
          [canSeeAnonymousDonors],
        )
      ).rows;
      return { funds, donors, campaigns, donations };
    });
  }

  async createFund(
    tenantId: string,
    userId: string,
    input: z.infer<typeof createIslamicFundSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      try {
        await tx.query(
          `INSERT INTO islamic_funds (
             id, tenant_id, code, name, fund_type, purpose, restricted,
             opening_balance_kobo, current_balance_kobo, account_id, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::bigint, $8::bigint, $9, $10)`,
          [
            id,
            tenantId,
            input.code.toUpperCase(),
            input.name,
            input.fundType,
            input.purpose,
            input.restricted,
            input.openingBalanceKobo,
            input.accountId ?? null,
            userId,
          ],
        );
      } catch (e) {
        if ((e as { code?: string }).code === '23505') {
          throw fail('CONFLICT', 409, 'A fund with that code already exists.');
        }
        throw e;
      }
      return { id };
    });
  }

  async createDonor(tenantId: string, input: z.infer<typeof createIslamicDonorSchema>) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO islamic_donors (id, tenant_id, donor_type, name, email, phone, anonymous)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          tenantId,
          input.donorType,
          input.name,
          input.email ?? null,
          input.phone ?? null,
          input.anonymous,
        ],
      );
      return { id };
    });
  }

  async createCampaign(tenantId: string, input: z.infer<typeof createIslamicCampaignSchema>) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO islamic_campaigns (id, tenant_id, fund_id, name, description, target_amount_kobo, start_date, end_date, payment_url)
         VALUES ($1, $2, $3, $4, $5, $6::bigint, $7::date, $8::date, $9)`,
        [
          id,
          tenantId,
          input.fundId,
          input.name,
          input.description ?? null,
          input.targetAmountKobo,
          input.startDate,
          input.endDate ?? null,
          input.paymentUrl ?? null,
        ],
      );
      return { id };
    });
  }

  async recordDonation(
    tenantId: string,
    userId: string,
    input: z.infer<typeof recordDonationSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const fQ = await tx.query<{ id: string; name: string }>(
        `SELECT id, name FROM islamic_funds WHERE id = $1 FOR UPDATE`,
        [input.fundId],
      );
      const fund = fQ.rows[0];
      if (!fund) throw fail('NOT_FOUND', 404, 'Fund not found.');

      const id = randomUUID();
      const receiptNo = refNo('DON');
      const amt = BigInt(input.amountKobo);

      const entryId =
        input.method === 'in_kind'
          ? null
          : await this.tryPost(tx, tenantId, {
              entryDate: input.donationDate,
              sourceType: 'islamic_donation',
              sourceId: id,
              currency: 'NGN',
              memo: `Donation ${receiptNo} to ${fund.name}`,
              postedBy: userId,
              lines: [
                { accountKey: this.cashOrBankKey(input.method), debit: amt },
                { accountKey: 'FUND_RESTRICTED_NET', credit: amt, fundId: fund.id },
              ],
            });

      await tx.query(
        `INSERT INTO islamic_donations (
           id, tenant_id, receipt_no, donor_id, fund_id, campaign_id, amount_kobo, donation_date, method, notes, entry_id, created_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::bigint, $8::date, $9, $10, $11, $12)`,
        [
          id,
          tenantId,
          receiptNo,
          input.donorId ?? null,
          input.fundId,
          input.campaignId ?? null,
          amt.toString(),
          input.donationDate,
          input.method,
          input.notes ?? null,
          entryId,
          userId,
        ],
      );

      await tx.query(
        `UPDATE islamic_funds
            SET current_balance_kobo = current_balance_kobo + $2::bigint, updated_at = now()
          WHERE id = $1`,
        [fund.id, amt.toString()],
      );

      return { id, receiptNo, entryId };
    });
  }

  async donationReceiptPdf(tenantId: string, donationId: string): Promise<Buffer> {
    const data = await this.db.forTenant(tenantId, async (tx) => {
      const q = await tx.query<{
        receipt_no: string;
        fund_name: string;
        donor_name: string;
        amount_kobo: string;
        donation_date: string;
        method: string;
        notes: string | null;
      }>(
        `SELECT d.receipt_no, f.name AS fund_name,
                CASE WHEN dn.anonymous THEN 'Anonymous Donor' ELSE COALESCE(dn.name, 'General Donor') END AS donor_name,
                d.amount_kobo::text, d.donation_date::text, d.method, d.notes
           FROM islamic_donations d
           JOIN islamic_funds f ON f.id = d.fund_id
           LEFT JOIN islamic_donors dn ON dn.id = d.donor_id
          WHERE d.id = $1`,
        [donationId],
      );
      if (!q.rows[0]) throw fail('NOT_FOUND', 404, 'Donation receipt not found.');
      const t = await tx.query<{ name: string }>(`SELECT name FROM tenants WHERE id = $1`, [
        tenantId,
      ]);
      return { d: q.rows[0], company: t.rows[0]?.name ?? 'Barakah Business' };
    });

    return buildSimplePdf(`Official Donation Receipt (${data.d.receipt_no})`, [
      ['Organisation', data.company],
      ['Receipt No', data.d.receipt_no],
      ['Donor', data.d.donor_name],
      ['Fund', data.d.fund_name],
      ['Amount', formatKoboLabel(BigInt(data.d.amount_kobo))],
      ['Date', data.d.donation_date],
      ['Payment Method', data.d.method],
      ['Notes', data.d.notes ?? '—'],
    ]);
  }

  async getFundMovementReport(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        code: string;
        name: string;
        fund_type: string;
        restricted: boolean;
        opening_balance_kobo: string;
        total_in_kobo: string;
        total_out_kobo: string;
        current_balance_kobo: string;
      }>(
        `SELECT f.id, f.code, f.name, f.fund_type, f.restricted, f.opening_balance_kobo::text,
                COALESCE((SELECT SUM(d.amount_kobo) FROM islamic_donations d WHERE d.fund_id = f.id), 0)::text AS total_in_kobo,
                COALESCE((SELECT SUM(b.amount_kobo) FROM islamic_disbursements b WHERE b.fund_id = f.id AND b.status = 'paid'), 0)::text AS total_out_kobo,
                f.current_balance_kobo::text
           FROM islamic_funds f
          ORDER BY f.restricted DESC, f.name ASC`,
      );
      return {
        funds: rows.map((r) => {
          const mv = computeFundMovement({
            openingBalanceKobo: BigInt(r.opening_balance_kobo),
            totalInKobo: BigInt(r.total_in_kobo),
            totalOutKobo: BigInt(r.total_out_kobo),
          });
          return {
            id: r.id,
            code: r.code,
            name: r.name,
            fundType: r.fund_type,
            restricted: r.restricted,
            openingBalanceKobo: mv.openingBalanceKobo.toString(),
            totalInKobo: mv.totalInKobo.toString(),
            totalOutKobo: mv.totalOutKobo.toString(),
            closingBalanceKobo: mv.closingBalanceKobo.toString(),
          };
        }),
      };
    });
  }

  // ---------------------------------------------------------------- Beneficiaries & Disbursements

  async listDisbursementsOverview(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const beneficiaries = (
        await tx.query(
          `SELECT id, name, category, phone, household_size, address, status
             FROM islamic_beneficiaries ORDER BY name ASC`,
        )
      ).rows;
      const disbursements = (
        await tx.query(
          `SELECT d.id, d.disbursement_no, d.fund_id, f.name AS fund_name, d.beneficiary_id,
                  b.name AS beneficiary_name, d.amount_kobo::text, d.purpose,
                  d.disbursement_date::text, d.method, d.status, d.decision_note, d.requested_by,
                  f.fund_type, b.category AS beneficiary_category, d.project_id, p.name AS project_name
             FROM islamic_disbursements d
             JOIN islamic_funds f ON f.id = d.fund_id
             JOIN islamic_beneficiaries b ON b.id = d.beneficiary_id
             LEFT JOIN projects p ON p.id = d.project_id
            ORDER BY d.created_at DESC`,
        )
      ).rows;
      return { beneficiaries, disbursements };
    });
  }

  async createBeneficiary(tenantId: string, input: z.infer<typeof createBeneficiarySchema>) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO islamic_beneficiaries (id, tenant_id, name, category, phone, household_size, address, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          tenantId,
          input.name,
          input.category,
          input.phone ?? null,
          input.householdSize ?? null,
          input.address ?? null,
          input.notes ?? null,
        ],
      );
      return { id };
    });
  }

  async requestDisbursement(
    tenantId: string,
    userId: string,
    input: z.infer<typeof createDisbursementSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const fQ = await tx.query<{ current_balance_kobo: string; name: string; fund_type: string }>(
        `SELECT current_balance_kobo::text, name, fund_type FROM islamic_funds WHERE id = $1`,
        [input.fundId],
      );
      const fund = fQ.rows[0];
      if (!fund) throw fail('NOT_FOUND', 404, 'Fund not found.');
      const bQ = await tx.query<{ category: string; status: string }>(
        `SELECT category, status FROM islamic_beneficiaries WHERE id = $1`,
        [input.beneficiaryId],
      );
      const beneficiary = bQ.rows[0];
      if (!beneficiary) throw fail('NOT_FOUND', 404, 'Beneficiary not found.');
      if (beneficiary.status !== 'active') {
        throw fail(
          'BENEFICIARY_INACTIVE',
          409,
          'This beneficiary is inactive. Reactivate them first.',
        );
      }
      // A cash Waqf fund's balance is the endowment itself; only its returns may be distributed, and those go
      // through the Waqf asset register, which caps distributions at net income.
      if (fund.fund_type === 'waqf') {
        throw fail(
          'WAQF_CAPITAL_PROTECTED',
          409,
          'Waqf capital cannot be paid out. Record its returns against the Waqf asset and distribute them from the Waqf register.',
        );
      }
      // Zakah may only go to the eight asnaf (Qur'an 9:60); general welfare is paid from Sadaqah or other funds.
      if (
        fund.fund_type === 'zakah' &&
        !(ZAKAH_ASNAF as readonly string[]).includes(beneficiary.category)
      ) {
        throw fail(
          'ZAKAH_ASNAF_ONLY',
          422,
          'Zakah can only be paid to the eight eligible categories (asnaf). Pay general welfare from a Sadaqah or general fund.',
        );
      }
      if (input.projectId) {
        const pQ = await tx.query(`SELECT 1 FROM projects WHERE id = $1`, [input.projectId]);
        if (!pQ.rowCount) throw fail('NOT_FOUND', 404, 'Programme not found.');
      }
      if (BigInt(input.amountKobo) > BigInt(fund.current_balance_kobo)) {
        throw fail(
          'INSUFFICIENT_FUND_BALANCE',
          409,
          `Requested disbursement exceeds available balance in ${fund.name}.`,
        );
      }
      // money allocated to programmes is reserved for them
      const avail = await loadFundAvailability(tx, input.fundId);
      if (BigInt(input.amountKobo) > spendableFor(avail, input.projectId)) {
        throw fail(
          'INSUFFICIENT_FUND_BALANCE',
          409,
          `Part of ${fund.name} is allocated to programmes. Choose the programme this payment serves, or request no more than ${formatKoboLabel(spendableFor(avail, input.projectId))}.`,
        );
      }
      const id = randomUUID();
      const no = refNo('DSB');
      await tx.query(
        `INSERT INTO islamic_disbursements (
           id, tenant_id, disbursement_no, fund_id, beneficiary_id, amount_kobo, purpose, disbursement_date, method, requested_by, project_id
         ) VALUES ($1, $2, $3, $4, $5, $6::bigint, $7, $8::date, $9, $10, $11)`,
        [
          id,
          tenantId,
          no,
          input.fundId,
          input.beneficiaryId,
          input.amountKobo,
          input.purpose,
          input.disbursementDate,
          input.method,
          userId,
          input.projectId ?? null,
        ],
      );
      return { id, disbursementNo: no, status: 'pending_approval' };
    });
  }

  async decideDisbursement(
    tenantId: string,
    userId: string,
    id: string,
    input: z.infer<typeof decideDisbursementSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const q = await tx.query<{ status: string; requested_by: string }>(
        `SELECT status, requested_by FROM islamic_disbursements WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const d = q.rows[0];
      if (!d) throw fail('NOT_FOUND', 404, 'Disbursement not found.');
      if (d.status !== 'pending_approval') {
        throw fail('INVALID_STATE', 409, 'Disbursement has already been decided.');
      }
      if (d.requested_by === userId) {
        throw fail('SAME_PERSON', 403, 'Creator cannot approve their own fund disbursement.');
      }
      await tx.query(
        `UPDATE islamic_disbursements
            SET status = $2, decision_note = $3, approved_by = $4, approved_at = now()
          WHERE id = $1`,
        [id, input.decision, input.note ?? null, userId],
      );
      return { status: input.decision };
    });
  }

  async payDisbursement(tenantId: string, userId: string, id: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const q = await tx.query<{
        id: string;
        disbursement_no: string;
        fund_id: string;
        amount_kobo: string;
        disbursement_date: string;
        method: string;
        status: string;
      }>(
        `SELECT id, disbursement_no, fund_id, amount_kobo::text, disbursement_date::text, method, status
           FROM islamic_disbursements WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const d = q.rows[0];
      if (!d) throw fail('NOT_FOUND', 404, 'Disbursement not found.');
      if (d.status !== 'approved') {
        throw fail('INVALID_STATE', 409, 'Only approved disbursements can be paid.');
      }
      const fQ = await tx.query<{ current_balance_kobo: string }>(
        `SELECT current_balance_kobo::text FROM islamic_funds WHERE id = $1 FOR UPDATE`,
        [d.fund_id],
      );
      const avail = BigInt(fQ.rows[0]?.current_balance_kobo ?? '0');
      const amt = BigInt(d.amount_kobo);
      if (amt > avail) {
        throw fail('INSUFFICIENT_FUND_BALANCE', 409, 'Disbursement exceeds current fund balance.');
      }

      const entryId =
        d.method === 'in_kind'
          ? null
          : await this.tryPost(tx, tenantId, {
              entryDate: d.disbursement_date,
              sourceType: 'islamic_disbursement',
              sourceId: d.id,
              currency: 'NGN',
              memo: `Fund disbursement ${d.disbursement_no}`,
              postedBy: userId,
              lines: [
                { accountKey: 'FUND_RESTRICTED_NET', debit: amt, fundId: d.fund_id },
                { accountKey: this.cashOrBankKey(d.method), credit: amt },
              ],
            });

      await tx.query(
        `UPDATE islamic_funds SET current_balance_kobo = current_balance_kobo - $2::bigint, updated_at = now() WHERE id = $1`,
        [d.fund_id, amt.toString()],
      );
      await tx.query(
        `UPDATE islamic_disbursements SET status = 'paid', entry_id = $2, paid_at = now() WHERE id = $1`,
        [d.id, entryId],
      );

      return { status: 'paid', entryId };
    });
  }

  // ---------------------------------------------------------------- Waqf

  async listWaqfOverview(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const assets = (
        await tx.query(
          `SELECT w.id, w.asset_code, w.name, w.asset_type, w.capital_value_kobo::text,
                  w.purpose, w.acquired_date::text, w.status,
                  COALESCE((SELECT SUM(t.amount_kobo) FROM waqf_transactions t WHERE t.waqf_asset_id = w.id AND t.txn_type = 'income'), 0)::text AS total_income_kobo,
                  COALESCE((SELECT SUM(t.amount_kobo) FROM waqf_transactions t WHERE t.waqf_asset_id = w.id AND t.txn_type = 'expense'), 0)::text AS total_expense_kobo,
                  COALESCE((SELECT SUM(t.amount_kobo) FROM waqf_transactions t WHERE t.waqf_asset_id = w.id AND t.txn_type = 'distribution'), 0)::text AS total_distributed_kobo
             FROM waqf_assets w ORDER BY w.created_at DESC`,
        )
      ).rows;
      return {
        assets: assets.map((a) => ({
          ...a,
          distributableIncomeKobo: computeWaqfDistributableIncome({
            totalIncomeKobo: BigInt(a.total_income_kobo),
            totalExpenseKobo: BigInt(a.total_expense_kobo),
            totalDistributedKobo: BigInt(a.total_distributed_kobo),
          }).toString(),
        })),
      };
    });
  }

  async createWaqfAsset(tenantId: string, input: z.infer<typeof createWaqfAssetSchema>) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      await tx.query(
        `INSERT INTO waqf_assets (id, tenant_id, asset_code, name, asset_type, capital_value_kobo, purpose, acquired_date)
         VALUES ($1, $2, $3, $4, $5, $6::bigint, $7, $8::date)`,
        [
          id,
          tenantId,
          input.assetCode.toUpperCase(),
          input.name,
          input.assetType,
          input.capitalValueKobo,
          input.purpose,
          input.acquiredDate,
        ],
      );
      return { id };
    });
  }

  async recordWaqfTransaction(
    tenantId: string,
    userId: string,
    assetId: string,
    input: z.infer<typeof recordWaqfTransactionSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const wQ = await tx.query<{ id: string }>(
        `SELECT id FROM waqf_assets WHERE id = $1 FOR UPDATE`,
        [assetId],
      );
      if (!wQ.rows[0]) throw fail('NOT_FOUND', 404, 'Waqf asset not found.');

      if (input.txnType === 'distribution') {
        const totals = (
          await tx.query<{ inc: string; exp: string; dist: string }>(
            `SELECT COALESCE(SUM(amount_kobo) FILTER (WHERE txn_type = 'income'), 0)::text AS inc,
                    COALESCE(SUM(amount_kobo) FILTER (WHERE txn_type = 'expense'), 0)::text AS exp,
                    COALESCE(SUM(amount_kobo) FILTER (WHERE txn_type = 'distribution'), 0)::text AS dist
               FROM waqf_transactions WHERE waqf_asset_id = $1`,
            [assetId],
          )
        ).rows[0]!;
        const avail = computeWaqfDistributableIncome({
          totalIncomeKobo: BigInt(totals.inc),
          totalExpenseKobo: BigInt(totals.exp),
          totalDistributedKobo: BigInt(totals.dist),
        });
        if (BigInt(input.amountKobo) > avail) {
          throw fail(
            'WAQF_CAPITAL_PROTECTED',
            409,
            'Waqf distribution cannot exceed net distributable income; capital corpus must be preserved.',
          );
        }
      }

      const id = randomUUID();
      await tx.query(
        `INSERT INTO waqf_transactions (id, tenant_id, waqf_asset_id, txn_type, amount_kobo, txn_date, description, beneficiary_id, created_by)
         VALUES ($1, $2, $3, $4, $5::bigint, $6::date, $7, $8, $9)`,
        [
          id,
          tenantId,
          assetId,
          input.txnType,
          input.amountKobo,
          input.txnDate,
          input.description,
          input.beneficiaryId ?? null,
          userId,
        ],
      );
      return { id };
    });
  }

  // ---------------------------------------------------------------- Qard Hasan (Zero Profit)

  async listQardHasanLoans(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const loans = (
        await tx.query(
          `SELECT q.id, q.loan_no, q.employee_id, q.beneficiary_id,
                  COALESCE(e.full_name, b.name) AS beneficiary_name,
                  e.full_name AS employee_name, e.staff_no,
                  q.principal_kobo::text, q.repaid_kobo::text, q.tenure_months,
                  q.disbursed_date::text, q.first_due_date::text, q.schedule, q.purpose, q.status,
                  q.monthly_repayment_kobo::text, q.deduct_via_payroll
             FROM qard_hasan_loans q
             LEFT JOIN employees e ON e.id = q.employee_id AND e.tenant_id = q.tenant_id
             LEFT JOIN islamic_beneficiaries b ON b.id = q.beneficiary_id
            ORDER BY q.created_at DESC`,
        )
      ).rows;
      const staff = (
        await tx.query(
          `SELECT id, full_name, staff_no
             FROM employees
            WHERE status IN ('active', 'on_leave')
            ORDER BY full_name ASC`,
        )
      ).rows;
      return { loans, staff };
    });
  }

  async createQardHasanLoan(
    tenantId: string,
    userId: string,
    input: z.infer<typeof createQardHasanLoanSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const id = randomUUID();
      const loanNo = refNo('QH');
      const principal = BigInt(input.principalKobo);
      // The repayment rate wins when given; otherwise the tenure splits the principal evenly.
      const schedule = input.monthlyRepaymentKobo
        ? generateQardHasanScheduleByRate({
            principalKobo: principal,
            monthlyKobo: BigInt(input.monthlyRepaymentKobo),
            firstDueDate: input.firstDueDate,
          })
        : generateQardHasanSchedule({
            principalKobo: principal,
            tenureMonths: input.tenureMonths!,
            firstDueDate: input.firstDueDate,
          });
      const tenureMonths = schedule.length;
      const monthly = input.monthlyRepaymentKobo ?? schedule[0]!.amountDueKobo;
      if (input.employeeId) {
        const emp = await tx.query(`SELECT 1 FROM employees WHERE id = $1`, [input.employeeId]);
        if (!emp.rowCount) throw fail('NOT_FOUND', 404, 'Staff member not found.');
      }

      await tx.query(
        `INSERT INTO qard_hasan_loans (
           id, tenant_id, loan_no, employee_id, beneficiary_id, fund_id, principal_kobo, tenure_months,
           disbursed_date, first_due_date, schedule, purpose, created_by, monthly_repayment_kobo, deduct_via_payroll
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::bigint, $8, $9::date, $10::date, $11::jsonb, $12, $13, $14::bigint, $15)`,
        [
          id,
          tenantId,
          loanNo,
          input.employeeId ?? null,
          input.beneficiaryId ?? null,
          input.fundId ?? null,
          input.principalKobo,
          tenureMonths,
          input.disbursedDate,
          input.firstDueDate,
          JSON.stringify(schedule),
          input.purpose,
          userId,
          monthly,
          Boolean(input.employeeId) && input.deductViaPayroll !== false,
        ],
      );

      // A loan to staff is money the business is owed: DR 'Qard Hasan loans to staff', CR cash or bank. Payroll
      // deductions and direct repayments credit the same account back.
      let entryId: string | null = null;
      if (input.employeeId) {
        entryId = await this.tryPost(tx, tenantId, {
          entryDate: input.disbursedDate,
          sourceType: 'qard_hasan_disbursement',
          sourceId: id,
          currency: 'NGN',
          memo: `Qard Hasan loan ${loanNo} to staff`,
          postedBy: userId,
          lines: [
            { accountCode: await ensureQardStaffReceivable(tx, tenantId), debit: principal },
            {
              accountKey: this.cashOrBankKey(input.disbursementMethod ?? 'bank_transfer'),
              credit: principal,
            },
          ],
        });
        if (entryId)
          await tx.query(`UPDATE qard_hasan_loans SET entry_id = $2 WHERE id = $1`, [id, entryId]);
      }
      return { id, loanNo, schedule, tenureMonths, monthlyRepaymentKobo: monthly, entryId };
    });
  }

  async recordQardHasanRepayment(
    tenantId: string,
    userId: string,
    loanId: string,
    input: z.infer<typeof recordQardHasanRepaymentSchema>,
  ) {
    return this.db.forTenant(tenantId, async (tx) => {
      const q = await tx.query<{
        id: string;
        loan_no: string;
        employee_id: string | null;
        principal_kobo: string;
        repaid_kobo: string;
        status: string;
      }>(
        `SELECT id, loan_no, employee_id, principal_kobo::text, repaid_kobo::text, status
           FROM qard_hasan_loans WHERE id = $1 FOR UPDATE`,
        [loanId],
      );
      const loan = q.rows[0];
      if (!loan) throw fail('NOT_FOUND', 404, 'Qard Hasan loan not found.');
      if (loan.status !== 'active') {
        throw fail('INVALID_STATE', 409, `Loan is already ${loan.status}.`);
      }
      const nextRepaid = BigInt(loan.repaid_kobo) + BigInt(input.amountKobo);
      const principal = BigInt(loan.principal_kobo);
      if (nextRepaid > principal) {
        throw fail('VALIDATION_ERROR', 400, 'Repayment exceeds remaining Qard Hasan principal.');
      }

      const id = randomUUID();
      // a staff member repaying directly: DR cash or bank, CR 'Qard Hasan loans to staff'
      const entryId = loan.employee_id
        ? await this.tryPost(tx, tenantId, {
            entryDate: input.paidDate,
            sourceType: 'qard_hasan_repayment',
            sourceId: id,
            currency: 'NGN',
            memo: `Qard Hasan repayment ${loan.loan_no}`,
            postedBy: userId,
            lines: [
              { accountKey: this.cashOrBankKey(input.method), debit: BigInt(input.amountKobo) },
              {
                accountCode: await ensureQardStaffReceivable(tx, tenantId),
                credit: BigInt(input.amountKobo),
              },
            ],
          })
        : null;
      await tx.query(
        `INSERT INTO qard_hasan_repayments (id, tenant_id, loan_id, amount_kobo, paid_date, method, reference, created_by, entry_id)
         VALUES ($1, $2, $3, $4::bigint, $5::date, $6, $7, $8, $9)`,
        [
          id,
          tenantId,
          loanId,
          input.amountKobo,
          input.paidDate,
          input.method,
          input.reference ?? null,
          userId,
          entryId,
        ],
      );

      const nextStatus = nextRepaid >= principal ? 'repaid' : 'active';
      await tx.query(
        `UPDATE qard_hasan_loans SET repaid_kobo = $2::bigint, status = $3 WHERE id = $1`,
        [loanId, nextRepaid.toString(), nextStatus],
      );

      return { id, status: nextStatus, outstandingKobo: (principal - nextRepaid).toString() };
    });
  }
}
