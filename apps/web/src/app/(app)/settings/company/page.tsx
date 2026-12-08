'use client';
import styles from './page.module.css';
import {
  Alert,
  Button,
  Card,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { AccountingMethodCard } from '@/components/accounting-method-card';
import { CostingMethodCard } from '@/components/costing-method-card';
import { SessionRulesCard } from '@/components/session-rules-card';
import { TwoFactorPolicyCard } from '@/components/two-factor-policy-card';
import { BusinessExportCard } from '@/components/business-export-card';
import { ApprovalSwitchCard } from '@/components/approval-switch-card';
import { LogoCard } from '@/components/logo-card';
import { OnlinePaymentsCard } from '@/components/online-payments-card';
import { api } from '@/lib/api';
import { BUSINESS_CATEGORIES, NG_STATES } from '@/lib/ng-states';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { CompanyProfile } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export default function CompanyPage() {
  const { can, reload, state } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<CompanyProfile>('/org/profile', undefined, {
    enabled: can('org:settings:read'),
  });
  const [f, setF] = useState({
    name: '',
    category: '',
    address: '',
    state: '',
    phone: '',
    email: '',
  });
  const [loaded, setLoaded] = useState(false);
  const s = useSubmit();
  useEffect(() => {
    if (q.data && !loaded) {
      setF({
        name: q.data.name,
        category: q.data.category ?? '',
        address: q.data.address ?? '',
        state: q.data.state ?? '',
        phone: q.data.phone ?? '',
        email: q.data.email ?? '',
      });
      setLoaded(true);
    }
  }, [q.data, loaded]);
  if (!can('org:settings:read'))
    return (
      <Alert tone="warning">
        You do not have permission to see company details. Ask the owner.
      </Alert>
    );
  const edit = can('org:settings:edit');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  const save = (e: FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/org/profile', {
        method: 'PATCH',
        body: {
          name: f.name.trim(),
          category: f.category.trim() || null,
          address: f.address.trim() || null,
          state: f.state || null,
          phone: f.phone.trim() || null,
          email: f.email.trim() || null,
        },
      });
      await qc.invalidateQueries();
      await reload(); // the top bar shows the business name
      toast('Company details saved');
    });
  };

  return (
    <>
      <PageHead
        title="Company"
        sub="Your business details, as customers see them on invoices, receipts and statements."
      />
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : (
        <>
          <Card title="Business details">
            <form onSubmit={save} noValidate>
              <div className="form-grid">
                <TextField
                  label="Business name"
                  value={f.name}
                  onChange={set('name')}
                  required
                  disabled={!edit}
                />
                <TextField
                  label="Kind of business"
                  list="business-kinds"
                  value={f.category}
                  onChange={set('category')}
                  disabled={!edit}
                  hint="Pick one or type your own."
                />
                <TextField
                  label="Address"
                  value={f.address}
                  onChange={set('address')}
                  disabled={!edit}
                />
                <SelectField label="State" value={f.state} onChange={set('state')} disabled={!edit}>
                  <option value="">Choose a state…</option>
                  {NG_STATES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </SelectField>
                <TextField
                  label="Phone"
                  type="tel"
                  value={f.phone}
                  onChange={set('phone')}
                  disabled={!edit}
                  hint="Any format: +234 803… and 0803… are the same number."
                />
                <TextField
                  label="Business e-mail"
                  type="email"
                  value={f.email}
                  onChange={set('email')}
                  disabled={!edit}
                />
              </div>
              <datalist id="business-kinds">
                {BUSINESS_CATEGORIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              {edit && (
                <div className="modal-actions">
                  <Button type="submit" loading={s.pending} disabled={f.name.trim().length < 2}>
                    Save changes
                  </Button>
                </div>
              )}
            </form>
          </Card>
          <section className={styles.group} aria-labelledby="getting-paid-heading">
            <h2 className="section-title" id="getting-paid-heading">
              Getting paid
            </h2>
            <div className="cols-2">
              <LogoCard hasLogo={q.data.hasLogo} canEdit={edit} />
              {can('accounting:invoice:read') && <OnlinePaymentsCard canEdit={edit} />}
            </div>
          </section>
          <section className={styles.group} aria-labelledby="books-controls-heading">
            <h2 className="section-title" id="books-controls-heading">
              Books and controls
            </h2>
            <AccountingMethodCard canEdit={edit} />
            <CostingMethodCard canEdit={edit} />
            <TwoFactorPolicyCard canEdit={edit} />
            <SessionRulesCard canEdit={edit} />
            {state.status === 'ready' && state.access?.role?.key === 'owner' && (
              <BusinessExportCard />
            )}
            {(can('accounting:invoice:approve') || can('accounting:bill:approve')) && (
              <div className="cols-2">
                {can('accounting:invoice:approve') && (
                  <ApprovalSwitchCard
                    docType="sales_invoice"
                    title="Approve sales invoices before they are issued"
                    description="Sales staff draft an invoice and submit it. An approver (an accountant or owner) approves it, rejects it with a reason, or asks for corrections. Once approved, it is issued to the customer and can be paid. Nothing is posted to your books before then."
                    canEdit={edit}
                    isOwner={can('org:user:approve')}
                  />
                )}
                {can('accounting:bill:approve') && (
                  <ApprovalSwitchCard
                    docType="bill"
                    title="Approve purchase invoices before they are posted"
                    description="The supplier's invoice is entered and attached, then submitted. An approver checks the supplier, amount, tax and documents, then approves it, rejects it, or asks for corrections. Once approved it is posted to your books and can be paid."
                    canEdit={edit}
                    isOwner={can('org:user:approve')}
                  />
                )}
              </div>
            )}
          </section>
          <Card title="Company foundation">
            <dl className="kv">
              <>
                <dt>Country</dt>
                <dd>{q.data.country === 'NG' ? 'Nigeria' : q.data.country}</dd>
              </>
              <>
                <dt>Currency</dt>
                <dd>{q.data.baseCurrency}</dd>
              </>
              <>
                <dt>Financial year starts</dt>
                <dd>{MONTHS[q.data.fiscalYearStartMonth - 1]}</dd>
              </>
            </dl>
            <p className="muted small" style={{ margin: 0 }}>
              These three are fixed once books have started, because every report depends on them.
            </p>
          </Card>
        </>
      )}
    </>
  );
}
