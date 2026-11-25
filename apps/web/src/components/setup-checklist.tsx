'use client';
import { Card, Icon } from '@barakah/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { BankAccount, CompanyProfile, Contact, InvoiceRow } from '@/lib/types';

/**
 * The first things a new business needs, in the order that makes its first invoice look right: its own details, somewhere for
 * customers to pay, a customer, an invoice. Each tick is read from the business's real data, never remembered, so it cannot go stale.
 * It only lists what this person is allowed to do, and it goes away once every item is done (or when it is hidden).
 */
export function SetupChecklist() {
  const { can, state } = useSession();
  const tenant = state.status === 'ready' ? (state.access?.company.name ?? 'company') : '';
  const key = `setup-hidden:${tenant}`;
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    try {
      setHidden(window.localStorage.getItem(key) === '1');
    } catch {
      /* storage can be blocked; the checklist then simply stays */
    }
  }, [key]);

  // offered only what the person can actually do: a step they could not complete would be a dead end
  const profileOk = can('org:settings:read') && can('org:settings:edit');
  const bankOk = can('accounting:bank_reconciliation:read') && can('accounting:account:create');
  const contactOk = can('accounting:contact:read') && can('accounting:contact:create');
  const invoiceOk = can('accounting:invoice:read') && can('accounting:invoice:create');
  const profile = useApi<CompanyProfile>('/org/profile', undefined, {
    enabled: profileOk && !hidden,
    staleTime: 5 * 60_000,
  });
  const banks = useApi<{ bankAccounts: BankAccount[] }>('/accounting/bank-accounts', undefined, {
    enabled: bankOk && !hidden,
    staleTime: 5 * 60_000,
  });
  const customers = useApi<{ contacts: Contact[] }>(
    '/accounting/contacts',
    { kind: 'customer', limit: 5 },
    { enabled: contactOk && !hidden, staleTime: 5 * 60_000 },
  );
  const invoices = useApi<{ invoices: InvoiceRow[] }>(
    '/accounting/invoices',
    { limit: 1 },
    { enabled: invoiceOk && !hidden, staleTime: 5 * 60_000 },
  );

  const items = [
    profileOk && {
      key: 'company',
      title: 'Add your business details',
      text: profile.data
        ? `Your address and state appear on every invoice and receipt.${
            !profile.data.address && !profile.data.state
              ? ' Still missing: address and state.'
              : !profile.data.address
                ? ' Still missing: address.'
                : !profile.data.state
                  ? ' Still missing: state.'
                  : ''
          }`
        : 'Your address and state appear on every invoice and receipt.',
      href: '/settings/company',
      action: 'Add details',
      ready: profile.isSuccess,
      done: Boolean(profile.data?.address && profile.data?.state),
    },
    bankOk && {
      key: 'bank',
      title: 'Add the bank account customers pay into',
      text: 'Its account number is printed on invoices under "How to pay".',
      href: '/accounting/banking',
      action: 'Add account',
      ready: banks.isSuccess,
      done: Boolean(banks.data?.bankAccounts.some((b) => b.accountNumber)),
    },
    contactOk && {
      key: 'customer',
      title: 'Add your first customer',
      text: 'Someone to invoice, with their phone and e-mail.',
      href: '/accounting/customers',
      action: 'Add customer',
      ready: customers.isSuccess,
      done: Boolean(customers.data?.contacts.some((c) => !('isWalkIn' in c))),
    },
    invoiceOk && {
      key: 'invoice',
      title: 'Create your first invoice',
      text: 'Check the totals, issue it, and send it from the invoice page.',
      href: '/accounting/invoices/new',
      action: 'New invoice',
      ready: invoices.isSuccess,
      done: Boolean(invoices.data?.invoices.length),
    },
  ].filter(Boolean) as Array<{
    key: string;
    title: string;
    text: string;
    href: string;
    action: string;
    ready: boolean;
    done: boolean;
  }>;

  // wait until every answer is in, so nothing flashes in and out
  if (hidden || items.length === 0 || items.some((i) => !i.ready)) return null;
  const done = items.filter((i) => i.done).length;
  if (done === items.length) return null;

  return (
    <Card className="setup" aria-label="Get set up">
      <div className="card-head">
        <div>
          <h2>Get set up</h2>
          <p className="muted small">
            {done} of {items.length} done. A few minutes now means invoices that look right from the
            first one.
          </p>
        </div>
        <button
          type="button"
          className="link small setup-hide"
          onClick={() => {
            setHidden(true);
            try {
              window.localStorage.setItem(key, '1');
            } catch {
              /* ignore */
            }
          }}
        >
          Hide
        </button>
      </div>
      <div
        className="progress"
        role="progressbar"
        aria-label="Setup progress"
        aria-valuemin={0}
        aria-valuemax={items.length}
        aria-valuenow={done}
      >
        <i style={{ inlineSize: `${(done / items.length) * 100}%` }} />
      </div>
      <ol className="setup-list">
        {items.map((i) => (
          <li key={i.key} className={i.done ? 'done' : undefined}>
            <span className="setup-mark" aria-hidden="true">
              {i.done ? <Icon name="check-check" size="sm" /> : null}
            </span>
            <span className="setup-body">
              <strong>{i.title}</strong>
              <span className="muted small">{i.text}</span>
            </span>
            {i.done ? (
              <span className="visually-hidden">Done</span>
            ) : (
              <Link className="btn btn-secondary btn-sm" href={i.href}>
                {i.action}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}
