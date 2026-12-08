'use client';
import { Icon } from '@barakah/ui';

export interface TemplateColumn {
  title: string;
  note?: string;
  required?: boolean;
}

const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function templateCsv(columns: TemplateColumn[], rows: string[][]): string {
  const lines = [columns.map((c) => cell(c.title)), ...rows.map((r) => r.map(cell))];
  return `\uFEFF${lines.map((l) => l.join(',')).join('\r\n')}\r\n`;
}

export function CsvTemplate({
  fileName,
  columns,
  example,
}: {
  fileName: string;
  columns: TemplateColumn[];

  example: string[][];
}) {
  const csv = templateCsv(columns, example);
  return (
    <div className="csv-template">
      <a
        className="btn btn-secondary btn-sm"
        download={fileName}
        href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`}
      >
        <Icon name="download" size="sm" /> Download the template
      </a>
      <p className="muted small">
        Fill in the template (keep the first row of titles as it is), save it as CSV, then upload it
        here. Columns:{' '}
        {columns.map((c, i) => (
          <span key={c.title}>
            <b>{c.title}</b>
            {c.required ? ' (required)' : ''}
            {c.note ? ` ${c.note}` : ''}
            {i < columns.length - 1 ? ', ' : '.'}
          </span>
        ))}
      </p>
    </div>
  );
}

export const TEMPLATES = {
  contacts: (noun: 'customers' | 'suppliers') => ({
    fileName: `${noun}-template.csv`,
    columns: [
      { title: 'Name', required: true },
      { title: 'Contact person' },
      { title: 'Phone' },
      { title: 'Email' },
      { title: 'Address' },
      { title: 'Tax ID' },
      { title: 'Payment terms', note: '(days)' },
    ],
    example: [
      [
        'Ade Stores',
        'Ade Bello',
        '0803 123 4567',
        'ade@example.ng',
        '12 Market Road, Ibadan',
        '',
        '30',
      ],
    ],
  }),
  crmContacts: {
    fileName: 'crm-contacts-template.csv',
    columns: [
      { title: 'Name', required: true },
      { title: 'Type', note: '(person or company)' },
      { title: 'Contact person' },
      { title: 'Phone' },
      { title: 'Email' },
      { title: 'Address' },
      { title: 'Tax ID' },
      { title: 'Tags', note: '(separate with ;)' },
      { title: 'Notes' },
    ],
    example: [
      [
        'Bola Ventures',
        'company',
        'Bola Ade',
        '0802 000 0000',
        'bola@example.ng',
        '5 Allen Avenue, Ikeja',
        '',
        'wholesale;lagos',
        'Met at the trade fair',
      ],
    ],
  },
  leads: {
    fileName: 'leads-template.csv',
    columns: [
      { title: 'Title', required: true },
      { title: 'Name' },
      { title: 'Phone' },
      { title: 'Email' },
      { title: 'Source' },
      { title: 'Stage', note: '(new, contacted, qualified, proposal, won or lost)' },
      { title: 'Value', note: '(naira)' },
      { title: 'Close Date', note: '(YYYY-MM-DD)' },
    ],
    example: [
      [
        'Office furniture supply',
        'Chika Obi',
        '0809 111 2222',
        'chika@example.ng',
        'Referral',
        'new',
        '1500000',
        '2026-12-31',
      ],
    ],
  },
  inventory: {
    fileName: 'inventory-items-template.csv',
    columns: [
      { title: 'Name', required: true },
      { title: 'SKU', note: '(or barcode)' },
      { title: 'Type', note: '(stock, service or consumable)' },
      { title: 'Group' },
      { title: 'Unit' },
      { title: 'Sales Price', note: '(naira)' },
      { title: 'Cost Price', note: '(naira)' },
      { title: 'Reorder Level' },
      { title: 'Opening Stock' },
      { title: 'VAT Rate', note: '(%)' },
      { title: 'Description' },
    ],
    example: [
      ['Rice 50kg', 'RICE-50', 'stock', 'Food', 'bag', '90000', '72000', '5', '20', '0', ''],
      [
        'Hand sanitiser 500ml',
        'SAN-500',
        'consumable',
        'Hygiene',
        'bottle',
        '2500',
        '1800',
        '10',
        '40',
        '7.5',
        '',
      ],
    ],
  },
  employees: {
    fileName: 'employees-template.csv',
    columns: [
      { title: 'Staff No', required: true },
      { title: 'Full Name', required: true },
      { title: 'Email' },
      { title: 'Phone' },
      { title: 'Gender', note: '(male or female)' },
      { title: 'Department' },
      { title: 'Designation' },
      { title: 'Employment Type', note: '(full_time, part_time or contract)' },
      { title: 'Hire Date', note: '(YYYY-MM-DD)' },
      { title: 'Address' },
    ],
    example: [
      [
        'EMP-001',
        'Aisha Bello',
        'aisha@example.ng',
        '0803 555 0000',
        'female',
        'Sales',
        'Sales officer',
        'full_time',
        '2025-02-01',
        '3 Bode Thomas, Surulere',
      ],
    ],
  },
  attendance: {
    fileName: 'attendance-template.csv',
    columns: [
      { title: 'Staff No', required: true },
      { title: 'Date', required: true, note: '(YYYY-MM-DD)' },
      { title: 'Status', note: '(present, late, absent, half_day or on_leave)' },
      { title: 'Clock In', note: '(HH:MM)' },
      { title: 'Clock Out', note: '(HH:MM)' },
      { title: 'Note' },
    ],
    example: [['EMP-001', '2026-11-25', 'present', '08:02', '17:05', '']],
  },
  chart: {
    fileName: 'chart-template.csv',
    columns: [
      { title: 'Code', required: true },
      { title: 'Name', required: true },
      { title: 'Type', required: true, note: '(asset, liability, equity, income or expense)' },
      { title: 'Group', note: '(Yes for a heading)' },
      { title: 'Parent ID', note: '(the heading’s code)' },
    ],
    example: [
      ['1000', 'Current Assets', 'asset', 'Yes', ''],
      ['1111', 'Cash in hand', 'asset', 'No', '1000'],
      ['5000', 'Operating Expenses', 'expense', 'Yes', ''],
      ['5310', 'Office rent', 'expense', 'No', '5000'],
    ],
  },
  bankStatement: {
    fileName: 'bank-statement-template.csv',
    columns: [
      { title: 'Date', required: true, note: '(YYYY-MM-DD or DD/MM/YYYY)' },
      { title: 'Description' },
      { title: 'Reference' },
      { title: 'Debit', note: '(money out)' },
      { title: 'Credit', note: '(money in)' },
      { title: 'Balance' },
    ],
    example: [
      ['2026-11-02', 'Transfer from Bola Ventures', 'TRF-1029', '', '120000.00', '370000.00'],
      ['2026-11-03', 'Shop rent', 'CHQ-0012', '80000.00', '', '290000.00'],
    ],
  },
  assets: {
    fileName: 'fixed-assets-template.csv',
    columns: [
      { title: 'Asset Code', required: true },
      { title: 'Name', required: true },
      { title: 'Category', required: true, note: '(name or code, e.g. IT)' },
      { title: 'Purchase Date', required: true, note: '(YYYY-MM-DD)' },
      { title: 'Purchase Cost', required: true, note: '(naira)' },
      {
        title: 'Tag Code',
        note: '(exactly as on the label; format the column as Text in Excel so leading zeros stay)',
      },
      { title: 'Serial Number' },
      { title: 'Branch', note: '(name or code)' },
      { title: 'Location' },
      { title: 'Residual Value', note: '(naira; blank: from the category)' },
      { title: 'Useful Life (months)', note: '(blank: from the category)' },
      { title: 'Notes' },
    ],
    example: [
      [
        'FA-0001',
        'Dell Latitude 5440',
        'IT',
        '2025-03-01',
        '850000',
        'LAP-0042',
        'SN12345',
        '',
        'Lagos HQ',
        '',
        '',
        '',
      ],
      [
        'FA-0002',
        'Dell Latitude 5440',
        'IT',
        '2025-03-01',
        '850000',
        'LAP-0043',
        'SN12346',
        '',
        'Lagos HQ',
        '',
        '',
        '',
      ],
    ],
  },
  priceList: {
    fileName: 'items-template.csv',
    columns: [
      { title: 'Name', required: true },
      { title: 'SKU', note: '(or barcode)' },
      { title: 'Unit' },
      { title: 'Sales Price', required: true, note: '(naira)' },
      { title: 'Cost Price', note: '(naira)' },
      { title: 'VAT Rate', note: '(%)' },
      { title: 'Description' },
      { title: 'Track Stock', note: '(Yes for goods you count)' },
    ],
    example: [
      ['Rice 50kg', 'RICE-50', 'bag', '90000', '72000', '0', '', 'Yes'],
      ['Delivery within Lagos', '', 'trip', '5000', '', '7.5', '', 'No'],
    ],
  },
  invoices: {
    fileName: 'invoices-template.csv',
    columns: [
      { title: 'Invoice Ref', required: true, note: '(rows with the same ref are one invoice)' },
      { title: 'Customer', required: true, note: '(exactly as on your customer list)' },
      { title: 'Invoice Date', required: true, note: '(YYYY-MM-DD)' },
      { title: 'Due Date', note: '(blank: their payment terms)' },
      { title: 'Description', required: true },
      { title: 'Quantity', note: '(blank: 1)' },
      { title: 'Unit Price', required: true, note: '(naira)' },
      { title: 'Discount %' },
      { title: 'VAT %', note: '(blank: none)' },
      { title: 'Notes' },
    ],
    example: [
      [
        'OLD-1001',
        'Ade Stores',
        '2026-10-01',
        '2026-10-31',
        'Rice 50kg',
        '10',
        '90000',
        '',
        '0',
        'From the old system',
      ],
      [
        'OLD-1001',
        'Ade Stores',
        '2026-10-01',
        '2026-10-31',
        'Delivery',
        '1',
        '5000',
        '',
        '7.5',
        '',
      ],
      ['OLD-1002', 'Bola Ventures', '2026-10-05', '', 'Consulting', '1', '250000', '10', '7.5', ''],
    ],
  },
  receipts: {
    fileName: 'receipts-template.csv',
    columns: [
      { title: 'Receipt Ref', required: true, note: '(your own number; used to skip repeats)' },
      { title: 'Customer', required: true, note: '(exactly as on your customer list)' },
      { title: 'Date', required: true, note: '(YYYY-MM-DD)' },
      { title: 'Amount', required: true, note: '(naira)' },
      {
        title: 'Method',
        note: '(cash, bank transfer, cheque, card, POS, mobile money; blank: bank transfer)',
      },
      { title: 'Paid into', note: '(bank account name; blank: your main account)' },
      { title: 'Payment reference', note: '(transfer reference or cheque number)' },
      { title: 'Invoice', note: '(invoice number to apply it to; blank: oldest unpaid first)' },
      { title: 'Notes' },
    ],
    example: [
      [
        'OLD-R-501',
        'Ade Stores',
        '2026-11-03',
        '450000',
        'bank transfer',
        '',
        'FT2611030012',
        'INV-00008',
        'From the old system',
      ],
    ],
  },
  supplierPayments: {
    fileName: 'supplier-payments-template.csv',
    columns: [
      { title: 'Payment Ref', required: true, note: '(your own number; used to skip repeats)' },
      { title: 'Supplier', required: true, note: '(exactly as on your supplier list)' },
      { title: 'Date', required: true, note: '(YYYY-MM-DD)' },
      { title: 'Amount', required: true, note: '(naira)' },
      {
        title: 'Method',
        note: '(cash, bank transfer, cheque, card, POS, mobile money; blank: bank transfer)',
      },
      { title: 'Paid from', note: '(bank account name; blank: your main account)' },
      { title: 'Payment reference', note: '(transfer reference or cheque number)' },
      { title: 'Bill', note: '(bill number or the supplier’s invoice number, to apply it to)' },
      { title: 'Notes' },
    ],
    example: [
      [
        'OLD-P-210',
        'Adeola Properties',
        '2026-11-05',
        '350000',
        'bank transfer',
        '',
        'FT2611050044',
        'RNT-0410',
        'From the old system',
      ],
    ],
  },
  warehouses: {
    fileName: 'warehouses-template.csv',
    columns: [
      { title: 'Code', required: true, note: '(short, e.g. KANO-1)' },
      { title: 'Name', required: true },
      { title: 'Address' },
      { title: 'Branch', note: '(branch name or code; blank: all branches)' },
    ],
    example: [['KANO-1', 'Kano Store', '12 Bello Road, Kano', '']],
  },
  budgets: {
    fileName: 'budget-lines-template.csv',
    columns: [
      { title: 'Department', required: true, note: '(exactly as in HR)' },
      { title: 'Account Code', required: true, note: '(from your chart of accounts)' },
      { title: 'Category', required: true, note: '(what the money is for)' },
      { title: 'Amount', required: true, note: '(naira, for the whole period)' },
      { title: 'Notes' },
    ],
    example: [['Finance', '6200', 'Office rent', '2400000', '']],
  },
  supplierBanks: {
    fileName: 'supplier-bank-details-template.csv',
    columns: [
      { title: 'Supplier', required: true, note: '(exactly as on your supplier list)' },
      { title: 'Bank', required: true, note: '(e.g. Jaiz Bank)' },
      { title: 'Account name', required: true },
      { title: 'Account number', required: true, note: '(10-digit NUBAN)' },
      { title: 'Bank code', note: '(optional, e.g. 301)' },
      { title: 'Preferred', note: '(Yes or No; blank: No)' },
    ],
    example: [
      ['Adeola Properties', 'Jaiz Bank', 'Adeola Properties Ltd', '0001234567', '301', 'Yes'],
    ],
  },
  bills: {
    fileName: 'bills-template.csv',
    columns: [
      {
        title: 'Bill Ref',
        required: true,
        note: '(the supplier’s invoice number; same ref, one bill)',
      },
      { title: 'Supplier', required: true, note: '(exactly as on your supplier list)' },
      { title: 'Bill Date', required: true, note: '(YYYY-MM-DD)' },
      { title: 'Due Date', note: '(blank: their payment terms)' },
      { title: 'Account Code', required: true, note: '(from your chart of accounts)' },
      { title: 'Description', required: true },
      { title: 'Quantity', note: '(blank: 1)' },
      { title: 'Unit Price', required: true, note: '(naira)' },
      { title: 'VAT %', note: '(blank: none)' },
      { title: 'Notes' },
    ],
    example: [
      [
        'RNT-0410',
        'Adeola Properties',
        '2026-10-01',
        '2026-10-15',
        '6200',
        'Shop rent, October',
        '1',
        '350000',
        '0',
        '',
      ],
      [
        'RNT-0410',
        'Adeola Properties',
        '2026-10-01',
        '2026-10-15',
        '6200',
        'Service charge',
        '1',
        '40000',
        '7.5',
        '',
      ],
    ],
  },
  journals: {
    fileName: 'opening-balances-template.csv',
    columns: [
      {
        title: 'Reference',
        required: true,
        note: '(rows with the same reference are one journal)',
      },
      { title: 'Date', required: true, note: '(YYYY-MM-DD)' },
      { title: 'Account Code', required: true },
      { title: 'Debit', note: '(naira)' },
      { title: 'Credit', note: '(naira)' },
      { title: 'Line Memo' },
      { title: 'Memo', note: '(for the whole journal)' },
    ],
    example: [
      ['OB-2026', '2026-01-01', '1100', '250000', '', 'Cash on hand', 'Opening balances'],
      ['OB-2026', '2026-01-01', '1110', '1800000', '', 'Bank', 'Opening balances'],
      ['OB-2026', '2026-01-01', '3100', '', '2050000', 'Owner’s capital', 'Opening balances'],
    ],
  },
} satisfies Record<string, unknown>;
