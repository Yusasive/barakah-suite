'use client';
import {
  Button,
  Modal,
  MoneyField,
  parseNairaToKobo,
  SelectField,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { act, ApiError, get } from '@/lib/api';
import {
  type AdminApplication,
  type AdminPartner,
  type CompanyOption,
  FACILITY_STRUCTURE_LABELS,
  FACILITY_STRUCTURES,
  type FacilityStructure,
  today,
} from '@/lib/funding-admin';

/** Every Funding tab reports a load failure to the page the same way. */
export type OnError = (message: string | null) => void;
export const loadError = (e: unknown) => {
  const err = e as ApiError;
  return err.status === 403 ? 'Your role cannot access the Funding console.' : err.message;
};

/**
 * One action at a time per tab: which row is busy, and a runner that shows the outcome. Returns true when the action
 * worked, so a modal knows to close.
 */
export function useFundingAction() {
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const run = useCallback(
    async (
      id: string,
      fn: () => Promise<unknown>,
      success?: { message: string; tone?: 'success' | 'info' | 'danger' },
    ) => {
      setBusyId(id);
      try {
        await fn();
        if (success) toast(success.message, success.tone ?? 'success');
        return true;
      } catch (e) {
        toast((e as Error).message, 'danger');
        return false;
      } finally {
        setBusyId(null);
      }
    },
    [toast],
  );
  return { busyId, run };
}

/** Partner institutions, for the tabs that pick one. */
export function usePartners(onError: OnError) {
  const [partners, setPartners] = useState<AdminPartner[] | null>(null);
  const load = useCallback(async () => {
    try {
      setPartners((await get<{ partners: AdminPartner[] }>('/admin/funding/partners')).partners);
    } catch (e) {
      onError(loadError(e));
    }
  }, [onError]);
  useEffect(() => {
    void load();
  }, [load]);
  return { partners, reload: load };
}

/** Companies to choose from when recording something by hand. A role that cannot list them gets an empty list. */
export function useCompanies() {
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  useEffect(() => {
    get<{ companies: CompanyOption[] }>('/admin/companies?limit=100')
      .then((r) => setCompanies(r.companies))
      .catch(() => setCompanies([]));
  }, []);
  return companies;
}

/**
 * Records a facility: either disbursing an approved application, or a facility a partner verified directly (no
 * application). Used by the disbursements and facilities tabs.
 */
export function FacilityModal({
  open,
  application,
  partners,
  companies,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** set to disburse this application; null records a partner facility */
  application: AdminApplication | null;
  partners: AdminPartner[];
  companies: CompanyOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const { busyId, run } = useFundingAction();
  const [tenantId, setTenantId] = useState('');
  const [ref, setRef] = useState('');
  const [partnerId, setPartnerId] = useState('');
  const [structure, setStructure] = useState<FacilityStructure>('murabahah');
  const [principal, setPrincipal] = useState('');
  const [markup, setMarkup] = useState('0');
  const [tenure, setTenure] = useState('6');
  const [disbursedAt, setDisbursedAt] = useState(today());
  const [firstDue, setFirstDue] = useState(today());

  // start each opening from the application, or from a blank facility
  useEffect(() => {
    if (!open) return;
    if (application) {
      setRef(`FAC-${application.applicationNo.replace(/^FIN-/, '')}`);
      setPartnerId(application.partnerId || partners[0]?.id || '');
      setStructure(application.facilityStructure);
      setPrincipal((BigInt(application.requestedAmountKobo) / 100n).toString());
      setTenure(String(application.preferredTenureMonths));
    } else {
      setTenantId(companies[0]?.id ?? '');
      setRef(`FAC-${Date.now().toString().slice(-6)}`);
      setPartnerId(partners[0]?.id ?? '');
      setStructure('murabahah');
      setPrincipal('');
      setTenure('6');
    }
    setMarkup('0');
    setDisbursedAt(today());
    setFirstDue(today());
    // only when it opens: later changes to the lists must not wipe what was typed
  }, [open, application]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const principalKobo = parseNairaToKobo(principal);
    const markupKobo = parseNairaToKobo(markup || '0');
    if (!principalKobo || principalKobo <= 0n || markupKobo === null || markupKobo < 0n) {
      toast('Enter valid principal and markup amounts.', 'danger');
      return;
    }
    const body = {
      facilityRef: ref,
      partnerId,
      facilityStructure: structure,
      principalAmountKobo: principalKobo.toString(),
      markupAmountKobo: markupKobo.toString(),
      tenureMonths: Number.parseInt(tenure, 10),
      disbursedAt,
      firstDueDate: firstDue,
    };
    const ok = await run(
      'disburse',
      () =>
        application
          ? act('POST', `/admin/funding/applications/${application.id}/disburse`, body)
          : act('POST', '/admin/funding/facilities', { tenantId, ...body }),
      { message: application ? `Disbursed facility ${ref}` : `Recorded partner facility ${ref}` },
    );
    if (ok) {
      onClose();
      onSaved();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        application
          ? `Disburse Facility · ${application.applicationNo}`
          : 'Record Partner-Verified Facility'
      }
    >
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
        {!application && (
          <SelectField
            label="Company"
            value={tenantId}
            onChange={(e) => setTenantId(e.target.value)}
            required
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
        )}
        <div className="form-row">
          <TextField
            label="Facility reference"
            required
            value={ref}
            onChange={(e) => setRef(e.target.value)}
          />
          <SelectField
            label="Partner institution"
            required
            value={partnerId}
            onChange={(e) => setPartnerId(e.target.value)}
          >
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="form-row">
          <SelectField
            label="Shari’ah structure"
            value={structure}
            onChange={(e) => setStructure(e.target.value as FacilityStructure)}
          >
            {FACILITY_STRUCTURES.map((s) => (
              <option key={s} value={s}>
                {FACILITY_STRUCTURE_LABELS[s]}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Tenure (months)"
            type="number"
            min={1}
            max={120}
            required
            value={tenure}
            onChange={(e) => setTenure(e.target.value)}
          />
        </div>
        <div className="form-row">
          <MoneyField
            label="Principal amount"
            required
            value={principal}
            onChange={(e) => setPrincipal(e.target.value)}
          />
          <MoneyField
            label="Markup / return (0 for Qard Hasan)"
            value={markup}
            onChange={(e) => setMarkup(e.target.value)}
          />
        </div>
        <div className="form-row">
          <TextField
            label="Disbursement date"
            type="date"
            required
            value={disbursedAt}
            onChange={(e) => setDisbursedAt(e.target.value)}
          />
          <TextField
            label="First instalment due date"
            type="date"
            required
            value={firstDue}
            onChange={(e) => setFirstDue(e.target.value)}
          />
        </div>
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busyId === 'disburse'}>
            Save facility &amp; schedule
          </Button>
        </div>
      </form>
    </Modal>
  );
}
