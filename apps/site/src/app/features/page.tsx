import { buttonClass, Icon } from '@barakah/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  AccountingArt,
  BankingArt,
  ControlArt,
  CustomersArt,
  IslamicArt,
  PeopleArt,
  StockArt,
} from '@/components/illustrations';
import { PageHero } from '@/components/page-hero';
import { APP_URL } from '@/lib/config';

export const metadata: Metadata = {
  title: 'What it does',
  description:
    'Accounting, stock, staff, payroll, customers and zakah in one system for Nigerian businesses.',
};

interface Area {
  id: string;
  icon: string;
  label: string;
  title: string;
  text: string;
  points: string[];
  art: ReactNode;
}

const AREAS: Area[] = [
  {
    id: 'accounting',
    icon: 'receipt',
    label: 'Accounting',
    title: 'Books that keep themselves',
    text: 'Raise an invoice or record a bill and the ledger updates as you go, so nothing is typed twice and every figure traces back to its transaction.',
    points: [
      'Invoices, receipts, bills and supplier payments with approval',
      'Credit notes and customer statements',
      'Quick sale at the till',
      'Trial balance, profit and loss, balance sheet and VAT summary, with Excel and PDF export',
    ],
    art: (
      <img
        src="/images/feature-accounting.jpg"
        alt="A ledger book with charts, an invoice, a receipt and a calculator"
        width={1024}
        height={1024}
        loading="lazy"
      />
    ),
  },
  {
    id: 'banking',
    icon: 'landmark',
    label: 'Cash and bank',
    title: 'Know the bank matches the books',
    text: 'Bring in your bank statement, match it to your records and reconcile, so the money in the bank is the money in your accounts.',
    points: [
      'Import your bank statement',
      'Match lines to invoices, bills and payments',
      'Record bank charges as you find them',
      'Reconcile each account to the closing balance',
    ],
    art: <BankingArt />,
  },
  {
    id: 'operations',
    icon: 'truck',
    label: 'Stock and delivery',
    title: 'Send only what you sold',
    text: 'Waybills for the goods you send, with partial delivery, and a guard against sending more than you sold. Stock records follow the same approach.',
    points: [
      'Waybills with partial delivery',
      'A guard against over-delivering',
      'Item list with cost and selling prices',
      'Stock that moves with each sale and purchase',
    ],
    art: <StockArt />,
  },
  {
    id: 'people',
    icon: 'users',
    label: 'Staff and payroll',
    title: 'Look after the team',
    text: 'Keep employees, leave, attendance and payroll in the same place as the rest of your business.',
    points: ['Employee records', 'Leave and attendance', 'Payroll for your team'],
    art: <PeopleArt />,
  },
  {
    id: 'customers',
    icon: 'handshake',
    label: 'Customers and projects',
    title: 'Know who owes you what',
    text: 'See every customer balance at a glance, keep track of leads, and follow projects through to payment.',
    points: ['Customer and supplier records', 'Who owes you, and how late', 'Leads and projects'],
    art: <CustomersArt />,
  },
  {
    id: 'islamic',
    label: 'Zakah and ethical finance',
    icon: 'moon',
    title: 'Do the right thing with your money',
    text: 'Zakah, donations and halal financing sit beside your accounts, so giving and ethical finance are part of the same routine.',
    points: [
      'Zakah assessment from your own records',
      'Donations and funds',
      'Readiness to apply to participating finance providers',
    ],
    art: (
      <img
        src="/images/feature-ethical-finance.jpg"
        alt="A crescent over a handshake, a shield with a tick and stacks of gold coins"
        width={1024}
        height={1024}
        loading="lazy"
      />
    ),
  },
  {
    id: 'control',
    icon: 'lock',
    label: 'Control and trust',
    title: 'Everyone sees what they should',
    text: 'Give each person a role, have bigger payments approved by a second person, and keep a record of who did what.',
    points: [
      'Roles and permissions for each person',
      'Approval for payments',
      'An audit log of every change',
      'Every figure traceable to its transactions',
    ],
    art: <ControlArt />,
  },
];

export default function Features() {
  return (
    <>
      <PageHero
        kicker="Everything in one place"
        title={
          <>
            What it does, <em>end to end</em>
          </>
        }
        lead="Accounting, cash and bank, stock, staff, customers and zakah, in one system built for how Nigerian businesses work."
        art={<AccountingArt />}
      >
        <div className="cta">
          <a className={buttonClass('accent')} href={`${APP_URL}/signup`}>
            Start your free trial
          </a>
          <Link className={buttonClass('light')} href="/contact">
            Ask for a demo
          </Link>
        </div>
      </PageHero>

      <nav className="jump-nav" aria-label="On this page">
        <div className="wrap">
          <ul>
            {AREAS.map((a) => (
              <li key={a.id}>
                <a href={`#${a.id}`}>
                  <Icon name={a.icon} size="sm" />
                  <span>{a.label}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </nav>

      <section className="section">
        <div className="wrap feature-rows">
          {AREAS.map((a, i) => (
            <div className="feature-row" data-flip={i % 2 === 1} key={a.id} id={a.id}>
              <div className="feature-art">{a.art}</div>
              <div className="feature-copy">
                <span className="feature-label">
                  <Icon name={a.icon} size="sm" />
                  <span>{a.label}</span>
                </span>
                <h2>{a.title}</h2>
                <p>{a.text}</p>
                <ul className="check-list">
                  {a.points.map((pt) => (
                    <li key={pt}>
                      <Icon name="circle-check" size="sm" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="section tint">
        <div className="wrap">
          <div className="cta-banner">
            <h2>Start with Barakah Suite today</h2>
            <p>
              Get full access to invoices, bank reconciliation, stock and halal finance tools.
              Create your business in under two minutes, with 14 days completely free.
            </p>
            <div className="cta-buttons">
              <a className={buttonClass('accent')} href={`${APP_URL}/signup`}>
                Start your free trial
              </a>
              <Link className={buttonClass('light')} href="/pricing">
                See pricing
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
