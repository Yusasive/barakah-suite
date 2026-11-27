'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  Money,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import type { Employee } from '@/lib/hr-types';
import { lagosToday, showDate } from '@/lib/invoice-form';
import type { SalaryAssignment, SalaryComponent, SalaryStructure } from '@/lib/payroll-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

export default function PayrollStructuresPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const canCreate = can('payroll:setup:create');
  const canEdit = can('payroll:setup:edit');

  // Component modal
  const [compOpen, setCompOpen] = useState(false);
  const [editingComp, setEditingComp] = useState<SalaryComponent | null>(null);
  const [compCode, setCompCode] = useState('');
  const [compName, setCompName] = useState('');
  const [compKind, setCompKind] = useState<'earning' | 'deduction'>('earning');
  const [compCalc, setCompCalc] = useState<'fixed' | 'percent' | 'formula'>('fixed');
  const [compAmt, setCompAmt] = useState('');
  const [compPct, setCompPct] = useState('10');
  const [compFormula, setCompFormula] = useState('');
  const [compTaxable, setCompTaxable] = useState(true);
  const [compPensionable, setCompPensionable] = useState(false);

  // Structure modal
  const [structOpen, setStructOpen] = useState(false);
  const [editingStruct, setEditingStruct] = useState<SalaryStructure | null>(null);
  const [structName, setStructName] = useState('');
  const [structDesc, setStructDesc] = useState('');
  const [selectedCompIds, setSelectedCompIds] = useState<string[]>([]);

  // Assignment modal
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignEmpId, setAssignEmpId] = useState('');
  const [assignStructId, setAssignStructId] = useState('');
  const [assignBase, setAssignBase] = useState('');
  const [assignFrom, setAssignFrom] = useState(lagosToday());

  const compsQ = useApi<{ components: SalaryComponent[] }>('/payroll/components');
  const structsQ = useApi<{ structures: SalaryStructure[] }>('/payroll/structures');
  const assignsQ = useApi<{ assignments: SalaryAssignment[] }>('/payroll/assignments');
  const empsQ = useApi<{ employees: Employee[] }>('/hr/employees', {
    status: 'active',
    limit: 200,
  });

  const components = compsQ.data?.components ?? [];
  const structures = structsQ.data?.structures ?? [];
  const assignments = assignsQ.data?.assignments ?? [];

  const toggleComp = (id: string) =>
    setSelectedCompIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

  const openEditComp = (c: SalaryComponent) => {
    setEditingComp(c);
    setCompCode(c.code);
    setCompName(c.name);
    setCompKind(c.kind);
    setCompCalc(c.calcType);
    setCompAmt(BigInt(c.defaultAmount) > 0n ? (Number(c.defaultAmount) / 100).toFixed(2) : '');
    setCompPct((c.percentBps / 100).toString());
    setCompFormula(c.formula ?? '');
    setCompTaxable(c.isTaxable);
    setCompPensionable(c.isPensionable);
    setCompOpen(true);
  };

  const openEditStruct = (st: SalaryStructure) => {
    setEditingStruct(st);
    setStructName(st.name);
    setStructDesc(st.description ?? '');
    setSelectedCompIds(st.lines.map((l) => l.componentId));
    setStructOpen(true);
  };

  const saveComp = (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      code: compCode.trim().toUpperCase(),
      name: compName.trim(),
      kind: compKind,
      calcType: compCalc,
      defaultAmount: compCalc === 'fixed' ? (parseNairaToKobo(compAmt) ?? 0n).toString() : '0',
      percentBps: compCalc === 'percent' ? Math.round(Number(compPct) * 100) : 0,
      formula: compCalc === 'formula' ? compFormula.trim() : null,
      isTaxable: compTaxable,
      isPensionable: compPensionable,
    };
    void s.run(async () => {
      if (editingComp) {
        await api(`/payroll/components/${editingComp.id}`, { method: 'PATCH', body });
        toast('Salary component updated');
      } else {
        await api('/payroll/components', { method: 'POST', body });
        toast('Salary component added');
      }
      setCompOpen(false);
      setEditingComp(null);
      setCompCode('');
      setCompName('');
      setCompAmt('');
      setCompFormula('');
      await qc.invalidateQueries();
    });
  };

  const saveStruct = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedCompIds.length === 0) {
      s.fail('Select at least one salary component for this structure.');
      return;
    }
    const body = {
      name: structName.trim(),
      description: structDesc.trim() || null,
      lines: selectedCompIds.map((componentId, idx) => ({ componentId, sortOrder: idx })),
    };
    void s.run(async () => {
      if (editingStruct) {
        await api(`/payroll/structures/${editingStruct.id}`, { method: 'PATCH', body });
        toast('Salary structure updated');
      } else {
        await api('/payroll/structures', { method: 'POST', body });
        toast('Salary structure created');
      }
      setStructOpen(false);
      setEditingStruct(null);
      setStructName('');
      setStructDesc('');
      setSelectedCompIds([]);
      await qc.invalidateQueries();
    });
  };

  const saveAssign = (e: React.FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(assignBase);
    if (!kobo || kobo <= 0n) {
      s.fail('Enter a valid monthly basic salary greater than 0.');
      return;
    }
    void s.run(async () => {
      await api('/payroll/assignments', {
        method: 'POST',
        body: {
          employeeId: assignEmpId,
          structureId: assignStructId,
          baseSalary: kobo.toString(),
          effectiveFrom: assignFrom,
        },
      });
      toast('Salary assigned to employee');
      setAssignOpen(false);
      setAssignEmpId('');
      setAssignBase('');
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title="Salaries & structures"
        sub="Define earnings and deductions (fixed, percentage, or formula), group them into salary structures, and assign them to employees with effective dates."
      />

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <Card>
        <div className="card-head">
          <div>
            <h2>Employee salary assignments ({assignments.length})</h2>
            <p className="muted">Effective-dated assignments drive each payroll run.</p>
          </div>
          {canCreate && (
            <Button onClick={() => setAssignOpen(true)}>
              <Icon name="plus" size="sm" /> Assign salary
            </Button>
          )}
        </div>
        {assignsQ.isPending ? (
          <Skeleton lines={4} />
        ) : assignments.length === 0 ? (
          <EmptyState icon="users" title="No salaries assigned yet">
            Create a salary structure below, then assign it to each employee with their monthly
            basic salary.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Structure</th>
                  <th className="num-col">Base salary</th>
                  <th>Effective from</th>
                  <th>Effective to</th>
                </tr>
              </thead>
              <tbody>
                {assignments.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.employeeName}</strong>
                      <div className="muted">{a.staffNo}</div>
                    </td>
                    <td>{a.structureName}</td>
                    <td className="num-col">
                      <Money kobo={a.baseSalary} />
                    </td>
                    <td>{showDate(a.effectiveFrom)}</td>
                    <td>{a.effectiveTo ? showDate(a.effectiveTo) : 'Current'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <div>
            <h2>Salary structures ({structures.length})</h2>
            <p className="muted">Editing a structure never alters finished payroll runs.</p>
          </div>
          {canCreate && (
            <Button
              variant="secondary"
              onClick={() => {
                setSelectedCompIds(
                  components
                    .filter((c) => ['BASIC', 'HOUSING', 'TRANSPORT'].includes(c.code))
                    .map((c) => c.id),
                );
                setStructOpen(true);
              }}
            >
              <Icon name="plus" size="sm" /> New structure
            </Button>
          )}
        </div>
        {structsQ.isPending ? (
          <Skeleton lines={3} />
        ) : structures.length === 0 ? (
          <EmptyState icon="clipboard-list" title="No salary structures yet">
            Group your salary components (e.g. Basic + Housing + Transport) into a reusable
            structure.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Components</th>
                  <th>Description</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {structures.map((st) => (
                  <tr key={st.id}>
                    <td>
                      <strong>{st.name}</strong>
                    </td>
                    <td>{st.lines.map((l) => l.code).join(', ')}</td>
                    <td>{st.description ?? '—'}</td>
                    <td className="num-col">
                      {canEdit && (
                        <Button small variant="ghost" onClick={() => openEditStruct(st)}>
                          Edit
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <div>
            <h2>Salary components ({components.length})</h2>
            <p className="muted">
              Earnings and deductions. Formulas support named variables like{' '}
              <code>basic * 0.10</code> or <code>min(basic * 0.15, 5000000)</code>.
            </p>
          </div>
          {canCreate && (
            <Button variant="secondary" onClick={() => setCompOpen(true)}>
              <Icon name="plus" size="sm" /> New component
            </Button>
          )}
        </div>
        {compsQ.isPending ? (
          <Skeleton lines={4} />
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Kind</th>
                  <th>Calculation</th>
                  <th>Flags</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {components.map((c) => (
                  <tr key={c.id}>
                    <td className="mono">{c.code}</td>
                    <td>{c.name}</td>
                    <td>
                      <Badge tone={c.kind === 'earning' ? 'success' : 'warning'}>{c.kind}</Badge>
                    </td>
                    <td>
                      {c.calcType === 'fixed' ? (
                        <Money kobo={c.defaultAmount} />
                      ) : c.calcType === 'percent' ? (
                        `${(c.percentBps / 100).toFixed(2)}% of ${c.percentBase}`
                      ) : (
                        <code>{c.formula}</code>
                      )}
                    </td>
                    <td>
                      {c.isTaxable && <Badge tone="neutral">Taxable</Badge>}{' '}
                      {c.isPensionable && <Badge tone="info">Pensionable</Badge>}
                    </td>
                    <td className="num-col">
                      {canEdit && (
                        <Button small variant="ghost" onClick={() => openEditComp(c)}>
                          Edit
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={compOpen}
        onClose={() => {
          setCompOpen(false);
          setEditingComp(null);
        }}
        title={editingComp ? 'Edit salary component' : 'New salary component'}
        error={s.message}
      >
        <form onSubmit={saveComp}>
          <div className="form-grid">
            <TextField
              label="Code"
              value={compCode}
              onChange={(e) => setCompCode(e.target.value)}
              placeholder="e.g. WARDROBE"
              required
            />
            <TextField
              label="Name"
              value={compName}
              onChange={(e) => setCompName(e.target.value)}
              placeholder="e.g. Wardrobe Allowance"
              required
            />
            <SelectField
              label="Kind"
              value={compKind}
              onChange={(e) => setCompKind(e.target.value as 'earning' | 'deduction')}
            >
              <option value="earning">Earning</option>
              <option value="deduction">Deduction</option>
            </SelectField>
            <SelectField
              label="Calculation"
              value={compCalc}
              onChange={(e) => setCompCalc(e.target.value as 'fixed' | 'percent' | 'formula')}
            >
              <option value="fixed">Fixed amount (NGN)</option>
              <option value="percent">Percentage of Basic</option>
              <option value="formula">Formula expression</option>
            </SelectField>
            {compCalc === 'fixed' && (
              <TextField
                label="Default amount (NGN)"
                value={compAmt}
                onChange={(e) => setCompAmt(e.target.value)}
                placeholder="15000.00"
              />
            )}
            {compCalc === 'percent' && (
              <TextField
                label="Percentage (%)"
                type="number"
                step="0.1"
                value={compPct}
                onChange={(e) => setCompPct(e.target.value)}
              />
            )}
            {compCalc === 'formula' && (
              <div className="full">
                <TextField
                  label="Formula (kobo variables: basic, gross)"
                  value={compFormula}
                  onChange={(e) => setCompFormula(e.target.value)}
                  placeholder="basic * 0.10"
                  required
                />
              </div>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={compTaxable}
                onChange={(e) => setCompTaxable(e.target.checked)}
              />{' '}
              Taxable (included in PAYE)
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={compPensionable}
                onChange={(e) => setCompPensionable(e.target.checked)}
              />{' '}
              Pensionable (included in B+H+T)
            </label>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setCompOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save component
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={structOpen}
        onClose={() => {
          setStructOpen(false);
          setEditingStruct(null);
        }}
        title={editingStruct ? 'Edit salary structure' : 'New salary structure'}
        error={s.message}
      >
        <form onSubmit={saveStruct}>
          <div className="form-grid">
            <div className="full">
              <TextField
                label="Structure name"
                value={structName}
                onChange={(e) => setStructName(e.target.value)}
                placeholder="e.g. Standard Full-Time Staff"
                required
              />
            </div>
            <div className="full">
              <TextField
                label="Description (optional)"
                value={structDesc}
                onChange={(e) => setStructDesc(e.target.value)}
              />
            </div>
            <div className="full stack">
              <span className="label">Include components</span>
              {components.map((c) => (
                <label key={c.id} className="check">
                  <input
                    type="checkbox"
                    checked={selectedCompIds.includes(c.id)}
                    onChange={() => toggleComp(c.id)}
                  />{' '}
                  <strong>{c.code}</strong> — {c.name} ({c.kind})
                </label>
              ))}
            </div>
          </div>
          <div className="form-actions">
            <Button
              allowReadOnly
              type="button"
              variant="ghost"
              onClick={() => setStructOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={selectedCompIds.length === 0} loading={s.pending}>
              Create structure
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        title="Assign salary"
        error={s.message}
      >
        <form onSubmit={saveAssign}>
          <div className="form-grid">
            <SelectField
              label="Employee"
              value={assignEmpId}
              onChange={(e) => setAssignEmpId(e.target.value)}
              required
            >
              <option value="">Choose employee</option>
              {(empsQ.data?.employees ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName} ({e.staffNo})
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Salary structure"
              value={assignStructId}
              onChange={(e) => setAssignStructId(e.target.value)}
              required
            >
              <option value="">Choose structure</option>
              {structures.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Monthly basic salary (NGN)"
              value={assignBase}
              onChange={(e) => setAssignBase(e.target.value)}
              placeholder="250000.00"
              required
            />
            <TextField
              label="Effective from"
              type="date"
              value={assignFrom}
              onChange={(e) => setAssignFrom(e.target.value)}
              required
            />
          </div>
          <div className="form-actions">
            <Button
              allowReadOnly
              type="button"
              variant="ghost"
              onClick={() => setAssignOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save assignment
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
