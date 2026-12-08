import {
  BENEFICIARY_CATEGORY_LABEL,
  FUND_TYPE_LABEL,
  ZAKAH_ASNAF,
  type BeneficiaryCategory,
  type IslamicFundType,
} from '@barakah/contracts';
import { templateCsv } from '@/components/csv-template';
import { lagosToday } from './invoice-form';

/** Shapes returned by /islamic and /foundation for the Zakah & Waqf workspace. */
export interface Fund {
  id: string;
  code: string;
  name: string;
  fund_type: IslamicFundType;
  purpose: string;
  restricted: boolean;
  current_balance_kobo: string;
}
export interface DonorLite {
  id: string;
  donor_type: string;
  name: string;
  anonymous: boolean;
}
export interface Appeal {
  id: string;
  fund_id: string;
  fund_name: string;
  name: string;
  description: string | null;
  target_amount_kobo: string;
  raised_kobo: string;
  start_date: string;
  end_date: string | null;
  status: string;
  payment_url?: string | null;
  share_token?: string;
  share_url?: string;
}
export interface FundsData {
  funds: Fund[];
  donors: DonorLite[];
  campaigns: Appeal[];
}
export interface BeneficiaryRow {
  id: string;
  name: string;
  category: BeneficiaryCategory;
  phone: string | null;
  household_size: number | null;
  address: string | null;
  status: 'active' | 'inactive';
  received_kobo: string;
  payments: number;
  last_support_date: string | null;
}
export interface Disbursement {
  id: string;
  disbursement_no: string;
  fund_id: string;
  fund_name: string;
  fund_type: IslamicFundType;
  beneficiary_id: string;
  beneficiary_name: string;
  beneficiary_category: BeneficiaryCategory;
  project_id: string | null;
  project_name: string | null;
  amount_kobo: string;
  purpose: string;
  disbursement_date: string;
  method: string;
  status: 'pending_approval' | 'approved' | 'rejected' | 'paid';
  decision_note: string | null;
  requested_by: string;
}
export interface ProgrammeLite {
  id: string;
  code: string;
  name: string;
  status: string;
}

export const fundTypeLabel = (t: string) => FUND_TYPE_LABEL[t as IslamicFundType] ?? t;
export const categoryLabel = (c: string) =>
  BENEFICIARY_CATEGORY_LABEL[c as BeneficiaryCategory] ?? c.replace(/_/g, ' ');
/** the short name of a category, without the explanation, for tight table cells */
export const categoryShort = (c: string) => categoryLabel(c).replace(/ \(.*\)$/, '');
export const isAsnaf = (c: string) => (ZAKAH_ASNAF as readonly string[]).includes(c);

export const METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  card: 'Card',
  pos: 'POS',
  mobile_money: 'Mobile money',
  in_kind: 'In kind',
};
export const methodLabel = (m: string) => METHOD_LABEL[m] ?? m.replace(/_/g, ' ');

export const showDate = (d: string | null | undefined) =>
  d
    ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '—';

export const today = () => lagosToday();

/** Percentage of target reached, 0 to 100. */
export function percentOf(part: string, whole: string): number {
  const w = BigInt(whole || '0');
  if (w <= 0n) return 0;
  const p = Number((BigInt(part || '0') * 1000n) / w) / 10;
  return Math.max(0, Math.min(100, p));
}

/** Saves rows as a CSV file the user downloads. */
export function downloadCsv(
  fileName: string,
  headers: string[],
  rows: Array<Array<string | number>>,
) {
  const csv = templateCsv(
    headers.map((title) => ({ title })),
    rows.map((r) => r.map((v) => String(v ?? ''))),
  );
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileName}-${lagosToday()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Kobo as plain naira for a CSV cell (no currency sign or grouping, so spreadsheets read it as a number). */
export function koboToPlain(kobo: string | bigint): string {
  const v = BigInt(kobo);
  const neg = v < 0n;
  const a = neg ? -v : v;
  return `${neg ? '-' : ''}${a / 100n}.${(a % 100n).toString().padStart(2, '0')}`;
}
