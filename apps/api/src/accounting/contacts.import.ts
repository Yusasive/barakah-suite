import { contactSchema } from '@barakah/contracts';
import { looksScientific } from '../crm/crm.logic.js';
import { parseCsv } from './banking.logic.js';
import { phoneDigits } from './contacts.service.js';

/** Most rows one file may carry, so a mistaken upload cannot flood the book. */
export const IMPORT_MAX_ROWS = 500;

type Field =
  | 'name'
  | 'contactPerson'
  | 'email'
  | 'phone'
  | 'address'
  | 'taxId'
  | 'paymentTermsDays'
  | 'contactType'
  | 'tags'
  | 'notes';
/** Column titles people actually use, lower-cased with spaces and punctuation removed. */
const ALIASES: Record<Field, string[]> = {
  name: [
    'name',
    'customername',
    'suppliername',
    'businessname',
    'companyname',
    'company',
    'customer',
    'supplier',
    'fullname',
  ],
  contactPerson: ['contactperson', 'contact', 'contactname', 'attention'],
  email: ['email', 'emailaddress', 'mail'],
  phone: ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'telephone', 'tel', 'whatsapp'],
  address: ['address', 'location', 'streetaddress'],
  taxId: ['taxid', 'tin', 'vatnumber', 'taxnumber', 'taxidentificationnumber'],
  paymentTermsDays: ['paymentterms', 'paymenttermsdays', 'terms', 'termsdays', 'creditdays'],
  contactType: ['type', 'contacttype', 'kind'],
  tags: ['tags', 'labels'],
  notes: ['notes', 'note', 'remarks'],
};
const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface ImportRow {
  /** Line in the file, counting the header as line 1, so the message matches what the person sees in their spreadsheet. */
  line: number;
  /** The name as written in the file, kept even when the row cannot be used, so the person can find it. */
  name: string;
  status: 'ok' | 'invalid' | 'duplicate';
  reason?: string;
  data?: {
    name: string;
    contactPerson?: string;
    email?: string;
    phone?: string;
    address?: string;
    taxId?: string;
    paymentTermsDays?: number;
    contactType?: 'person' | 'company';
    tags?: string[];
    notes?: string;
  };
}

/** Reads a customer or supplier list. Throws a RangeError with a plain message when the file cannot be read at all. */
export function readContactsCsv(text: string): { rows: ImportRow[]; ignoredColumns: string[] } {
  const table = parseCsv(text);
  if (table.length < 2) throw new RangeError('The file needs a header row and at least one person');
  const head = table[0]!.map(norm);
  const col = {} as Record<Field, number>;
  for (const f of Object.keys(ALIASES) as Field[])
    col[f] = head.findIndex((h) => ALIASES[f].includes(h));
  if (col.name < 0)
    throw new RangeError(
      'There is no “Name” column. Add a first row with the column titles, such as Name, Phone, Email',
    );
  const used = new Set(Object.values(col));
  const ignoredColumns = table[0]!.filter((_, i) => !used.has(i) && table[0]![i]!.trim() !== '');
  const body = table.slice(1);
  if (body.length > IMPORT_MAX_ROWS)
    throw new RangeError(
      `The file has ${body.length} rows. Import up to ${IMPORT_MAX_ROWS} at a time`,
    );

  const seenPhone = new Set<string>();
  const seenEmail = new Set<string>();
  const seenName = new Set<string>();
  const rows = body.map((cells, i): ImportRow => {
    const line = i + 2;
    const get = (f: Field) => (col[f] >= 0 ? (cells[col[f]] ?? '').trim() : '');
    const raw = {
      name: get('name'),
      contactPerson: get('contactPerson') || undefined,
      email: get('email') || undefined,
      phone: get('phone') || undefined,
      address: get('address') || undefined,
      taxId: get('taxId') || undefined,
      paymentTermsDays: get('paymentTermsDays')
        ? Number(get('paymentTermsDays').replace(/\D/g, ''))
        : undefined,
    };
    const parsed = contactSchema.safeParse(raw);
    if (raw.phone && looksScientific(raw.phone))
      return {
        line,
        name: raw.name,
        status: 'invalid',
        reason:
          'The phone number looks like a spreadsheet number (such as 7.04E+13). Format the column as text and export again',
      };
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      const where =
        issue.path[0] === 'email'
          ? 'The e-mail address is not valid'
          : issue.path[0] === 'name'
            ? 'The name is missing or too short'
            : `“${String(issue.path[0])}” is not valid`;
      return { line, name: raw.name, status: 'invalid', reason: where };
    }
    const d = parsed.data;
    const digits = phoneDigits(d.phone);
    const key = d.name.trim().toLowerCase();
    let dup: string | undefined;
    if (seenName.has(key)) dup = 'The same name appears earlier in the file';
    else if (d.email && seenEmail.has(d.email)) dup = 'The same e-mail appears earlier in the file';
    else if (digits && seenPhone.has(digits))
      dup = 'The same phone number appears earlier in the file';
    seenName.add(key);
    if (d.email) seenEmail.add(d.email);
    if (digits) seenPhone.add(digits);
    const typeRaw = get('contactType').toLowerCase();
    const contactType: 'person' | 'company' | undefined =
      typeRaw === 'person' || typeRaw === 'individual'
        ? 'person'
        : typeRaw === 'company' || typeRaw === 'business'
          ? 'company'
          : undefined;
    const tagsRaw = get('tags');
    const tags = tagsRaw
      ? [
          ...new Set(
            tagsRaw
              .split(/[;,]/)
              .map((t) => t.trim())
              .filter(Boolean),
          ),
        ].slice(0, 20)
      : undefined;
    const notes = get('notes') || undefined;
    const data = {
      name: d.name,
      contactPerson: d.contactPerson,
      email: d.email,
      phone: d.phone,
      address: d.address,
      taxId: d.taxId,
      paymentTermsDays: d.paymentTermsDays,
      contactType,
      tags,
      notes,
    };
    return dup
      ? { line, name: raw.name, status: 'duplicate', reason: dup, data }
      : { line, name: raw.name, status: 'ok', data };
  });
  return { rows, ignoredColumns };
}
