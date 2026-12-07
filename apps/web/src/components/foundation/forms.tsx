'use client';

import {
  Alert,
  Button,
  formatNaira,
  Modal,
  MoneyField,
  parseNairaToKobo,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import {
  BENEFICIARY_CATEGORIES,
  ISLAMIC_FUND_TYPES,
  ISLAMIC_PAYMENT_METHODS,
  type BeneficiaryCategory,
  type IslamicFundType,
} from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import {
  categoryLabel,
  fundTypeLabel,
  isAsnaf,
  methodLabel,
  today,
  type BeneficiaryRow,
  type FundsData,
  type ProgrammeLite,
} from '@/lib/foundation';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

/** Runs a save, reports the outcome, and refreshes every list on screen. */
function useSave() {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      await qc.invalidateQueries();
      toast(ok, 'success');
      return true;
    } catch (err) {
      toast((err as Error).message, 'danger');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function Actions({
  onCancel,
  busy,
  label,
}: {
  onCancel: () => void;
  busy: boolean;
  label: string;
}) {
  return (
    <div className="actions" style={{ justifyContent: 'flex-end' }}>
      <Button type="button" variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" loading={busy}>
        {label}
      </Button>
    </div>
  );
}

const formStyle = { display: 'grid', gap: 12 } as const;

// ---------------------------------------------------------------- Record a donation

export function DonationModal({
  open,
  onClose,
  fundType,
  donorId,
}: {
  open: boolean;
  onClose: () => void;
  /** offer only funds of this type (e.g. 'zakah' from the Zakah fund screen) */
  fundType?: IslamicFundType;
  donorId?: string;
}) {
  const toast = useToast();
  const q = useApi<FundsData>('/islamic/funds', undefined, { enabled: open });
  const funds = useMemo(
    () => (q.data?.funds ?? []).filter((f) => !fundType || f.fund_type === fundType),
    [q.data, fundType],
  );
  const [fund, setFund] = useState('');
  const [donor, setDonor] = useState('');
  const [appeal, setAppeal] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState<string>('bank_transfer');
  const [notes, setNotes] = useState('');
  const { busy, run } = useSave();

  useEffect(() => {
    if (!open) return;
    setFund((f) => (funds.some((x) => x.id === f) ? f : (funds[0]?.id ?? '')));
    setDonor(donorId ?? '');
  }, [open, funds, donorId]);

  const appeals = (q.data?.campaigns ?? []).filter(
    (c) => c.fund_id === fund && c.status === 'active',
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(amount);
    if (!kobo || kobo <= 0n) {
      toast('Enter the amount received.', 'danger');
      return;
    }
    let receiptId = '';
    const ok = await run(async () => {
      const r = await api<{ id: string; receiptNo: string }>('/islamic/donations', {
        method: 'POST',
        body: {
          fundId: fund,
          donorId: donor || undefined,
          campaignId: appeal || undefined,
          amountKobo: kobo.toString(),
          donationDate: date,
          method,
          notes: notes.trim() || undefined,
        },
      });
      receiptId = r.receiptNo;
    }, 'Donation recorded');
    if (ok) {
      if (receiptId) toast(`Receipt ${receiptId} is ready to download from the list.`);
      setAmount('');
      setNotes('');
      setAppeal('');
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={fundType === 'zakah' ? 'Record Zakah received' : 'Record a donation'}
      sub="The donation is added to the fund and, unless given in kind, posted to the books."
    >
      {q.data && funds.length === 0 ? (
        <Alert tone="warning">
          There is no {fundType ? fundTypeLabel(fundType) : ''} fund yet. Create one first, or use
          “Set up standard funds” on the dashboard.
        </Alert>
      ) : (
        <form onSubmit={submit} style={formStyle}>
          <SelectField label="Fund" required value={fund} onChange={(e) => setFund(e.target.value)}>
            {funds.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name} ({fundTypeLabel(f.fund_type)})
              </option>
            ))}
          </SelectField>
          <SelectField label="Donor" value={donor} onChange={(e) => setDonor(e.target.value)}>
            <option value="">General or walk-in donor</option>
            {(q.data?.donors ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </SelectField>
          {appeals.length > 0 && (
            <SelectField label="Appeal" value={appeal} onChange={(e) => setAppeal(e.target.value)}>
              <option value="">Not for a particular appeal</option>
              {appeals.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
          )}
          <div className="form-row">
            <MoneyField
              label="Amount"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <TextField
              label="Date received"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <SelectField
            label="How it was given"
            value={method}
            onChange={(e) => setMethod(e.target.value)}
          >
            {ISLAMIC_PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {methodLabel(m)}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Notes (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <Actions onCancel={onClose} busy={busy} label="Record donation" />
        </form>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- Donor (new or edit)

export interface DonorDraft {
  id?: string;
  donor_type: string;
  name: string;
  email: string | null;
  phone: string | null;
  anonymous: boolean;
}

export function DonorModal({
  open,
  onClose,
  donor,
}: {
  open: boolean;
  onClose: () => void;
  donor?: DonorDraft;
}) {
  const [type, setType] = useState('individual');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [anon, setAnon] = useState(false);
  const { busy, run } = useSave();

  useEffect(() => {
    if (!open) return;
    setType(donor?.donor_type ?? 'individual');
    setName(donor?.name ?? '');
    setEmail(donor?.email ?? '');
    setPhone(donor?.phone ?? '');
    setAnon(donor?.anonymous ?? false);
  }, [open, donor]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = donor?.id
      ? await run(
          () =>
            api(`/foundation/donors/${donor.id}`, {
              method: 'PATCH',
              body: {
                donorType: type,
                name,
                email: email.trim() || null,
                phone: phone.trim() || null,
                anonymous: anon,
              },
            }),
          'Donor updated',
        )
      : await run(
          () =>
            api('/islamic/donors', {
              method: 'POST',
              body: {
                donorType: type,
                name,
                email: email.trim() || undefined,
                phone: phone.trim() || undefined,
                anonymous: anon,
              },
            }),
          'Donor added',
        );
    if (ok) onClose();
  };

  return (
    <Modal open={open} onClose={onClose} title={donor?.id ? 'Edit donor' : 'Add a donor'}>
      <form onSubmit={submit} style={formStyle}>
        <SelectField label="Donor type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="individual">Individual</option>
          <option value="organisation">Organisation</option>
        </SelectField>
        <TextField label="Name" required value={name} onChange={(e) => setName(e.target.value)} />
        <div className="form-row">
          <TextField
            label="Email (optional)"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <TextField
            label="Phone (optional)"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <label className="check">
          <input type="checkbox" checked={anon} onChange={(e) => setAnon(e.target.checked)} />
          <span>
            Keep this donor anonymous (only people who manage funds or export donations see the
            name)
          </span>
        </label>
        <Actions onCancel={onClose} busy={busy} label={donor?.id ? 'Save changes' : 'Add donor'} />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Beneficiary (new or edit)

export interface BeneficiaryDraft {
  id?: string;
  name: string;
  category: BeneficiaryCategory;
  phone: string | null;
  household_size: number | null;
  address: string | null;
  notes?: string | null;
}

export function BeneficiaryModal({
  open,
  onClose,
  beneficiary,
}: {
  open: boolean;
  onClose: () => void;
  beneficiary?: BeneficiaryDraft;
}) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<BeneficiaryCategory>('faqir');
  const [phone, setPhone] = useState('');
  const [household, setHousehold] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const { busy, run } = useSave();

  useEffect(() => {
    if (!open) return;
    setName(beneficiary?.name ?? '');
    setCategory(beneficiary?.category ?? 'faqir');
    setPhone(beneficiary?.phone ?? '');
    setHousehold(beneficiary?.household_size ? String(beneficiary.household_size) : '');
    setAddress(beneficiary?.address ?? '');
    setNotes(beneficiary?.notes ?? '');
  }, [open, beneficiary]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const size = household.trim() ? Number(household) : undefined;
    const ok = beneficiary?.id
      ? await run(
          () =>
            api(`/foundation/beneficiaries/${beneficiary.id}`, {
              method: 'PATCH',
              body: {
                name,
                category,
                phone: phone.trim() || null,
                householdSize: size ?? null,
                address: address.trim() || null,
                notes: notes.trim() || null,
              },
            }),
          'Beneficiary updated',
        )
      : await run(
          () =>
            api('/islamic/beneficiaries', {
              method: 'POST',
              body: {
                name,
                category,
                phone: phone.trim() || undefined,
                householdSize: size,
                address: address.trim() || undefined,
                notes: notes.trim() || undefined,
              },
            }),
          'Beneficiary registered',
        );
    if (ok) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={beneficiary?.id ? 'Edit beneficiary' : 'Register a beneficiary'}
    >
      <form onSubmit={submit} style={formStyle}>
        <TextField
          label="Name (person, household or group)"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <SelectField
          label="Category"
          hint="Zakah can only be paid to the first eight categories (the asnaf)."
          value={category}
          onChange={(e) => setCategory(e.target.value as BeneficiaryCategory)}
        >
          {BENEFICIARY_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {categoryLabel(c)}
            </option>
          ))}
        </SelectField>
        <div className="form-row">
          <TextField
            label="Phone (optional)"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <TextField
            label="Household size (optional)"
            type="number"
            min={1}
            max={50}
            value={household}
            onChange={(e) => setHousehold(e.target.value)}
          />
        </div>
        <TextField
          label="Address (optional)"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <TextAreaField
          label="Notes (optional)"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Circumstances, verification done, referral source"
        />
        <Actions
          onCancel={onClose}
          busy={busy}
          label={beneficiary?.id ? 'Save changes' : 'Register beneficiary'}
        />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- Request a disbursement

export function DisbursementModal({
  open,
  onClose,
  fundType,
  beneficiaryId,
}: {
  open: boolean;
  onClose: () => void;
  fundType?: IslamicFundType;
  beneficiaryId?: string;
}) {
  const toast = useToast();
  const { can, hasModule } = useSession();
  const fq = useApi<FundsData>('/islamic/funds', undefined, { enabled: open });
  const bq = useApi<{ beneficiaries: BeneficiaryRow[] }>('/foundation/beneficiaries', undefined, {
    enabled: open,
  });
  const pq = useApi<{ projects: ProgrammeLite[] }>(
    '/projects',
    { limit: 200 },
    { enabled: open && hasModule('projects') && can('projects:project:read') },
  );
  // Waqf capital is never paid out; its returns are distributed from the Waqf asset register
  const funds = useMemo(
    () =>
      (fq.data?.funds ?? []).filter(
        (f) => f.fund_type !== 'waqf' && (!fundType || f.fund_type === fundType),
      ),
    [fq.data, fundType],
  );
  const [fund, setFund] = useState('');
  const [ben, setBen] = useState('');
  const [prog, setProg] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState<string>('bank_transfer');
  const [purpose, setPurpose] = useState('');
  const { busy, run } = useSave();

  const chosenFund = funds.find((f) => f.id === fund);
  const zakah = chosenFund?.fund_type === 'zakah';
  const eligible = (bq.data?.beneficiaries ?? []).filter(
    (b) => b.status === 'active' && (!zakah || isAsnaf(b.category)),
  );
  const openProgrammes = (pq.data?.projects ?? []).filter(
    (p) => p.status !== 'completed' && p.status !== 'cancelled',
  );

  useEffect(() => {
    if (!open) return;
    setFund((f) => (funds.some((x) => x.id === f) ? f : (funds[0]?.id ?? '')));
  }, [open, funds]);
  useEffect(() => {
    if (!open) return;
    setBen((b) => {
      if (beneficiaryId && eligible.some((x) => x.id === beneficiaryId)) return beneficiaryId;
      return eligible.some((x) => x.id === b) ? b : (eligible[0]?.id ?? '');
    });
    // re-pick when the fund (and so who is eligible) or the beneficiary list changes
  }, [open, fund, bq.data, beneficiaryId]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(amount);
    if (!kobo || kobo <= 0n) {
      toast('Enter the amount to pay.', 'danger');
      return;
    }
    const ok = await run(
      () =>
        api('/islamic/disbursements', {
          method: 'POST',
          body: {
            fundId: fund,
            beneficiaryId: ben,
            projectId: prog || undefined,
            amountKobo: kobo.toString(),
            purpose,
            disbursementDate: date,
            method,
          },
        }),
      'Sent for approval. Someone other than you approves it before it is paid.',
    );
    if (ok) {
      setAmount('');
      setPurpose('');
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={fundType === 'zakah' ? 'Request a Zakah distribution' : 'Request a disbursement'}
      sub="A second person approves each payment before it is made."
    >
      <form onSubmit={submit} style={formStyle}>
        <SelectField
          label="From fund"
          required
          value={fund}
          onChange={(e) => setFund(e.target.value)}
        >
          {funds.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}: {formatNaira(f.current_balance_kobo)} available
            </option>
          ))}
        </SelectField>
        {zakah && (
          <Alert tone="info">
            Zakah goes only to the eight eligible categories (asnaf). Beneficiaries registered for
            general welfare are not listed.
          </Alert>
        )}
        <SelectField
          label="Beneficiary"
          required
          value={ben}
          onChange={(e) => setBen(e.target.value)}
        >
          {eligible.length === 0 && <option value="">No eligible beneficiary registered</option>}
          {eligible.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({categoryLabel(b.category).replace(/ \(.*\)$/, '')})
            </option>
          ))}
        </SelectField>
        {openProgrammes.length > 0 && (
          <SelectField
            label="Programme (optional)"
            hint="Linking a programme counts the payment against money allocated to it."
            value={prog}
            onChange={(e) => setProg(e.target.value)}
          >
            <option value="">Not for a particular programme</option>
            {openProgrammes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectField>
        )}
        <div className="form-row">
          <MoneyField
            label="Amount"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <TextField
            label="Date"
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <SelectField
          label="How it will be paid"
          value={method}
          onChange={(e) => setMethod(e.target.value)}
        >
          {ISLAMIC_PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {methodLabel(m)}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Purpose"
          required
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          placeholder="e.g. School fees, food pack, rent support"
        />
        <Actions onCancel={onClose} busy={busy || !ben} label="Send for approval" />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- New fund

export function FundModal({
  open,
  onClose,
  fundType,
}: {
  open: boolean;
  onClose: () => void;
  fundType?: IslamicFundType;
}) {
  const [type, setType] = useState<IslamicFundType>(fundType ?? 'sadaqah');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [restricted, setRestricted] = useState(true);
  const { busy, run } = useSave();

  useEffect(() => {
    if (open) setType(fundType ?? 'sadaqah');
  }, [open, fundType]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(
      () =>
        api('/islamic/funds', {
          method: 'POST',
          body: {
            code: code.trim().toUpperCase(),
            name,
            fundType: type,
            purpose,
            restricted,
            openingBalanceKobo: '0',
          },
        }),
      'Fund created',
    );
    if (ok) {
      setCode('');
      setName('');
      setPurpose('');
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`New ${fundType ? fundTypeLabel(fundType) : ''} fund`.replace('  ', ' ')}
    >
      <form onSubmit={submit} style={formStyle}>
        <div className="form-row">
          <TextField
            label="Code"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="ZAKAH-2"
            hint="Capital letters, numbers, - and _"
          />
          {!fundType && (
            <SelectField
              label="Fund type"
              value={type}
              onChange={(e) => setType(e.target.value as IslamicFundType)}
            >
              {ISLAMIC_FUND_TYPES.map((t) => (
                <option key={t} value={t}>
                  {fundTypeLabel(t)}
                </option>
              ))}
            </SelectField>
          )}
        </div>
        <TextField
          label="Fund name"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <TextField
          label="Purpose"
          required
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={restricted}
            onChange={(e) => setRestricted(e.target.checked)}
          />
          <span>Restricted fund (may only be spent on its stated purpose)</span>
        </label>
        <Actions onCancel={onClose} busy={busy} label="Create fund" />
      </form>
    </Modal>
  );
}
