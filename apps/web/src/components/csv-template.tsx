'use client';
import { Icon } from '@barakah/ui';

/** One column of an import file: its exact title, and a short note on what goes in it. */
export interface TemplateColumn {
  title: string;
  note?: string;
  required?: boolean;
}

const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * The CSV a template download holds: the column titles exactly as the importer reads them, then example rows. Starts with a
 * byte-order mark so Excel opens it as UTF-8 (names with accents, the naira sign) and keeps every value in its own column.
 */
export function templateCsv(columns: TemplateColumn[], rows: string[][]): string {
  const lines = [columns.map((c) => cell(c.title)), ...rows.map((r) => r.map(cell))];
  return `﻿${lines.map((l) => l.join(',')).join('\r\n')}\r\n`;
}

/**
 * "Download the template": a ready file with the right column titles and an example row, to fill in and upload again, so every
 * value lands in the right column. Shown above every file upload that imports data.
 */
export function CsvTemplate({
  fileName,
  columns,
  example,
}: {
  fileName: string;
  columns: TemplateColumn[];
  /** Example rows, one value per column, in the same order. */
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

/** The template for each importer: titles the API reads, values it accepts. */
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
} satisfies Record<string, unknown>;
