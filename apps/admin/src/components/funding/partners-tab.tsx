'use client';
import {
  Button,
  Card,
  formatNaira,
  Modal,
  MoneyField,
  parseNairaToKobo,
  RowActions,
  SelectField,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useState } from 'react';
import { act } from '@/lib/api';
import {
  type AdminPartner,
  INSTITUTION_TYPE_LABELS,
  INSTITUTION_TYPES,
  type InstitutionType,
} from '@/lib/funding-admin';
import { type OnError, useFundingAction, usePartners } from './shared';

/** Partner financial institutions: add one, switch one on or off (ADM-07). */
export function PartnersTab({ onError }: { onError: OnError }) {
  const toast = useToast();
  const { busyId, run } = useFundingAction();
  const { partners, reload } = usePartners(onError);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [type, setType] = useState<InstitutionType>('non_interest_bank');
  const [min, setMin] = useState('100,000');
  const [max, setMax] = useState('50,000,000');
  const [email, setEmail] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const minKobo = parseNairaToKobo(min);
    const maxKobo = parseNairaToKobo(max);
    if (minKobo === null || maxKobo === null) {
      toast('Enter valid min/max amounts.', 'danger');
      return;
    }
    const ok = await run(
      'partner',
      () =>
        act('POST', '/admin/funding/partners', {
          name,
          code: code.toUpperCase(),
          institutionType: type,
          supportedStructures: ['murabahah', 'ijarah', 'qard_hasan'],
          minAmountKobo: minKobo.toString(),
          maxAmountKobo: maxKobo.toString(),
          contactEmail: email.trim() || undefined,
        }),
      { message: `Added partner ${name}` },
    );
    if (ok) {
      setOpen(false);
      setName('');
      setCode('');
      setEmail('');
      await reload();
    }
  };

  const toggle = (p: AdminPartner) =>
    run(
      p.id,
      () =>
        act('PATCH', `/admin/funding/partners/${p.id}`, {
          status: p.status === 'active' ? 'inactive' : 'active',
        }),
      { message: `${p.name} updated` },
    ).then(async (ok) => {
      if (ok) await reload();
    });

  return (
    <>
      <Card>
        <div className="card-head">
          <div>
            <h2>Partner Financial Institutions</h2>
            <p className="small muted">
              Participating non-interest banks, DFIs, and ethical finance partners.
            </p>
          </div>
          <Button onClick={() => setOpen(true)}>Add partner institution</Button>
        </div>

        {!partners ? (
          <Skeleton />
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Institution</th>
                  <th>Code</th>
                  <th>Type</th>
                  <th>Ticket range</th>
                  <th>Status</th>
                  <th className="num-col">Action</th>
                </tr>
              </thead>
              <tbody>
                {partners.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <strong>{p.name}</strong>
                      {p.contactEmail && <div className="small muted">{p.contactEmail}</div>}
                    </td>
                    <td className="num">{p.code}</td>
                    <td>{INSTITUTION_TYPE_LABELS[p.institutionType]}</td>
                    <td className="num">
                      {formatNaira(p.minAmountKobo)} – {formatNaira(p.maxAmountKobo)}
                    </td>
                    <td>
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="num-col">
                      <RowActions
                        title={p.name}
                        sub={p.code}
                        actions={[
                          {
                            label: p.status === 'active' ? 'Deactivate' : 'Activate',
                            danger: p.status === 'active',
                            onSelect: () => toggle(p),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Add Partner Institution">
        <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
          <div className="form-row">
            <TextField
              label="Institution name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <TextField
              label="Short code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. ALTBank"
            />
          </div>
          <SelectField
            label="Institution type"
            value={type}
            onChange={(e) => setType(e.target.value as InstitutionType)}
          >
            {INSTITUTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {INSTITUTION_TYPE_LABELS[t]}
              </option>
            ))}
          </SelectField>
          <div className="form-row">
            <MoneyField
              label="Minimum ticket"
              value={min}
              onChange={(e) => setMin(e.target.value)}
            />
            <MoneyField
              label="Maximum ticket"
              value={max}
              onChange={(e) => setMax(e.target.value)}
            />
          </div>
          <TextField
            label="Partner desk e-mail (optional)"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === 'partner'}>
              Add partner
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
