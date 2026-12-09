'use client';
import { Alert, Badge, Button, formatNaira, Icon, Money } from '@barakah/ui';
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { withFrom } from '@/components/back-link';
import { showDate } from '@/lib/invoice-form';
import { milliText } from '@/lib/quantity';

const SOURCE_PATH: Record<string, string> = {
  sales_invoice: '/accounting/invoices',
  receipt: '/accounting/receipts',
  credit_note: '/accounting/credit-notes',
  bill: '/accounting/bills',
  expense: '/accounting/expenses',
  expense_reimbursement: '/accounting/expenses',
  supplier_payment: '/accounting/supplier-payments',
  supplier_credit_note: '/accounting/supplier-credit-notes',
  requisition: '/accounting/requisitions',
  manual_journal: '/accounting/journals',
  stock_entry: '/inventory/entries',
  payroll_run: '/payroll/runs',
};
export const sourceHref = (type: string, id: string | null | undefined) =>
  id && SOURCE_PATH[type] ? `${SOURCE_PATH[type]}/${id}` : null;

type Json = Record<string, any>;
interface Line {
  code: string;
  name: string;
  amount: string;
}
const lineRows = (lines: Line[]) =>
  lines.map((l) => (
    <tr key={l.code}>
      <td>{l.code}</td>
      <td>{l.name}</td>
      <td className="num-col">
        <Money kobo={l.amount} />
      </td>
    </tr>
  ));
const Section = ({
  title,
  lines,
  total,
  totalLabel,
}: {
  title: string;
  lines: Line[];
  total: string;
  totalLabel: string;
}) => (
  <>
    <tr className="report-section">
      <th colSpan={3} scope="colgroup">
        {title}
      </th>
    </tr>
    {lines.length ? (
      lineRows(lines)
    ) : (
      <tr>
        <td colSpan={3} className="muted">
          Nothing in this period.
        </td>
      </tr>
    )}
    <tr className="report-total">
      <td />
      <td>{totalLabel}</td>
      <td className="num-col">
        <Money kobo={total} />
      </td>
    </tr>
  </>
);
const Wrap = ({
  caption,
  head,
  children,
}: {
  caption: string;
  head: string[];
  children: React.ReactNode;
}) => (
  <div className="table-wrap" tabIndex={0} role="region" aria-label={caption}>
    <table className="table">
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr>
          {head.map((h, i) => (
            <th
              key={h}
              className={
                i === head.length - 1 || (head.length > 3 && i > 1) ? 'num-col' : undefined
              }
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

export function TrialBalance({ d }: { d: Json }) {
  return (
    <>
      {d.balanced ? (
        <Badge tone="success">Balanced</Badge>
      ) : (
        <Alert tone="danger">Debits and credits do not agree. Please contact support.</Alert>
      )}
      <Wrap caption="Trial balance" head={['Code', 'Account', 'Debit', 'Credit']}>
        {d.lines.map((l: Json) => (
          <tr key={l.accountId}>
            <td>{l.code}</td>
            <td>{l.name}</td>
            <td className="num-col">{l.debit !== '0' ? <Money kobo={l.debit} /> : ''}</td>
            <td className="num-col">{l.credit !== '0' ? <Money kobo={l.credit} /> : ''}</td>
          </tr>
        ))}
        <tr className="report-total">
          <td />
          <td>Total</td>
          <td className="num-col">
            <Money kobo={d.totalDebit} />
          </td>
          <td className="num-col">
            <Money kobo={d.totalCredit} />
          </td>
        </tr>
      </Wrap>
    </>
  );
}

const StatementRow = ({ label, kobo, cost }: { label: string; kobo: string; cost?: boolean }) => (
  <div className="pl-row">
    <span>{label}</span>
    <span className="pl-amount">
      {cost && BigInt(kobo) !== 0n ? (
        <>
          (<Money kobo={kobo} />)
        </>
      ) : (
        <Money kobo={kobo} />
      )}
    </span>
  </div>
);

export function ProfitAndLoss({ d }: { d: Json }) {
  const gross = BigInt(d.grossProfit ?? '0');
  const net = BigInt(d.netProfit);
  const cash = d.basis === 'cash';
  return (
    <>
      <p className="muted small" data-testid="pl-basis">
        <Badge tone="info">{cash ? 'Cash basis' : 'Accrual basis'}</Badge>{' '}
        {cash
          ? 'Sales count when customers pay and expenses when you pay. Cost of goods sold counts when the goods are sold, at their cost.'
          : 'Sales count when invoiced and expenses when incurred.'}
      </p>
      <section className="pl-statement" aria-label="Profit and loss statement">
        <StatementRow label="Sales Revenue" kobo={d.income.total} />
        <StatementRow label="Cost of Goods Sold" kobo={d.costOfSales?.total ?? '0'} cost />
        <div className="pl-key">
          <span>Gross Profit</span>
          <span
            className={`pl-big ${gross > 0n ? 'pl-gain' : gross < 0n ? 'pl-loss' : ''}`}
            data-testid="gross-profit"
          >
            <Money kobo={d.grossProfit ?? '0'} />
          </span>
        </div>
        <StatementRow
          label="Operating Expenses"
          kobo={d.operatingExpenses?.total ?? d.expenses.total}
          cost
        />
        <div className="pl-key">
          <span>{net >= 0n ? 'Net Profit' : 'Net Loss'}</span>
          <span className="pl-big" data-testid="net-profit">
            <Money kobo={d.netProfit} />
          </span>
        </div>
      </section>
      <details className="pl-details">
        <summary>Show the accounts behind these figures</summary>
        <Wrap caption="Profit and loss, by account" head={['Code', 'Account', 'Amount']}>
          <Section
            title="Sales revenue"
            lines={d.income.lines}
            total={d.income.total}
            totalLabel="Total revenue"
          />
          <Section
            title="Cost of goods sold"
            lines={d.costOfSales?.lines ?? []}
            total={d.costOfSales?.total ?? '0'}
            totalLabel="Total cost of goods sold"
          />
          <Section
            title="Operating expenses"
            lines={d.operatingExpenses?.lines ?? d.expenses.lines}
            total={d.operatingExpenses?.total ?? d.expenses.total}
            totalLabel="Total operating expenses"
          />
        </Wrap>
      </details>
    </>
  );
}

export function BalanceSheet({ d }: { d: Json }) {
  return (
    <>
      {d.balanced ? (
        <Badge tone="success">Balanced</Badge>
      ) : (
        <Alert tone="danger">
          Assets do not equal liabilities plus equity. Please contact support.
        </Alert>
      )}
      <Wrap caption="Balance sheet" head={['Code', 'Account', 'Amount']}>
        <Section
          title="Assets"
          lines={d.assets.lines}
          total={d.assets.total}
          totalLabel="Total assets"
        />
        <Section
          title="Liabilities"
          lines={d.liabilities.lines}
          total={d.liabilities.total}
          totalLabel="Total liabilities"
        />
        <tr>
          <th colSpan={3} scope="colgroup">
            Equity
          </th>
        </tr>
        {lineRows(d.equity.lines)}
        <tr>
          <td />
          <td>Earnings to date (not yet closed)</td>
          <td className="num-col">
            <Money kobo={d.equity.earningsToDate} />
          </td>
        </tr>
        <tr className="report-total">
          <td />
          <td>Total equity</td>
          <td className="num-col">
            <Money kobo={d.equity.total} />
          </td>
        </tr>
        <tr style={{ fontWeight: 700 }}>
          <td />
          <td>Total liabilities and equity</td>
          <td className="num-col">
            <Money kobo={d.totalLiabilitiesAndEquity} />
          </td>
        </tr>
      </Wrap>
    </>
  );
}

export function VatSummary({ d }: { d: Json }) {
  return (
    <>
      <div className="stats">
        <div className="card stat">
          <div className="top">
            <span className="label">Output VAT</span>
          </div>
          <div className="value money">
            <Money kobo={d.outputVat} />
          </div>
          <span className="muted small">Charged on sales, less credit notes</span>
        </div>
        <div className="card stat">
          <div className="top">
            <span className="label">Input VAT</span>
          </div>
          <div className="value money">
            <Money kobo={d.inputVat} />
          </div>
          <span className="muted small">Paid on purchases, less supplier credits</span>
        </div>
        <div className="card stat">
          <div className="top">
            <span className="label">
              {d.position === 'payable' ? 'VAT payable' : 'VAT refundable'}
            </span>
          </div>
          <div className="value money" data-testid="vat-net">
            <Money kobo={d.netPayable.replace('-', '')} />
          </div>
          <span className="muted small">
            {showDate(d.from)} to {showDate(d.to)}
          </span>
        </div>
      </div>
      <p className="muted small">
        For reference, from the documents in the period: {d.documents.invoices} invoice
        {d.documents.invoices === 1 ? '' : 's'} with sales of {formatNaira(d.documents.salesNet)},
        and {d.documents.bills} bill{d.documents.bills === 1 ? '' : 's'} with purchases of{' '}
        {formatNaira(d.documents.purchasesNet)}, both excluding VAT.
      </p>
      <h3 style={{ marginBlockStart: 24 }}>Other taxes</h3>
      {(d.otherTaxes ?? []).length === 0 ? (
        <p className="muted small">
          No PAYE, pension, NHF or withholding tax was recorded in this period.
          {d.whtAccounts === 0 &&
            ' Withholding tax shows here once it has its own ledger account. In Accounting, Chart of accounts, add an account with "WHT" or "Withholding" in its name: a liability such as "WHT payable" for tax you deduct from suppliers, or an asset such as "WHT receivable" for tax your customers deduct from you. Then record the WHT against that account, and this summary shows what was deducted, paid and is still owed.'}
        </p>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Other taxes">
          <table className="table">
            <caption className="visually-hidden">Other taxes</caption>
            <thead>
              <tr>
                <th>Tax</th>
                <th className="num-col">Deducted or charged</th>
                <th className="num-col">Paid over</th>
                <th className="num-col">Still owed</th>
              </tr>
            </thead>
            <tbody>
              {(
                d.otherTaxes as Array<{
                  key: string;
                  label: string;
                  deducted: string;
                  paid: string;
                  owed: string;
                }>
              ).map((t) => (
                <tr key={t.key}>
                  <td>{t.label}</td>
                  <td className="num-col">
                    <Money kobo={t.deducted} />
                  </td>
                  <td className="num-col">
                    <Money kobo={t.paid} />
                  </td>
                  <td className="num-col">
                    <strong>
                      <Money kobo={t.owed} />
                    </strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const BUCKET_LABEL: Record<string, string> = {
  current: 'Not yet due',
  d1_30: '1–30 days late',
  d31_60: '31–60 days late',
  d61_90: '61–90 days late',
  over_90: 'Over 90 days late',
};

export function Ageing({ d, who, from }: { d: Json; who: string; from: string }) {
  const cols = ['current', 'd1_30', 'd31_60', 'd61_90', 'over_90', 'total'] as const;
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const customers = who === 'Customer';
  const docPath = customers ? '/accounting/invoices' : '/accounting/bills';
  const label = customers ? 'receivables ageing' : 'payables ageing';
  return (
    <>
      <div className="table-wrap" tabIndex={0} role="region" aria-label={`${who} ageing`}>
        <table className="table">
          <caption className="visually-hidden">{who} ageing</caption>
          <thead>
            <tr>
              <th>{who}</th>
              <th className="num-col">Current</th>
              <th className="num-col">1–30 days</th>
              <th className="num-col">31–60</th>
              <th className="num-col">61–90</th>
              <th className="num-col">Over 90</th>
              <th className="num-col">Total</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.length === 0 && (
              <tr>
                <td colSpan={7} className="muted">
                  Nothing is outstanding.
                </td>
              </tr>
            )}
            {d.rows.map((r: Json) => {
              const docs: Json[] = r.documents ?? [];
              const isOpen = open[r.contactId] ?? false;
              return (
                <Fragment key={r.contactId}>
                  <tr>
                    <td>
                      <span className="ageing-who">
                        {docs.length > 0 && (
                          <Button
                            allowReadOnly
                            small
                            variant="ghost"
                            aria-expanded={isOpen}
                            aria-label={`${isOpen ? 'Hide' : 'Show'} ${customers ? 'invoices' : 'bills'} for ${r.name}`}
                            onClick={() => setOpen((o) => ({ ...o, [r.contactId]: !isOpen }))}
                          >
                            <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size="sm" />
                          </Button>
                        )}
                        <Link
                          className="link"
                          href={withFrom(
                            `/accounting/${customers ? 'customers' : 'suppliers'}/${r.contactId}`,
                            from,
                            label,
                          )}
                        >
                          {r.name}
                        </Link>
                      </span>
                    </td>
                    {cols.map((c) => (
                      <td key={c} className="num-col">
                        {r[c] !== '0' ? <Money kobo={r[c]} /> : ''}
                      </td>
                    ))}
                  </tr>
                  {isOpen &&
                    docs.map((x) => (
                      <tr key={x.id} className="ageing-doc">
                        <td>
                          <Link className="link" href={withFrom(`${docPath}/${x.id}`, from, label)}>
                            {x.number}
                          </Link>{' '}
                          <span className="muted small">
                            due {showDate(x.due)} · {BUCKET_LABEL[x.bucket] ?? x.bucket}
                          </span>
                        </td>
                        {cols.map((c) => (
                          <td key={c} className="num-col muted">
                            {c === x.bucket || c === 'total' ? <Money kobo={x.outstanding} /> : ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                </Fragment>
              );
            })}
            <tr className="report-total">
              <td>Total</td>
              {cols.map((c) => (
                <td key={c} className="num-col">
                  <Money kobo={d.totals[c]} />
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Credit held (money received or credited and not yet applied):{' '}
        <Money kobo={d.totals.unappliedCredit} />. Net owing, which equals the control account in
        the books:{' '}
        <strong data-testid="ageing-net">
          <Money kobo={d.totals.net} />
        </strong>
        .
      </p>
    </>
  );
}

export function SalesByPerson({ d, from }: { d: Json; from: string }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const people: Json[] = d.people ?? [];
  const label = 'sales by sales person';
  return (
    <>
      <div className="stats">
        {(
          [
            [
              'Sales',
              d.totals.sales,
              `${d.totals.invoices} invoice${d.totals.invoices === 1 ? '' : 's'}, VAT excluded`,
            ],
            ['Collected', d.totals.collected, 'Receipts in the period'],
            ['Still owed', d.totals.outstanding, 'On invoices from the period'],
          ] as const
        ).map(([l, kobo, note]) => (
          <div key={l} className="card stat">
            <div className="top">
              <span className="label">{l}</span>
            </div>
            <div className="value money">
              <Money kobo={kobo} />
            </div>
            <span className="muted small">{note}</span>
          </div>
        ))}
      </div>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Sales by sales person">
        <table className="table">
          <caption className="visually-hidden">Sales by sales person</caption>
          <thead>
            <tr>
              <th>Sales person</th>
              <th className="num-col">Invoices</th>
              <th className="num-col">Sales</th>
              <th className="num-col">Collected</th>
              <th className="num-col">Still owed</th>
            </tr>
          </thead>
          <tbody>
            {people.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  No sales in this period.
                </td>
              </tr>
            )}
            {people.map((p) => {
              const key = p.salesPersonId ?? 'none';
              const isOpen = open[key] ?? false;
              const inv: Json[] = p.recentInvoices ?? [];
              return (
                <Fragment key={key}>
                  <tr>
                    <td>
                      <span className="ageing-who">
                        {inv.length > 0 && (
                          <Button
                            allowReadOnly
                            small
                            variant="ghost"
                            aria-expanded={isOpen}
                            aria-label={`${isOpen ? 'Hide' : 'Show'} invoices for ${p.name}`}
                            onClick={() => setOpen((o) => ({ ...o, [key]: !isOpen }))}
                          >
                            <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size="sm" />
                          </Button>
                        )}
                        {p.salesPersonId ? (
                          <>
                            <span
                              className="leader-rank"
                              aria-label={`Rank ${people.indexOf(p) + 1}`}
                            >
                              {people.indexOf(p) + 1}
                            </span>
                            <strong>{p.name}</strong>
                          </>
                        ) : (
                          <span className="muted">{p.name}</span>
                        )}
                      </span>
                    </td>
                    <td className="num-col">{p.invoices}</td>
                    <td className="num-col">
                      <Money kobo={p.sales} />
                    </td>
                    <td className="num-col">
                      <Money kobo={p.collected} />
                    </td>
                    <td className="num-col">
                      {p.outstanding !== '0' ? <Money kobo={p.outstanding} /> : ''}
                    </td>
                  </tr>
                  {isOpen &&
                    inv.map((x) => (
                      <tr key={x.id} className="ageing-doc">
                        <td colSpan={2}>
                          <Link
                            className="link"
                            href={withFrom(`/accounting/invoices/${x.id}`, from, label)}
                          >
                            {x.number}
                          </Link>{' '}
                          <span className="muted small">{showDate(x.date)} · </span>
                          <Link
                            className="link small"
                            href={withFrom(`/accounting/customers/${x.contactId}`, from, label)}
                          >
                            {x.contactName}
                          </Link>
                        </td>
                        <td className="num-col muted">
                          <Money kobo={x.net} />
                        </td>
                        <td />
                        <td className="num-col muted">
                          {x.outstanding !== '0' ? <Money kobo={x.outstanding} /> : ''}
                        </td>
                      </tr>
                    ))}
                </Fragment>
              );
            })}
            <tr className="report-total">
              <td>Total</td>
              <td className="num-col">{d.totals.invoices}</td>
              <td className="num-col">
                <Money kobo={d.totals.sales} />
              </td>
              <td className="num-col">
                <Money kobo={d.totals.collected} />
              </td>
              <td className="num-col">
                <Money kobo={d.totals.outstanding} />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Sales are invoices issued in the period, credited to the sales person named on the invoice
        (or on the quick sale). Collected is money received in the period on receipts that name the
        sales person. Name a sales person on each invoice to fill this report.
      </p>
    </>
  );
}

const sellerTable = (rows: Json[], label: string) => (
  <div className="table-wrap stack" tabIndex={0} role="region" aria-label={label}>
    <table className="table">
      <caption className="visually-hidden">{label}</caption>
      <thead>
        <tr>
          <th>Item</th>
          <th className="num-col">Quantity</th>
          <th className="num-col">Sales</th>
          <th className="num-col">Cost</th>
          <th className="num-col">Profit</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((x) => (
          <tr key={x.item}>
            <td>{x.item}</td>
            <td className="num-col">{milliText(x.quantityMilli)}</td>
            <td className="num-col">
              <Money kobo={x.sales} />
            </td>
            <td className="num-col">{x.costKnown ? <Money kobo={x.cost} /> : '—'}</td>
            <td className="num-col">{x.costKnown ? <Money kobo={x.profit} /> : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export function SalesAnalytics({ d }: { d: Json }) {
  const t = d.totals as Json;
  return (
    <>
      <div className="stats">
        {(
          [
            [
              'Total sales',
              t.sales,
              `${t.invoices} invoice${t.invoices === 1 ? '' : 's'}, VAT excluded`,
            ],
            ['Cost of what was sold', t.cost, 'From each item’s cost price'],
            ['Profit', t.grossProfit, 'Sales minus cost'],
          ] as const
        ).map(([label, kobo, note]) => (
          <div key={label} className="card stat">
            <div className="top">
              <span className="label">{label}</span>
            </div>
            <div className="value money">
              <Money kobo={kobo} />
            </div>
            <span className="muted small">{note}</span>
          </div>
        ))}
      </div>
      {BigInt(t.salesWithoutCost) > 0n && (
        <Alert tone="info">
          {formatNaira(t.salesWithoutCost)} of sales are on items with no cost price, so they add
          nothing to cost or profit. Set a cost price on the item to include them.
        </Alert>
      )}
      <h3>Best selling</h3>
      {d.best.length === 0 ? (
        <p className="muted">Nothing was sold in this period.</p>
      ) : (
        sellerTable(d.best, 'Best selling items')
      )}
      {d.worst.length > 0 && (
        <>
          <h3>Worst selling</h3>
          {sellerTable(d.worst, 'Worst selling items')}
        </>
      )}
      <p className="muted small">
        Ordered by quantity sold. Cancelled and draft invoices are left out; credit notes are not
        taken off.
      </p>
    </>
  );
}

const FlowGroup = ({
  title,
  lines,
  total,
  totalLabel,
  extra,
}: {
  title: string;
  lines: Array<{ code?: string; name: string; amount: string }>;
  total: string;
  totalLabel: string;
  extra?: React.ReactNode;
}) => (
  <>
    <h3 className="flow-title">{title}</h3>
    {extra}
    {lines.map((l) => (
      <FlowRow
        key={`${l.code ?? ''}${l.name}`}
        label={l.code ? `${l.code} ${l.name}` : l.name}
        kobo={l.amount}
      />
    ))}
    {lines.length === 0 && !extra && <p className="muted small">Nothing in this period.</p>}
    <div className="pl-key">
      <span>{totalLabel}</span>
      <span className="pl-big-sm">
        <FlowAmount kobo={total} />
      </span>
    </div>
  </>
);
const FlowAmount = ({ kobo }: { kobo: string }) =>
  BigInt(kobo) < 0n ? (
    <>
      (<Money kobo={(-BigInt(kobo)).toString()} />)
    </>
  ) : (
    <Money kobo={kobo} />
  );
const FlowRow = ({ label, kobo }: { label: string; kobo: string }) => (
  <div className="pl-row">
    <span>{label}</span>
    <span className="pl-amount">
      <FlowAmount kobo={kobo} />
    </span>
  </div>
);

export function CashFlow({ d }: { d: Json }) {
  const up = BigInt(d.netChange) >= 0n;
  return (
    <>
      <p className="muted small">
        <Badge tone="info">From the books</Badge> Net profit here is the accrual profit, whatever
        method your Profit and loss uses, so the statement always agrees with your balance sheet.
      </p>
      <section className="pl-statement" aria-label="Cash flow statement">
        <FlowGroup
          title="Operating activities"
          extra={
            <>
              <FlowRow label="Net profit" kobo={d.operating.netProfit} />
              {d.operating.depreciation.lines.map((l: Line) => (
                <FlowRow
                  key={l.code}
                  label={`Add back: depreciation (${l.name})`}
                  kobo={l.amount}
                />
              ))}
            </>
          }
          lines={d.operating.workingCapital.lines.map((l: Line) => ({
            ...l,
            name: `Change in ${l.name}`,
          }))}
          total={d.operating.total}
          totalLabel="Cash from operating activities"
        />
        <FlowGroup
          title="Investing activities"
          lines={d.investing.lines}
          total={d.investing.total}
          totalLabel="Cash from investing activities"
        />
        <FlowGroup
          title="Financing activities"
          lines={d.financing.lines}
          total={d.financing.total}
          totalLabel="Cash from financing activities"
        />
        <div className="pl-key">
          <span>Net change in cash</span>
          <span className={`pl-big ${up ? 'pl-gain' : 'pl-loss'}`} data-testid="net-change">
            <FlowAmount kobo={d.netChange} />
          </span>
        </div>
        <FlowRow label="Cash at the start" kobo={d.openingCash} />
        <div className="pl-key">
          <span>Cash at the end</span>
          <span className="pl-big" data-testid="closing-cash">
            <Money kobo={d.closingCash} />
          </span>
        </div>
      </section>
      {!d.reconciles && (
        <Alert tone="danger">
          The sections do not add up to the change in cash. Please contact support.
        </Alert>
      )}
      {d.cashAccounts.length > 0 && (
        <details className="pl-details">
          <summary>Cash and bank accounts</summary>
          <Wrap
            caption="Cash and bank accounts"
            head={['Code', 'Account', 'At the start', 'At the end']}
          >
            {d.cashAccounts.map((c: Json) => (
              <tr key={c.accountId}>
                <td>{c.code}</td>
                <td>{c.name}</td>
                <td className="num-col">
                  <Money kobo={c.opening} />
                </td>
                <td className="num-col">
                  <Money kobo={c.closing} />
                </td>
              </tr>
            ))}
          </Wrap>
        </details>
      )}
    </>
  );
}

export function GeneralLedger({ d, from }: { d: Json; from: string }) {
  const accounts: Json[] = d.accounts ?? [{ ...d.account, ...d, rows: d.rows }];
  return (
    <>
      {d.truncated && (
        <Alert tone="warning">
          Only the first 5,000 entries are shown. Choose a shorter period, or one account.
        </Alert>
      )}
      {accounts.length === 0 && <p className="muted">Nothing in this period.</p>}
      {accounts.map((a) => (
        <section key={a.id ?? a.code} aria-label={`${a.code} ${a.name}`} className="ledger-account">
          <h3 className="flow-title">
            {a.code} {a.name}
          </h3>
          <Wrap
            caption={`General ledger: ${a.code} ${a.name}`}
            head={['Date', 'Entry', 'Type', 'Memo', 'Debit', 'Credit', 'Balance']}
          >
            <tr className="muted">
              <td colSpan={6}>Balance brought forward</td>
              <td className="num-col">
                <Money kobo={a.openingBalance} />
              </td>
            </tr>
            {a.rows.map((r: Json, i: number) => (
              <tr key={`${r.entryNo}-${i}`}>
                <td>{showDate(r.date)}</td>
                <td>
                  {r.entryId ? (
                    <Link
                      className="link"
                      href={withFrom(
                        `/accounting/journal-entries/${r.entryId}`,
                        from,
                        'general ledger',
                      )}
                    >
                      {r.entryNo}
                    </Link>
                  ) : (
                    r.entryNo
                  )}
                </td>
                <td>{String(r.type).replace(/_/g, ' ')}</td>
                <td>
                  {(() => {
                    const href = sourceHref(r.type, r.sourceId);
                    return href ? (
                      <Link className="link" href={withFrom(href, from, 'general ledger')}>
                        {r.memo || 'Open document'}
                      </Link>
                    ) : (
                      r.memo
                    );
                  })()}
                </td>
                <td className="num-col">{r.debit !== '0' ? <Money kobo={r.debit} /> : ''}</td>
                <td className="num-col">{r.credit !== '0' ? <Money kobo={r.credit} /> : ''}</td>
                <td className="num-col">
                  <Money kobo={r.balance} />
                </td>
              </tr>
            ))}
            <tr className="report-total">
              <td colSpan={6}>Closing balance</td>
              <td className="num-col">
                <Money kobo={a.closingBalance} />
              </td>
            </tr>
          </Wrap>
        </section>
      ))}
    </>
  );
}
