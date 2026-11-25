import { parseCsv } from '../accounting/banking.logic.js';
import { LEAD_STAGES } from '@barakah/contracts';
import { looksScientific, nairaToKobo, normalizePhoneE164 } from './crm.logic.js';

export const LEAD_IMPORT_MAX_ROWS = 500;

type Field = 'title' | 'name' | 'phone' | 'email' | 'source' | 'stage' | 'value' | 'closeDate';
const ALIASES: Record<Field, string[]> = {
  title: ['title', 'lead', 'leadname', 'leadtitle', 'deal', 'opportunity', 'subject'],
  name: [
    'name',
    'contact',
    'contactname',
    'prospect',
    'prospectname',
    'customer',
    'company',
    'companyname',
  ],
  phone: ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'tel', 'telephone', 'whatsapp'],
  email: ['email', 'emailaddress', 'mail'],
  source: ['source', 'leadsource', 'channel'],
  stage: ['stage', 'status'],
  value: ['value', 'expectedvalue', 'amount', 'dealvalue'],
  closeDate: ['closedate', 'expectedclosedate', 'closing', 'expectedclose'],
};
const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface LeadImportRow {
  line: number;
  title: string;
  status: 'ok' | 'invalid';
  reason?: string;
  data?: {
    title: string;
    prospectName: string;
    prospectPhone?: string;
    prospectEmail?: string;
    sourceName?: string;
    stage: (typeof LEAD_STAGES)[number];
    expectedValue: bigint;
    expectedCloseDate?: string;
  };
}

/** Reads a leads list. Throws a RangeError with a plain message when the file cannot be read at all. */
export function readLeadsCsv(text: string): { rows: LeadImportRow[]; ignoredColumns: string[] } {
  const table = parseCsv(text);
  if (table.length < 2) throw new RangeError('The file needs a header row and at least one lead');
  const head = table[0]!.map(norm);
  const col = {} as Record<Field, number>;
  for (const f of Object.keys(ALIASES) as Field[])
    col[f] = head.findIndex((h) => ALIASES[f].includes(h));
  if (col.title < 0 && col.name < 0)
    throw new RangeError(
      'There is no “Title” or “Name” column. Add a first row with the column titles',
    );
  const used = new Set(Object.values(col));
  const ignoredColumns = table[0]!.filter((_, i) => !used.has(i) && table[0]![i]!.trim() !== '');
  const body = table.slice(1);
  if (body.length > LEAD_IMPORT_MAX_ROWS)
    throw new RangeError(
      `The file has ${body.length} rows. Import up to ${LEAD_IMPORT_MAX_ROWS} at a time`,
    );

  const rows = body.map((cells, i): LeadImportRow => {
    const line = i + 2;
    const get = (f: Field) => (col[f] >= 0 ? (cells[col[f]] ?? '').trim() : '');
    const name = get('name');
    const title = get('title') || name;
    const bad = (reason: string): LeadImportRow => ({ line, title, status: 'invalid', reason });
    if (title.length < 2) return bad('The title or name is missing or too short');
    if (!name) return bad('The prospect name is missing');
    const phone = get('phone');
    if (phone && looksScientific(phone))
      return bad(
        'The phone number looks like a spreadsheet number (such as 7.04E+13). Format the column as text and export again',
      );
    if (phone && !normalizePhoneE164(phone)) return bad('The phone number is not valid');
    const email = get('email').toLowerCase();
    if (email && !EMAIL.test(email)) return bad('The e-mail address is not valid');
    const stageText = get('stage').toLowerCase().replace(/\s+/g, '');
    const stage = stageText ? LEAD_STAGES.find((s) => s === stageText) : 'new';
    if (!stage) return bad(`The stage “${get('stage')}” is not one of ${LEAD_STAGES.join(', ')}`);
    if (stage === 'lost')
      return bad('Lost leads need a reason: import them as another stage, then mark them lost');
    const valueText = get('value');
    const value = valueText ? nairaToKobo(valueText) : 0n;
    if (value === null) return bad('The value is not an amount');
    const close = get('closeDate');
    if (close && (!DATE.test(close) || Number.isNaN(Date.parse(close))))
      return bad('The close date must be written YYYY-MM-DD');
    return {
      line,
      title,
      status: 'ok',
      data: {
        title,
        prospectName: name,
        prospectPhone: phone || undefined,
        prospectEmail: email || undefined,
        sourceName: get('source') || undefined,
        stage,
        expectedValue: value,
        expectedCloseDate: close || undefined,
      },
    };
  });
  return { rows, ignoredColumns };
}
