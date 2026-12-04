'use client';
import { Card, Icon, PageHead } from '@barakah/ui';
import Link from 'next/link';

const SECTIONS = [
  {
    group: 'Financial Statements & Ledgers',
    items: [
      {
        title: 'Trial Balance',
        desc: 'Debit and credit balances across all active chart accounts.',
        href: '/accounting/reports',
        icon: 'scale',
      },
      {
        title: 'Profit & Loss',
        desc: 'Income, cost of goods sold, operating expenses, and net profit.',
        href: '/accounting/reports',
        icon: 'trending-up',
      },
      {
        title: 'Balance Sheet',
        desc: 'Assets, liabilities, and equity at the reporting cutoff.',
        href: '/accounting/reports',
        icon: 'landmark',
      },
      {
        title: 'Cash Flow Statement',
        desc: 'Operating, investing, and financing cash movements.',
        href: '/accounting/reports',
        icon: 'banknote',
      },
      {
        title: 'General Ledger & Journal Entries',
        desc: 'Full double-entry audit trail across posted journals.',
        href: '/accounting/journal-entries',
        icon: 'book-open',
      },
    ],
  },
  {
    group: 'Receivables, Payables & Tax',
    items: [
      {
        title: 'AR & AP Ageing Reports',
        desc: 'Customer receivables and supplier payables broken down by ageing buckets.',
        href: '/accounting/reports',
        icon: 'clock',
      },
      {
        title: 'VAT & Withholding Tax',
        desc: 'Tax rates configured for Nigeria VAT (7.5%) and WHT schedules.',
        href: '/accounting/tax',
        icon: 'percent',
      },
      {
        title: 'Departmental Budget Variance',
        desc: 'Budget allocation vs posted ledger spend by department.',
        href: '/budgeting',
        icon: 'pie-chart',
      },
    ],
  },
  {
    group: 'Operations, HR & Islamic Finance',
    items: [
      {
        title: 'Inventory Valuation & Stock',
        desc: 'Warehouse stock balances, low-stock alerts, and valuations.',
        href: '/inventory',
        icon: 'package',
      },
      {
        title: 'Payroll Register & Statutory',
        desc: 'PAYE, Pension, NHF, and NSITF payroll summaries.',
        href: '/payroll',
        icon: 'wallet',
      },
      {
        title: 'Zakah Assessments & Remittances',
        desc: 'Nisab valuation, annual 2.5% liability, and foundation remittances.',
        href: '/halal-finance/zakah',
        icon: 'moon',
      },
      {
        title: 'Sadaqah Funds & Waqf Endowment',
        desc: 'Restricted/unrestricted fund balances, donors, and Waqf distributions.',
        href: '/halal-finance/funds',
        icon: 'heart-handshake',
      },
    ],
  },
];

export default function UnifiedReportsHubPage() {
  return (
    <>
      <PageHead
        title="Reports Hub"
        sub="Unified entry point for financial statements, tax, inventory, payroll, budgeting variance, and Islamic finance reports."
      />

      <div style={{ display: 'grid', gap: 18 }}>
        {SECTIONS.map((sec) => (
          <Card key={sec.group} title={sec.group}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                gap: 12,
              }}
            >
              {sec.items.map((item) => (
                <Link
                  key={item.title}
                  href={item.href}
                  style={{
                    display: 'grid',
                    gap: 6,
                    padding: 14,
                    borderRadius: 10,
                    border: '1px solid var(--border)',
                    textDecoration: 'none',
                    color: 'inherit',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Icon name={item.icon} size="sm" />
                    <strong>{item.title}</strong>
                  </div>
                  <p className="small muted" style={{ margin: 0 }}>
                    {item.desc}
                  </p>
                </Link>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
