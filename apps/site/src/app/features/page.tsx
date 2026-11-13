import { buttonClass, Icon } from '@barakah/ui';
import type { Metadata } from 'next';
import Link from 'next/link';

import { APP_URL } from '@/lib/config';

export const metadata: Metadata = {
  title: 'What it does',
  description:
    'Accounting, stock, staff, payroll, customers and zakah in one system for Nigerian businesses.',
};

const AREAS = [
  {
    id: 'accounting',
    icon: 'receipt',
    title: 'Accounting',
    text: 'Invoices and receipts, bills and supplier payments with approval, credit notes, quick sale at the till, customer statements, and the trial balance, profit and loss, balance sheet and VAT summary with Excel and PDF export.',
  },
  {
    id: 'banking',
    icon: 'landmark',
    title: 'Cash and bank',
    text: 'Import your bank statement, match it to your books, record charges, and reconcile, so you know the money in the bank is the money in your records.',
  },
  {
    id: 'operations',
    icon: 'truck',
    title: 'Stock and delivery',
    text: 'Waybills for goods you send, with partial delivery, and a guard against sending more than you sold. Stock records and inventory follow the same approach.',
  },
  {
    id: 'people',
    icon: 'users',
    title: 'Staff and payroll',
    text: 'Employees, leave, attendance and payroll for your team.',
  },
  {
    id: 'customers',
    icon: 'handshake',
    title: 'Customers and projects',
    text: 'Know who owes you what, keep track of leads, and follow projects through to payment.',
  },
  {
    id: 'islamic',
    icon: 'moon',
    title: 'Zakah and ethical finance',
    text: 'Zakah assessment from your own records, donations and funds, and readiness to apply to participating finance providers.',
  },
  {
    id: 'control',
    icon: 'lock',
    title: 'Control and trust',
    text: 'Roles for each person, approvals for payments, an audit log of who did what, and every figure traceable to its transactions.',
  },
];

export default function Features() {
  return (
    <>
      <section className="section">
        <div className="wrap">
          <h1 style={{ fontSize: 'var(--text-3xl)', margin: '0 0 var(--s-2)' }}>What it does</h1>
         
          <div className="grid">
            {AREAS.map((a) => (
              <article className="tile" key={a.id} id={a.id}>
                <Icon name={a.icon} size="lg" className="icon" />
                <h2 style={{ fontSize: 'var(--text-lg)', margin: 'var(--s-3) 0 var(--s-2)' }}>
                  {a.title}
                </h2>
                <p>{a.text}</p>
              </article>
            ))}
          </div>

          <div className="feature-cta-banner">
            <div className="feature-cta-body">
              <span className="feature-cta-badge">
                <Icon name="sparkles" size="sm" />
                <span>Ready to modernize your operations?</span>
              </span>
              <h2>Start with Barakah Suite today</h2>
              <p>
                Get full access to invoices, bank reconciliation, inventory, and halal finance
                tools. Create your business in under two minutes with 14 days completely free.
              </p>
            </div>
            <div className="feature-cta-actions">
              <a className={buttonClass('primary')} href={`${APP_URL}/signup`}>
                Start your free trial
              </a>
              <Link className={buttonClass('secondary')} href="/contact">
                Request a demo
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
