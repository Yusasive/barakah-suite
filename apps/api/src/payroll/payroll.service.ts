import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { z } from 'zod';
import type {
  createPayrollRunSchema,
  payPayrollRunSchema,
  payrollAdjustmentSchema,
  payrollDecisionSchema,
  salaryAssignmentSchema,
  salaryComponentSchema,
  salaryStructureSchema,
  statutoryTableSchema,
  updateSalaryComponentSchema,
  updateSalaryStructureSchema,
} from '@barakah/contracts';
import {
  ensureEmployeePayable,
  ensureQardStaffReceivable,
  fail,
  lagosDate,
  nextNumber,
} from '../accounting/shared.js';
import { AuditService } from '../audit/audit.service.js';
import { decrypt } from '../auth/crypto.js';
import { EmailSender } from '../auth/email-sender.js';
import { Clock } from '../common/clock.js';
import { ENV, type Env } from '../config/env.js';
import { PostingEngine } from '../core/ledger/posting.engine.js';
import { DbService, type Tx } from '../db/db.service.js';
import { WorkflowService } from '../workflow/workflow.service.js';
import {
  buildBankPaymentCsv,
  calculatePayslip,
  DEFAULT_NIGERIA_STATUTORY,
  NIGERIA_NTA_2025,
  NO_STATUTORY,
  STATUTORY_SOURCES,
  isFuturePeriod,
  periodEndDate,
  validateFormula,
  type BankCsvFormat,
  type ComponentInput,
  type PayeBand,
  type PayslipLine,
  type StatutoryRule,
} from './payroll.logic.js';
import { renderPayslipPdf } from './payslip-pdf.js';

export interface PayrollActor {
  tenantId: string;
  userId: string;
  roleId?: string;
  roleKey?: string;
  branchScope?: 'all' | string[];
  permissions?: ReadonlySet<string>;
}

const isUnique = (e: unknown, constraint: string) =>
  (e as { code?: string; constraint?: string })?.code === '23505' &&
  (e as { constraint?: string }).constraint === constraint;

const DEFAULT_COMPONENTS = [
  {
    code: 'BASIC',
    name: 'Basic Salary',
    kind: 'earning',
    calc_type: 'fixed',
    default_amount: '0',
    percent_bps: 0,
    percent_base: 'basic',
    formula: null,
    is_taxable: true,
    is_pensionable: true,
  },
  {
    code: 'HOUSING',
    name: 'Housing Allowance',
    kind: 'earning',
    calc_type: 'percent',
    default_amount: '0',
    percent_bps: 2500, // 25% of basic
    percent_base: 'basic',
    formula: null,
    is_taxable: true,
    is_pensionable: true,
  },
  {
    code: 'TRANSPORT',
    name: 'Transport Allowance',
    kind: 'earning',
    calc_type: 'percent',
    default_amount: '0',
    percent_bps: 1500, // 15% of basic
    percent_base: 'basic',
    formula: null,
    is_taxable: true,
    is_pensionable: true,
  },
  {
    code: 'UTILITY',
    name: 'Utility & Meal Allowance',
    kind: 'earning',
    calc_type: 'percent',
    default_amount: '0',
    percent_bps: 1000, // 10% of basic
    percent_base: 'basic',
    formula: null,
    is_taxable: true,
    is_pensionable: false,
  },
  {
    code: 'LOAN',
    name: 'Staff Loan Repayment',
    kind: 'deduction',
    calc_type: 'fixed',
    default_amount: '0',
    percent_bps: 0,
    percent_base: 'basic',
    formula: null,
    is_taxable: false,
    is_pensionable: false,
  },
] as const;

@Injectable()
export class PayrollService implements OnModuleInit {
  private readonly encKey: Buffer;

  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PostingEngine) private readonly posting: PostingEngine,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
    @Inject(EmailSender) private readonly mail: EmailSender,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ENV) env: Env,
  ) {
    this.encKey = Buffer.from(env.TOTP_ENC_KEY, 'base64');
  }

  private assertBranchAllowed(
    branchScope: 'all' | string[] | undefined,
    branchId: string | null | undefined,
  ) {
    if (!branchScope || branchScope === 'all') return;
    if (!branchId || !branchScope.includes(branchId)) {
      throw fail('BRANCH_FORBIDDEN', 403, 'You do not have access to this branch');
    }
  }

  onModuleInit() {
    // When a payroll_run workflow reaches final approval (via /payroll or /approvals), post to the ledger atomically (PAY-011).
    this.workflow.registerApprovedHook('payroll_run', async (tx, { tenantId, docId, actorId }) => {
      await this.postApprovedRunIn(tx, tenantId, docId, actorId);
    });
  }

  private today() {
    return lagosDate(this.clock.now());
  }

  private decryptBankNo(enc: Buffer | null | undefined): string {
    if (!enc || enc.length === 0) return '';
    try {
      return decrypt(enc.toString('utf8'), this.encKey);
    } catch {
      return '';
    }
  }

  private async accountByMappingOrCode(
    tx: Tx,
    mappingKey: string,
    fallbackCode: string,
  ): Promise<string> {
    const mapped = (
      await tx.query(`SELECT account_id FROM account_mappings WHERE key=$1`, [mappingKey])
    ).rows[0]?.account_id as string | undefined;
    if (mapped) return mapped;
    const byCode = (await tx.query(`SELECT id FROM accounts WHERE code=$1`, [fallbackCode])).rows[0]
      ?.id as string | undefined;
    if (!byCode) {
      throw fail(
        'ACCOUNT_MAPPING_MISSING',
        422,
        `Account mapping "${mappingKey}" (code ${fallbackCode}) is missing from the chart of accounts`,
      );
    }
    return byCode;
  }

  // ---------------------------------------------------------------- lazy defaults

  private async ensureDefaultComponents(tx: Tx, tenantId: string) {
    const existing = await tx.query(`SELECT COUNT(*)::int AS c FROM salary_components`);
    if (Number(existing.rows[0]!.c) > 0) return;
    for (const c of DEFAULT_COMPONENTS) {
      await tx.query(
        `INSERT INTO salary_components
           (id, tenant_id, code, name, kind, calc_type, default_amount, percent_bps, percent_base, formula, is_taxable, is_pensionable)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT DO NOTHING`,
        [
          randomUUID(),
          tenantId,
          c.code,
          c.name,
          c.kind,
          c.calc_type,
          c.default_amount,
          c.percent_bps,
          c.percent_base,
          c.formula,
          c.is_taxable,
          c.is_pensionable,
        ],
      );
    }
  }

  private async insertStatutory(
    tx: Tx,
    tenantId: string,
    t: {
      name: string;
      effectiveFrom: string;
      rule: StatutoryRule;
      notes: string;
      source: string;
    },
  ): Promise<string> {
    const id = randomUUID();
    const bandsJson = t.rule.payeBands.map((b) => ({
      widthAnnualKobo: b.widthAnnualKobo === null ? null : b.widthAnnualKobo.toString(),
      rateBps: b.rateBps,
    }));
    await tx.query(
      `INSERT INTO statutory_tables
         (id, tenant_id, name, effective_from, is_verified, paye_bands, cra_fixed_kobo,
          cra_min_pct_bps, cra_gross_pct_bps, min_tax_bps, pension_employee_bps,
          pension_employer_bps, nhf_employee_bps, nhf_enabled, notes, source,
          rent_relief_bps, rent_relief_cap_kobo, exempt_monthly_kobo)
       VALUES ($1,$2,$3,$4,FALSE,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [
        id,
        tenantId,
        t.name,
        t.effectiveFrom,
        JSON.stringify(bandsJson),
        t.rule.craFixedKobo.toString(),
        t.rule.craMinPctBps,
        t.rule.craGrossPctBps,
        t.rule.minTaxBps,
        t.rule.pensionEmployeeBps,
        t.rule.pensionEmployerBps,
        t.rule.nhfEmployeeBps,
        t.rule.nhfEnabled,
        t.notes,
        t.source,
        t.rule.rentReliefBps ?? 0,
        (t.rule.rentReliefCapKobo ?? 0n).toString(),
        (t.rule.exemptMonthlyKobo ?? 0n).toString(),
      ],
    );
    return id;
  }

  /**
   * A new company starts with the rules in force: PITA for pay up to the end of 2025, and the Nigeria Tax Act 2025
   * from 1 January 2026. Both say where their figures come from and wait for the company's tax adviser to confirm.
   */
  private async ensureDefaultStatutory(tx: Tx, tenantId: string): Promise<string> {
    const cur = await tx.query(
      `SELECT id FROM statutory_tables ORDER BY effective_from DESC, created_at DESC LIMIT 1`,
    );
    if (cur.rows[0]) return cur.rows[0].id as string;
    await this.insertStatutory(tx, tenantId, {
      name: 'Nigeria Statutory (PITA / PRA 2014 / NHF)',
      effectiveFrom: '2021-01-01',
      rule: DEFAULT_NIGERIA_STATUTORY,
      notes:
        'Default Nigerian rates — to be confirmed by your tax adviser before statutory filing.',
      source: STATUTORY_SOURCES.pita,
    });
    return this.insertStatutory(tx, tenantId, {
      name: 'Nigeria Tax Act 2025 (PAYE from 2026)',
      effectiveFrom: '2026-01-01',
      rule: NIGERIA_NTA_2025,
      notes:
        'Default rates under the Nigeria Tax Act 2025 — to be confirmed by your tax adviser before statutory filing.',
      source: STATUTORY_SOURCES.nta2025,
    });
  }

  // ---------------------------------------------------------------- salary components (PAY-001)

  async listComponents(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      await this.ensureDefaultComponents(tx, tenantId);
      const r = await tx.query(
        `SELECT id, code, name, kind, calc_type, default_amount, percent_bps, percent_base,
                formula, is_taxable, is_pensionable, is_active
           FROM salary_components WHERE is_active ORDER BY kind, lower(name)`,
      );
      return {
        components: r.rows.map((x) => ({
          id: x.id as string,
          code: x.code as string,
          name: x.name as string,
          kind: x.kind as 'earning' | 'deduction',
          calcType: x.calc_type as 'fixed' | 'percent' | 'formula',
          defaultAmount: String(x.default_amount),
          percentBps: Number(x.percent_bps),
          percentBase: x.percent_base as 'basic' | 'gross',
          formula: (x.formula as string | null) ?? null,
          isTaxable: x.is_taxable as boolean,
          isPensionable: x.is_pensionable as boolean,
          isActive: x.is_active as boolean,
        })),
      };
    });
  }

  async createComponent(a: PayrollActor, i: z.infer<typeof salaryComponentSchema>) {
    if (i.calcType === 'formula') {
      if (!i.formula?.trim()) throw fail('FORMULA_REQUIRED', 422, 'Enter a formula expression');
      const err = validateFormula(i.formula);
      if (err) throw fail('INVALID_FORMULA', 422, err);
    }
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const id = randomUUID();
        const r = await tx.query(
          `INSERT INTO salary_components
             (id, tenant_id, code, name, kind, calc_type, default_amount, percent_bps, percent_base,
              formula, is_taxable, is_pensionable)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           RETURNING *`,
          [
            id,
            a.tenantId,
            i.code.trim().toUpperCase(),
            i.name.trim(),
            i.kind,
            i.calcType,
            (i.defaultAmount ?? 0n).toString(),
            i.percentBps ?? 0,
            i.percentBase ?? 'basic',
            i.formula?.trim() || null,
            i.isTaxable ?? i.kind === 'earning',
            i.isPensionable ?? false,
          ],
        );
        const x = r.rows[0]!;
        return {
          id: x.id as string,
          code: x.code as string,
          name: x.name as string,
          kind: x.kind as string,
          calcType: x.calc_type as string,
          defaultAmount: String(x.default_amount),
          percentBps: Number(x.percent_bps),
          percentBase: x.percent_base as string,
          formula: (x.formula as string | null) ?? null,
          isTaxable: x.is_taxable as boolean,
          isPensionable: x.is_pensionable as boolean,
        };
      });
    } catch (e) {
      if (isUnique(e, 'salary_components_code_live'))
        throw fail('DUPLICATE_COMPONENT', 409, 'A salary component with this code already exists');
      throw e;
    }
  }

  async updateComponent(
    a: PayrollActor,
    id: string,
    i: z.infer<typeof updateSalaryComponentSchema>,
  ) {
    if (i.formula) {
      const err = validateFormula(i.formula);
      if (err) throw fail('INVALID_FORMULA', 422, err);
    }
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM salary_components WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!cur) throw fail('COMPONENT_NOT_FOUND', 404, 'Salary component not found');
      const r = await tx.query(
        `UPDATE salary_components
            SET code=$2, name=$3, kind=$4, calc_type=$5, default_amount=$6, percent_bps=$7,
                percent_base=$8, formula=$9, is_taxable=$10, is_pensionable=$11, is_active=$12, updated_at=now()
          WHERE id=$1 RETURNING *`,
        [
          id,
          i.code?.trim().toUpperCase() ?? cur.code,
          i.name?.trim() ?? cur.name,
          i.kind ?? cur.kind,
          i.calcType ?? cur.calc_type,
          i.defaultAmount !== undefined ? i.defaultAmount.toString() : cur.default_amount,
          i.percentBps ?? cur.percent_bps,
          i.percentBase ?? cur.percent_base,
          i.formula !== undefined ? i.formula?.trim() || null : cur.formula,
          i.isTaxable ?? cur.is_taxable,
          i.isPensionable ?? cur.is_pensionable,
          i.isActive ?? cur.is_active,
        ],
      );
      const x = r.rows[0]!;
      return { id: x.id as string, code: x.code as string, name: x.name as string };
    });
  }

  // ---------------------------------------------------------------- salary structures (PAY-002)

  async listStructures(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const structs = await tx.query(
        `SELECT id, name, description, is_active FROM salary_structures WHERE is_active ORDER BY lower(name)`,
      );
      const lines = await tx.query(
        `SELECT l.id, l.structure_id, l.component_id, c.code, c.name AS component_name, c.kind, c.calc_type,
                COALESCE(l.amount_override, c.default_amount) AS amount,
                COALESCE(l.percent_bps_override, c.percent_bps) AS percent_bps,
                c.percent_base, COALESCE(l.formula_override, c.formula) AS formula, l.sort_order
           FROM salary_structure_lines l
           JOIN salary_components c ON c.id = l.component_id
          ORDER BY l.sort_order, lower(c.name)`,
      );
      const byStruct = new Map<string, Array<Record<string, unknown>>>();
      for (const l of lines.rows) {
        const sid = l.structure_id as string;
        const arr = byStruct.get(sid) ?? [];
        arr.push({
          id: l.id as string,
          componentId: l.component_id as string,
          code: l.code as string,
          componentName: l.component_name as string,
          kind: l.kind as string,
          calcType: l.calc_type as string,
          amount: String(l.amount),
          percentBps: Number(l.percent_bps),
          percentBase: l.percent_base as string,
          formula: (l.formula as string | null) ?? null,
          sortOrder: Number(l.sort_order),
        });
        byStruct.set(sid, arr);
      }
      return {
        structures: structs.rows.map((s) => ({
          id: s.id as string,
          name: s.name as string,
          description: (s.description as string | null) ?? null,
          lines: byStruct.get(s.id as string) ?? [],
        })),
      };
    });
  }

  async createStructure(a: PayrollActor, i: z.infer<typeof salaryStructureSchema>) {
    for (const l of i.lines) {
      if (l.formulaOverride) {
        const err = validateFormula(l.formulaOverride);
        if (err) throw fail('INVALID_FORMULA', 422, err);
      }
    }
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const id = randomUUID();
        await tx.query(
          `INSERT INTO salary_structures (id, tenant_id, name, description) VALUES ($1,$2,$3,$4)`,
          [id, a.tenantId, i.name.trim(), i.description?.trim() || null],
        );
        for (let idx = 0; idx < i.lines.length; idx++) {
          const l = i.lines[idx]!;
          await tx.query(
            `INSERT INTO salary_structure_lines
               (id, tenant_id, structure_id, component_id, amount_override, percent_bps_override, formula_override, sort_order)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [
              randomUUID(),
              a.tenantId,
              id,
              l.componentId,
              l.amountOverride !== undefined && l.amountOverride !== null
                ? l.amountOverride.toString()
                : null,
              l.percentBpsOverride ?? null,
              l.formulaOverride?.trim() || null,
              l.sortOrder ?? idx,
            ],
          );
        }
        return { id, name: i.name.trim() };
      });
    } catch (e) {
      if (isUnique(e, 'salary_structures_name_live'))
        throw fail('DUPLICATE_STRUCTURE', 409, 'A salary structure with this name already exists');
      throw e;
    }
  }

  async updateStructure(
    a: PayrollActor,
    id: string,
    i: z.infer<typeof updateSalaryStructureSchema>,
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const cur = (await tx.query(`SELECT * FROM salary_structures WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!cur) throw fail('STRUCTURE_NOT_FOUND', 404, 'Salary structure not found');
      await tx.query(
        `UPDATE salary_structures SET name=$2, description=$3, is_active=$4, updated_at=now() WHERE id=$1`,
        [
          id,
          i.name?.trim() ?? cur.name,
          i.description !== undefined ? i.description?.trim() || null : cur.description,
          i.isActive ?? cur.is_active,
        ],
      );
      if (i.lines) {
        await tx.query(`DELETE FROM salary_structure_lines WHERE structure_id=$1`, [id]);
        for (let idx = 0; idx < i.lines.length; idx++) {
          const l = i.lines[idx]!;
          await tx.query(
            `INSERT INTO salary_structure_lines
               (id, tenant_id, structure_id, component_id, amount_override, percent_bps_override, formula_override, sort_order)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [
              randomUUID(),
              a.tenantId,
              id,
              l.componentId,
              l.amountOverride !== undefined && l.amountOverride !== null
                ? l.amountOverride.toString()
                : null,
              l.percentBpsOverride ?? null,
              l.formulaOverride?.trim() || null,
              l.sortOrder ?? idx,
            ],
          );
        }
      }
      return { id, name: i.name?.trim() ?? (cur.name as string) };
    });
  }

  // ---------------------------------------------------------------- assignments (PAY-002)

  async listAssignments(
    tenantId: string,
    employeeId?: string,
    branchScope: 'all' | string[] = 'all',
  ) {
    const allowedBranches = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT a.id, a.employee_id, e.full_name AS employee_name, e.staff_no, d.name AS department_name,
                a.structure_id, s.name AS structure_name, a.base_salary,
                a.effective_from::text AS effective_from, a.effective_to::text AS effective_to
           FROM employee_salary_assignments a
           JOIN employees e ON e.id = a.employee_id
           LEFT JOIN departments d ON d.id = e.department_id
           JOIN salary_structures s ON s.id = a.structure_id
          WHERE ($1::uuid IS NULL OR a.employee_id = $1)
            AND ($2::uuid[] IS NULL OR e.branch_id IS NULL OR e.branch_id = ANY($2))
          ORDER BY a.effective_from DESC, lower(e.full_name)`,
        [employeeId ?? null, allowedBranches],
      );
      return {
        assignments: r.rows.map((x) => ({
          id: x.id as string,
          employeeId: x.employee_id as string,
          employeeName: x.employee_name as string,
          staffNo: x.staff_no as string,
          departmentName: (x.department_name as string | null) ?? null,
          structureId: x.structure_id as string,
          structureName: x.structure_name as string,
          baseSalary: String(x.base_salary),
          effectiveFrom: x.effective_from as string,
          effectiveTo: (x.effective_to as string | null) ?? null,
        })),
      };
    });
  }

  async createAssignment(a: PayrollActor, i: z.infer<typeof salaryAssignmentSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const emp = (
        await tx.query(`SELECT id, full_name FROM employees WHERE id=$1`, [i.employeeId])
      ).rows[0];
      if (!emp) throw fail('EMPLOYEE_NOT_FOUND', 404, 'Employee not found');
      const st = (
        await tx.query(`SELECT id, name FROM salary_structures WHERE id=$1`, [i.structureId])
      ).rows[0];
      if (!st) throw fail('STRUCTURE_NOT_FOUND', 404, 'Salary structure not found');

      // Close any previous open-ended assignment effective before the new start date
      await tx.query(
        `UPDATE employee_salary_assignments
            SET effective_to = ($2::date - INTERVAL '1 day')::date
          WHERE employee_id=$1 AND effective_to IS NULL AND effective_from < $2::date`,
        [i.employeeId, i.effectiveFrom],
      );

      // Refuse overlapping effective date ranges for the same employee
      const overlap = await tx.query(
        `SELECT 1 FROM employee_salary_assignments
          WHERE employee_id=$1
            AND effective_from <= COALESCE($3::date, '9999-12-31'::date)
            AND COALESCE(effective_to, '9999-12-31'::date) >= $2::date
          LIMIT 1`,
        [i.employeeId, i.effectiveFrom, i.effectiveTo ?? null],
      );
      if (overlap.rowCount) {
        throw fail(
          'OVERLAPPING_ASSIGNMENT',
          409,
          'This employee already has a salary assignment covering those dates',
        );
      }

      const id = randomUUID();
      await tx.query(
        `INSERT INTO employee_salary_assignments
           (id, tenant_id, employee_id, structure_id, base_salary, effective_from, effective_to, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          id,
          a.tenantId,
          i.employeeId,
          i.structureId,
          i.baseSalary.toString(),
          i.effectiveFrom,
          i.effectiveTo ?? null,
          a.userId,
        ],
      );
      await this.audit.record(tx, {
        module: 'payroll',
        action: 'salary_assigned',
        entityType: 'employee',
        entityId: i.employeeId,
        summary: `Assigned ${st.name} to ${emp.full_name} effective ${i.effectiveFrom}`,
      });
      return {
        id,
        employeeId: i.employeeId,
        structureId: i.structureId,
        baseSalary: i.baseSalary.toString(),
      };
    });
  }

  // ---------------------------------------------------------------- statutory tables (PAY-003)

  async listStatutoryTables(tenantId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      await this.ensureDefaultStatutory(tx, tenantId);
      const r = await tx.query(
        `SELECT s.*, s.effective_from::text AS effective_from_text, u.name AS verified_by_name
           FROM statutory_tables s
           LEFT JOIN users u ON u.id = s.verified_by
          ORDER BY s.effective_from DESC, s.created_at DESC`,
      );
      return {
        tables: r.rows.map((x) => ({
          id: x.id as string,
          name: x.name as string,
          effectiveFrom: x.effective_from_text as string,
          isVerified: x.is_verified as boolean,
          verifiedByName: (x.verified_by_name as string | null) ?? null,
          verifiedAt: x.verified_at ? new Date(x.verified_at).toISOString() : null,
          payeBands: x.paye_bands as Array<{ widthAnnualKobo: string | null; rateBps: number }>,
          craFixedKobo: String(x.cra_fixed_kobo),
          craMinPctBps: Number(x.cra_min_pct_bps),
          craGrossPctBps: Number(x.cra_gross_pct_bps),
          minTaxBps: Number(x.min_tax_bps),
          pensionEmployeeBps: Number(x.pension_employee_bps),
          pensionEmployerBps: Number(x.pension_employer_bps),
          nhfEmployeeBps: Number(x.nhf_employee_bps),
          nhfEnabled: x.nhf_enabled as boolean,
          notes: (x.notes as string | null) ?? null,
          isActive: x.is_active !== false,
          source: (x.source as string | null) ?? null,
          rentReliefBps: Number(x.rent_relief_bps ?? 0),
          rentReliefCapKobo: String(x.rent_relief_cap_kobo ?? 0),
          exemptMonthlyKobo: String(x.exempt_monthly_kobo ?? 0),
        })),
      };
    });
  }

  async createStatutoryTable(a: PayrollActor, i: z.infer<typeof statutoryTableSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const id = randomUUID();
      const bandsJson = i.payeBands.map((b) => ({
        widthAnnualKobo: b.widthAnnualKobo === null ? null : b.widthAnnualKobo.toString(),
        rateBps: b.rateBps,
      }));
      await tx.query(
        `INSERT INTO statutory_tables
           (id, tenant_id, name, effective_from, is_verified, verified_by, verified_at, paye_bands,
            cra_fixed_kobo, cra_min_pct_bps, cra_gross_pct_bps, min_tax_bps,
            pension_employee_bps, pension_employer_bps, nhf_employee_bps, nhf_enabled, notes,
            source, rent_relief_bps, rent_relief_cap_kobo, exempt_monthly_kobo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
        [
          id,
          a.tenantId,
          i.name.trim(),
          i.effectiveFrom,
          i.isVerified ?? false,
          i.isVerified ? a.userId : null,
          i.isVerified ? this.clock.now().toISOString() : null,
          JSON.stringify(bandsJson),
          (i.craFixedKobo ?? DEFAULT_NIGERIA_STATUTORY.craFixedKobo).toString(),
          i.craMinPctBps ?? DEFAULT_NIGERIA_STATUTORY.craMinPctBps,
          i.craGrossPctBps ?? DEFAULT_NIGERIA_STATUTORY.craGrossPctBps,
          i.minTaxBps ?? DEFAULT_NIGERIA_STATUTORY.minTaxBps,
          i.pensionEmployeeBps ?? DEFAULT_NIGERIA_STATUTORY.pensionEmployeeBps,
          i.pensionEmployerBps ?? DEFAULT_NIGERIA_STATUTORY.pensionEmployerBps,
          i.nhfEmployeeBps ?? DEFAULT_NIGERIA_STATUTORY.nhfEmployeeBps,
          i.nhfEnabled ?? true,
          i.notes?.trim() || null,
          i.source?.trim() || null,
          i.rentReliefBps ?? 0,
          (i.rentReliefCapKobo ?? 0n).toString(),
          (i.exemptMonthlyKobo ?? 0n).toString(),
        ],
      );
      await this.audit.record(tx, {
        module: 'payroll',
        action: 'statutory_table_created',
        entityType: 'statutory_table',
        entityId: id,
        summary: `Statutory table "${i.name.trim()}" effective ${i.effectiveFrom}`,
      });
      return { id, name: i.name.trim(), effectiveFrom: i.effectiveFrom };
    });
  }

  async getEmployeeRent(tenantId: string, employeeId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(`SELECT annual_rent_kobo FROM employees WHERE id=$1`, [employeeId]);
      if (!r.rowCount) throw fail('EMPLOYEE_NOT_FOUND', 404, 'Employee not found');
      const v = r.rows[0].annual_rent_kobo;
      return { annualRentKobo: v === null || v === undefined ? null : String(v) };
    });
  }

  async setEmployeeRent(a: PayrollActor, employeeId: string, annualRentKobo: bigint | null) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const before = await tx.query(
        `SELECT annual_rent_kobo FROM employees WHERE id=$1 FOR UPDATE`,
        [employeeId],
      );
      if (!before.rowCount) throw fail('EMPLOYEE_NOT_FOUND', 404, 'Employee not found');
      await tx.query(`UPDATE employees SET annual_rent_kobo=$2, updated_at=now() WHERE id=$1`, [
        employeeId,
        annualRentKobo === null ? null : annualRentKobo.toString(),
      ]);
      await this.audit.record(tx, {
        module: 'payroll',
        action: 'employee_rent_declared',
        category: 'financial',
        entityType: 'employee',
        entityId: employeeId,
        summary: 'Declared annual rent changed (rent relief)',
        changes: {
          annualRentKobo: {
            from:
              before.rows[0].annual_rent_kobo === null
                ? null
                : String(before.rows[0].annual_rent_kobo),
            to: annualRentKobo === null ? null : annualRentKobo.toString(),
          },
        },
      });
      return { annualRentKobo: annualRentKobo === null ? null : annualRentKobo.toString() };
    });
  }

  async setStatutoryActive(a: PayrollActor, id: string, active: boolean) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE statutory_tables SET is_active=$2, updated_at=now() WHERE id=$1 AND is_active <> $2 RETURNING name`,
        [id, active],
      );
      if (!r.rowCount) {
        const exists = await tx.query(`SELECT 1 FROM statutory_tables WHERE id=$1`, [id]);
        if (!exists.rowCount) throw fail('STATUTORY_NOT_FOUND', 404, 'Statutory table not found');
        return { id, isActive: active };
      }
      await this.audit.record(tx, {
        module: 'payroll',
        action: active ? 'statutory_table_switched_on' : 'statutory_table_switched_off',
        category: 'financial',
        entityType: 'statutory_table',
        entityId: id,
        summary: `Statutory table "${r.rows[0].name as string}" switched ${active ? 'on' : 'off'}`,
      });
      return { id, isActive: active };
    });
  }

  async verifyStatutoryTable(a: PayrollActor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE statutory_tables SET is_verified=TRUE, verified_by=$2, verified_at=now(), updated_at=now()
          WHERE id=$1 RETURNING id, name`,
        [id, a.userId],
      );
      if (!r.rowCount) throw fail('STATUTORY_NOT_FOUND', 404, 'Statutory table not found');
      return { id, verified: true };
    });
  }

  // ---------------------------------------------------------------- payroll runs (PAY-004 .. PAY-014)

  async listRuns(
    tenantId: string,
    q: { status?: string; year?: number },
    branchScope: 'all' | string[] = 'all',
  ) {
    const allowedBranches = branchScope === 'all' ? null : branchScope;
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT r.*, b.name AS branch_name, d.name AS department_name, u.name AS created_by_name
           FROM payroll_runs r
           LEFT JOIN branches b ON b.id = r.branch_id
           LEFT JOIN departments d ON d.id = r.department_id
           LEFT JOIN users u ON u.id = r.created_by
          WHERE ($1::text IS NULL OR r.status = $1)
            AND ($2::int IS NULL OR r.period_year = $2)
            AND ($3::uuid[] IS NULL OR r.branch_id IS NULL OR r.branch_id = ANY($3))
          ORDER BY r.period_year DESC, r.period_month DESC, r.created_at DESC`,
        [q.status ?? null, q.year ?? null, allowedBranches],
      );
      return {
        runs: r.rows.map((x) => ({
          id: x.id as string,
          number: x.number as string,
          runType: x.run_type as string,
          periodYear: Number(x.period_year),
          periodMonth: Number(x.period_month),
          branchId: (x.branch_id as string | null) ?? null,
          branchName: (x.branch_name as string | null) ?? null,
          departmentId: (x.department_id as string | null) ?? null,
          departmentName: (x.department_name as string | null) ?? null,
          status: x.status as string,
          workflowId: (x.workflow_id as string | null) ?? null,
          employeeCount: Number(x.employee_count),
          totalGross: String(x.total_gross),
          totalDeductions: String(x.total_deductions),
          totalNet: String(x.total_net),
          totalPaye: String(x.total_paye),
          totalPensionEmployee: String(x.total_pension_employee),
          totalPensionEmployer: String(x.total_pension_employer),
          totalNhf: String(x.total_nhf),
          createdByName: (x.created_by_name as string | null) ?? null,
          createdAt: new Date(x.created_at).toISOString(),
          paidAt: x.paid_at ? new Date(x.paid_at).toISOString() : null,
        })),
      };
    });
  }

  private async getRunIn(tx: Tx, id: string) {
    const r = await tx.query(
      `SELECT r.*, b.name AS branch_name, d.name AS department_name,
              s.name AS statutory_table_name, s.is_verified AS statutory_verified,
              uc.name AS created_by_name, ua.name AS approved_by_name
         FROM payroll_runs r
         LEFT JOIN branches b ON b.id = r.branch_id
         LEFT JOIN departments d ON d.id = r.department_id
         LEFT JOIN statutory_tables s ON s.id = r.statutory_table_id
         LEFT JOIN users uc ON uc.id = r.created_by
         LEFT JOIN users ua ON ua.id = r.approved_by
        WHERE r.id=$1`,
      [id],
    );
    const x = r.rows[0];
    if (!x) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');

    const items = await tx.query(
      `SELECT i.*,
              e.email AS employee_email,
              e.phone AS employee_phone,
              COALESCE(NULLIF(btrim(e.bank_name), ''), i.bank_name) AS bank_name,
              COALESCE(NULLIF(btrim(e.bank_account_name), ''), i.bank_account_name) AS bank_account_name,
              COALESCE(e.bank_account_last4, i.bank_account_last4) AS bank_account_last4
         FROM payroll_run_items i
         LEFT JOIN employees e ON e.id = i.employee_id
        WHERE i.run_id=$1
        ORDER BY lower(i.employee_name)`,
      [id],
    );
    const adjs = await tx.query(
      `SELECT a.*, e.full_name AS employee_name, e.staff_no
         FROM payroll_adjustments a
         JOIN employees e ON e.id = a.employee_id
        WHERE a.run_id=$1 ORDER BY a.created_at`,
      [id],
    );

    return {
      id: x.id as string,
      number: x.number as string,
      runType: x.run_type as string,
      periodYear: Number(x.period_year),
      periodMonth: Number(x.period_month),
      branchId: (x.branch_id as string | null) ?? null,
      branchName: (x.branch_name as string | null) ?? null,
      departmentId: (x.department_id as string | null) ?? null,
      departmentName: (x.department_name as string | null) ?? null,
      statutoryTableName: (x.statutory_table_name as string | null) ?? null,
      statutoryVerified: Boolean(x.statutory_verified),
      status: x.status as string,
      workflowId: (x.workflow_id as string | null) ?? null,
      postingJournalId: (x.posting_journal_id as string | null) ?? null,
      paymentJournalId: (x.payment_journal_id as string | null) ?? null,
      employeeCount: Number(x.employee_count),
      totalGross: String(x.total_gross),
      totalDeductions: String(x.total_deductions),
      totalNet: String(x.total_net),
      totalPaye: String(x.total_paye),
      totalPensionEmployee: String(x.total_pension_employee),
      totalPensionEmployer: String(x.total_pension_employer),
      totalNhf: String(x.total_nhf),
      notes: (x.notes as string | null) ?? null,
      createdBy: x.created_by as string,
      createdByName: (x.created_by_name as string | null) ?? null,
      approvedByName: (x.approved_by_name as string | null) ?? null,
      approvedAt: x.approved_at ? new Date(x.approved_at).toISOString() : null,
      paidAt: x.paid_at ? new Date(x.paid_at).toISOString() : null,
      items: items.rows.map((i) => ({
        id: i.id as string,
        employeeId: i.employee_id as string,
        employeeName: i.employee_name as string,
        employeeEmail: (i.employee_email as string | null) ?? null,
        employeePhone: (i.employee_phone as string | null) ?? null,
        staffNo: i.staff_no as string,
        departmentName: (i.department_name as string | null) ?? null,
        designationName: (i.designation_name as string | null) ?? null,
        structureName: (i.structure_name as string | null) ?? null,
        bankName: (i.bank_name as string | null) ?? null,
        bankAccountMasked: i.bank_account_last4 ? `******${i.bank_account_last4}` : null,
        basicPay: String(i.basic_pay),
        grossPay: String(i.gross_pay),
        taxablePay: String(i.taxable_pay),
        pensionablePay: String(i.pensionable_pay),
        paye: String(i.paye),
        pensionEmployee: String(i.pension_employee),
        pensionEmployer: String(i.pension_employer),
        nhf: String(i.nhf),
        otherDeductions: String(i.other_deductions),
        totalDeductions: String(i.total_deductions),
        netPay: String(i.net_pay),
        lines: i.lines_json as PayslipLine[],
        payslipEmailedAt: i.payslip_emailed_at
          ? new Date(i.payslip_emailed_at).toISOString()
          : null,
      })),
      adjustments: adjs.rows.map((ad) => ({
        id: ad.id as string,
        employeeId: ad.employee_id as string,
        employeeName: ad.employee_name as string,
        staffNo: ad.staff_no as string,
        kind: ad.kind as 'earning' | 'deduction',
        label: ad.label as string,
        amount: String(ad.amount),
        isTaxable: ad.is_taxable as boolean,
        reason: (ad.reason as string | null) ?? null,
      })),
    };
  }

  async getRun(a: PayrollActor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const run = await this.getRunIn(tx, id);
      this.assertBranchAllowed(a.branchScope, run.branchId);
      return run;
    });
  }

  private async loadStatutoryRule(
    tx: Tx,
    tenantId: string,
    asOfDate: string,
  ): Promise<{ id: string | null; rule: StatutoryRule }> {
    await this.ensureDefaultStatutory(tx, tenantId);
    // only tables switched on count; the latest in force on the date, or else the earliest switched on
    const r = await tx.query(
      `SELECT * FROM statutory_tables
        WHERE is_active AND effective_from <= $1::date
        ORDER BY effective_from DESC, created_at DESC LIMIT 1`,
      [asOfDate],
    );
    const x =
      r.rows[0] ??
      (
        await tx.query(
          `SELECT * FROM statutory_tables WHERE is_active ORDER BY effective_from ASC LIMIT 1`,
        )
      ).rows[0];
    // every table switched off: the company has chosen not to deduct PAYE, pension or NHF
    if (!x) return { id: null, rule: NO_STATUTORY };
    const rawBands = x.paye_bands as Array<{ widthAnnualKobo: string | null; rateBps: number }>;
    const rule: StatutoryRule = {
      payeBands: rawBands.map(
        (b): PayeBand => ({
          widthAnnualKobo: b.widthAnnualKobo === null ? null : BigInt(b.widthAnnualKobo),
          rateBps: Number(b.rateBps),
        }),
      ),
      craFixedKobo: BigInt(x.cra_fixed_kobo),
      craMinPctBps: Number(x.cra_min_pct_bps),
      craGrossPctBps: Number(x.cra_gross_pct_bps),
      minTaxBps: Number(x.min_tax_bps),
      pensionEmployeeBps: Number(x.pension_employee_bps),
      pensionEmployerBps: Number(x.pension_employer_bps),
      nhfEmployeeBps: Number(x.nhf_employee_bps),
      nhfEnabled: Boolean(x.nhf_enabled),
      rentReliefBps: Number(x.rent_relief_bps ?? 0),
      rentReliefCapKobo: BigInt(x.rent_relief_cap_kobo ?? 0),
      exemptMonthlyKobo: BigInt(x.exempt_monthly_kobo ?? 0),
    };
    return { id: x.id as string, rule };
  }

  private async calculateRunIn(
    tx: Tx,
    tenantId: string,
    runId: string,
    explicitEmployeeIds?: string[],
  ) {
    const run = (await tx.query(`SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE`, [runId]))
      .rows[0];
    if (!run) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');
    if (!['draft', 'calculated', 'rejected'].includes(run.status as string)) {
      throw fail(
        'RUN_LOCKED',
        409,
        `Cannot recalculate a payroll run that is ${String(run.status).replace('_', ' ')}`,
      );
    }

    const endDate = periodEndDate(Number(run.period_year), Number(run.period_month));
    const stat = await this.loadStatutoryRule(tx, tenantId, endDate);
    const scopeEmpIds = explicitEmployeeIds ?? (run.employee_ids as string[] | null) ?? undefined;

    // Find eligible active employees with a salary assignment effective on period end date
    const empRes = await tx.query(
      `SELECT e.id, e.full_name, e.staff_no, e.bank_name, e.bank_account_name, e.bank_account_last4,
              e.annual_rent_kobo,
              d.name AS department_name, g.name AS designation_name,
              a.structure_id, a.base_salary, s.name AS structure_name
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         LEFT JOIN designations g ON g.id = e.designation_id
         JOIN LATERAL (
           SELECT structure_id, base_salary
             FROM employee_salary_assignments
            WHERE employee_id = e.id
              AND effective_from <= $1::date
              AND (effective_to IS NULL OR effective_to >= $1::date)
            ORDER BY effective_from DESC
            LIMIT 1
         ) a ON TRUE
         JOIN salary_structures s ON s.id = a.structure_id
        WHERE e.status IN ('active', 'on_leave')
          AND ($2::uuid IS NULL OR e.branch_id = $2)
          AND ($3::uuid IS NULL OR e.department_id = $3)
          AND ($4::uuid[] IS NULL OR e.id = ANY($4))
        ORDER BY lower(e.full_name)`,
      [endDate, run.branch_id ?? null, run.department_id ?? null, scopeEmpIds ?? null],
    );

    if (empRes.rows.length === 0) {
      throw fail(
        'NO_ELIGIBLE_EMPLOYEES',
        422,
        'No active employees with a salary assignment were found for this period and scope',
      );
    }

    // Load structure components in one query
    const structIds = [...new Set(empRes.rows.map((e) => e.structure_id as string))];
    const compRes = await tx.query(
      `SELECT l.structure_id, c.code, c.name, c.kind, c.calc_type,
              COALESCE(l.amount_override, c.default_amount) AS amount,
              COALESCE(l.percent_bps_override, c.percent_bps) AS percent_bps,
              c.percent_base, COALESCE(l.formula_override, c.formula) AS formula,
              c.is_taxable, c.is_pensionable
         FROM salary_structure_lines l
         JOIN salary_components c ON c.id = l.component_id
        WHERE l.structure_id = ANY($1::uuid[])
        ORDER BY l.sort_order, lower(c.name)`,
      [structIds],
    );
    const compsByStruct = new Map<string, ComponentInput[]>();
    for (const c of compRes.rows) {
      const sid = c.structure_id as string;
      const arr = compsByStruct.get(sid) ?? [];
      arr.push({
        code: c.code as string,
        name: c.name as string,
        kind: c.kind as 'earning' | 'deduction',
        calcType: c.calc_type as 'fixed' | 'percent' | 'formula',
        amount: BigInt(c.amount),
        percentBps: Number(c.percent_bps),
        percentBase: c.percent_base as 'basic' | 'gross',
        formula: (c.formula as string | null) ?? null,
        isTaxable: Boolean(c.is_taxable),
        isPensionable: Boolean(c.is_pensionable),
      });
      compsByStruct.set(sid, arr);
    }

    // Load run adjustments
    const adjRes = await tx.query(`SELECT * FROM payroll_adjustments WHERE run_id=$1`, [runId]);
    const adjsByEmp = new Map<
      string,
      Array<{ kind: 'earning' | 'deduction'; label: string; amount: bigint; isTaxable: boolean }>
    >();
    for (const ad of adjRes.rows) {
      const eid = ad.employee_id as string;
      const arr = adjsByEmp.get(eid) ?? [];
      arr.push({
        kind: ad.kind as 'earning' | 'deduction',
        label: ad.label as string,
        amount: BigInt(ad.amount),
        isTaxable: Boolean(ad.is_taxable),
      });
      adjsByEmp.set(eid, arr);
    }

    // Qard Hasan loans to staff, repaid through payroll: from the month repayment starts, each regular run deducts
    // the loan's monthly repayment, capped at what is still owed after deductions sitting in other unapproved runs.
    // A loan is deducted once per period: a second regular run for the same month leaves it alone.
    const qardByEmp = new Map<string, Array<{ loanId: string; loanNo: string; amount: bigint }>>();
    if (run.run_type === 'regular') {
      const qardRes = await tx.query(
        `SELECT q.id, q.loan_no, q.employee_id,
                (q.principal_kobo - q.repaid_kobo)::text AS outstanding,
                q.monthly_repayment_kobo::text AS monthly,
                COALESCE((SELECT SUM(d.amount_kobo) FROM payroll_qard_deductions d
                            JOIN payroll_runs r ON r.id = d.run_id
                           WHERE d.loan_id = q.id AND d.run_id <> $1
                             AND r.status NOT IN ('posted', 'paid', 'cancelled')), 0)::text AS pending,
                EXISTS (SELECT 1 FROM payroll_qard_deductions d
                          JOIN payroll_runs r ON r.id = d.run_id
                         WHERE d.loan_id = q.id AND d.run_id <> $1 AND r.status <> 'cancelled'
                           AND r.period_year = $2 AND r.period_month = $3) AS taken_this_period
           FROM qard_hasan_loans q
          WHERE q.status = 'active' AND q.deduct_via_payroll
            AND q.employee_id = ANY($4::uuid[])
            AND q.first_due_date <= $5::date
            AND q.monthly_repayment_kobo IS NOT NULL
          ORDER BY q.first_due_date, q.loan_no`,
        [runId, run.period_year, run.period_month, empRes.rows.map((e) => e.id as string), endDate],
      );
      for (const q of qardRes.rows) {
        if (q.taken_this_period) continue;
        const left = BigInt(q.outstanding) - BigInt(q.pending);
        const monthly = BigInt(q.monthly);
        const amount = left < monthly ? left : monthly;
        if (amount <= 0n) continue;
        const eid = q.employee_id as string;
        const arr = qardByEmp.get(eid) ?? [];
        arr.push({ loanId: q.id as string, loanNo: q.loan_no as string, amount });
        qardByEmp.set(eid, arr);
      }
    }

    await tx.query(`DELETE FROM payroll_run_items WHERE run_id=$1`, [runId]);
    await tx.query(`DELETE FROM payroll_qard_deductions WHERE run_id=$1`, [runId]);

    let totalGross = 0n;
    let totalDeductions = 0n;
    let totalNet = 0n;
    let totalPaye = 0n;
    let totalPenEmp = 0n;
    let totalPenEmpr = 0n;
    let totalNhf = 0n;

    for (const emp of empRes.rows) {
      const qard = (qardByEmp.get(emp.id as string) ?? []).map((q) => ({ ...q }));
      const slipFor = () =>
        calculatePayslip({
          baseSalary: BigInt(emp.base_salary),
          runType: run.run_type as 'regular' | 'thirteenth_month' | 'bonus',
          components: compsByStruct.get(emp.structure_id as string) ?? [],
          adjustments: [
            ...(adjsByEmp.get(emp.id as string) ?? []),
            ...qard
              .filter((q) => q.amount > 0n)
              .map((q) => ({
                kind: 'deduction' as const,
                label: `Qard Hasan repayment (${q.loanNo})`,
                amount: q.amount,
                isTaxable: false,
              })),
          ],
          statutory: stat.rule,
          annualRentKobo: emp.annual_rent_kobo ? BigInt(emp.annual_rent_kobo) : 0n,
        });
      let slip = slipFor();
      // A Qard repayment never takes pay below zero: take less this month and the rest stays owed.
      if (slip.netPay < 0n && qard.length) {
        let short = -slip.netPay;
        for (let k = qard.length - 1; k >= 0 && short > 0n; k--) {
          const cut = qard[k]!.amount < short ? qard[k]!.amount : short;
          qard[k]!.amount -= cut;
          short -= cut;
        }
        slip = slipFor();
      }
      for (const q of qard) {
        if (q.amount <= 0n) continue;
        await tx.query(
          `INSERT INTO payroll_qard_deductions (tenant_id, run_id, employee_id, loan_id, amount_kobo)
           VALUES ($1, $2, $3, $4, $5::bigint)`,
          [tenantId, runId, emp.id, q.loanId, q.amount.toString()],
        );
      }
      if (slip.netPay < 0n) {
        throw fail(
          'DEDUCTIONS_EXCEED_GROSS',
          422,
          `Deductions exceed gross pay for ${emp.full_name} (${emp.staff_no}). Reduce adjustments or deductions before calculating.`,
        );
      }

      totalGross += slip.grossPay;
      totalDeductions += slip.totalDeductions;
      totalNet += slip.netPay;
      totalPaye += slip.paye;
      totalPenEmp += slip.pensionEmployee;
      totalPenEmpr += slip.pensionEmployer;
      totalNhf += slip.nhf;

      await tx.query(
        `INSERT INTO payroll_run_items
           (id, tenant_id, run_id, employee_id, employee_name, staff_no, department_name,
            designation_name, bank_name, bank_account_name, bank_account_last4, structure_name,
            basic_pay, gross_pay, taxable_pay, pensionable_pay, paye, pension_employee,
            pension_employer, nhf, other_deductions, total_deductions, net_pay, lines_json)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)`,
        [
          randomUUID(),
          tenantId,
          runId,
          emp.id,
          emp.full_name,
          emp.staff_no,
          emp.department_name ?? null,
          emp.designation_name ?? null,
          emp.bank_name ?? null,
          emp.bank_account_name ?? null,
          emp.bank_account_last4 ?? null,
          emp.structure_name ?? null,
          slip.basicPay.toString(),
          slip.grossPay.toString(),
          slip.taxablePay.toString(),
          slip.pensionablePay.toString(),
          slip.paye.toString(),
          slip.pensionEmployee.toString(),
          slip.pensionEmployer.toString(),
          slip.nhf.toString(),
          slip.otherDeductions.toString(),
          slip.totalDeductions.toString(),
          slip.netPay.toString(),
          JSON.stringify(slip.lines),
        ],
      );
    }

    await tx.query(
      `UPDATE payroll_runs
          SET statutory_table_id=$2, status='calculated', employee_count=$3,
              total_gross=$4, total_deductions=$5, total_net=$6, total_paye=$7,
              total_pension_employee=$8, total_pension_employer=$9, total_nhf=$10, updated_at=now()
        WHERE id=$1`,
      [
        runId,
        stat.id,
        empRes.rows.length,
        totalGross.toString(),
        totalDeductions.toString(),
        totalNet.toString(),
        totalPaye.toString(),
        totalPenEmp.toString(),
        totalPenEmpr.toString(),
        totalNhf.toString(),
      ],
    );
  }

  async createRun(a: PayrollActor, i: z.infer<typeof createPayrollRunSchema>) {
    this.assertBranchAllowed(a.branchScope, i.branchId ?? null);
    // PAY-005: refuse future-dated payroll runs
    if (isFuturePeriod(i.periodYear, i.periodMonth, this.today())) {
      throw fail(
        'FUTURE_PAYROLL_PERIOD',
        422,
        `Cannot run payroll for a future month (${i.periodYear}-${String(i.periodMonth).padStart(2, '0')})`,
      );
    }
    try {
      return await this.db.forTenant(a.tenantId, async (tx) => {
        const id = randomUUID();
        const number = await nextNumber(tx, a.tenantId, 'payroll', 'PR-');
        const runType = i.runType ?? 'regular';

        const wf = await this.workflow.create(tx, a, {
          docType: 'payroll_run',
          docId: id,
          title: `Payroll ${number} (${i.periodYear}-${String(i.periodMonth).padStart(2, '0')})`,
          branchId: i.branchId ?? null,
        });

        await tx.query(
          `INSERT INTO payroll_runs
             (id, tenant_id, number, run_type, period_year, period_month, branch_id, department_id,
              project_id, employee_ids, status, workflow_id, notes, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft',$11,$12,$13)`,
          [
            id,
            a.tenantId,
            number,
            runType,
            i.periodYear,
            i.periodMonth,
            i.branchId ?? null,
            i.departmentId ?? null,
            i.projectId ?? null,
            i.employeeIds && i.employeeIds.length > 0 ? i.employeeIds : null,
            wf.id,
            i.notes?.trim() || null,
            a.userId,
          ],
        );

        await this.calculateRunIn(tx, a.tenantId, id, i.employeeIds);

        // Update workflow amount to total gross for threshold-based 2-step approval
        const totals = (await tx.query(`SELECT total_gross FROM payroll_runs WHERE id=$1`, [id]))
          .rows[0]!;
        await tx.query(`UPDATE workflow_instances SET amount=$2 WHERE id=$1`, [
          wf.id,
          totals.total_gross,
        ]);

        await this.audit.record(tx, {
          module: 'payroll',
          action: 'payroll_run_created',
          entityType: 'payroll_run',
          entityId: id,
          summary: `Payroll run ${number} created for ${i.periodYear}-${String(i.periodMonth).padStart(2, '0')}`,
        });

        return this.getRunIn(tx, id);
      });
    } catch (e) {
      if (isUnique(e, 'payroll_runs_period_scope_uniq')) {
        throw fail(
          'DUPLICATE_PAYROLL_RUN',
          409,
          `An active payroll run already exists for ${i.periodYear}-${String(i.periodMonth).padStart(2, '0')} in this scope`,
        );
      }
      throw e;
    }
  }

  async recalculateRun(a: PayrollActor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      await this.calculateRunIn(tx, a.tenantId, id);
      return this.getRunIn(tx, id);
    });
  }

  async addAdjustment(a: PayrollActor, runId: string, i: z.infer<typeof payrollAdjustmentSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const run = (
        await tx.query(`SELECT status FROM payroll_runs WHERE id=$1 FOR UPDATE`, [runId])
      ).rows[0];
      if (!run) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');
      if (!['draft', 'calculated', 'rejected'].includes(run.status as string)) {
        throw fail('RUN_LOCKED', 409, 'Adjustments can only be added before approval');
      }
      await tx.query(
        `INSERT INTO payroll_adjustments (id, tenant_id, run_id, employee_id, kind, label, amount, is_taxable, reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          randomUUID(),
          a.tenantId,
          runId,
          i.employeeId,
          i.kind,
          i.label.trim(),
          i.amount.toString(),
          i.isTaxable ?? i.kind === 'earning',
          i.reason?.trim() || null,
          a.userId,
        ],
      );
      await this.calculateRunIn(tx, a.tenantId, runId);
      return this.getRunIn(tx, runId);
    });
  }

  async deleteAdjustment(a: PayrollActor, runId: string, adjustmentId: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const run = (
        await tx.query(`SELECT status FROM payroll_runs WHERE id=$1 FOR UPDATE`, [runId])
      ).rows[0];
      if (!run) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');
      if (!['draft', 'calculated', 'rejected'].includes(run.status as string)) {
        throw fail('RUN_LOCKED', 409, 'Adjustments cannot be removed after submission');
      }
      const del = await tx.query(`DELETE FROM payroll_adjustments WHERE id=$1 AND run_id=$2`, [
        adjustmentId,
        runId,
      ]);
      if (!del.rowCount) throw fail('ADJUSTMENT_NOT_FOUND', 404, 'Adjustment not found');
      await this.calculateRunIn(tx, a.tenantId, runId);
      return this.getRunIn(tx, runId);
    });
  }

  // ---------------------------------------------------------------- workflow transitions & ledger posting (PAY-006, PAY-007, PAY-011)

  private wfActor(a: PayrollActor, fallbackPerm: string) {
    return {
      userId: a.userId,
      tenantId: a.tenantId,
      roleId: a.roleId,
      roleKey: a.roleKey,
      branchScope: a.branchScope ?? 'all',
      permissions: a.permissions ?? new Set([fallbackPerm]),
    };
  }

  async submitRun(a: PayrollActor, id: string, i: z.infer<typeof payrollDecisionSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const run = (await tx.query(`SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!run) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');
      if (!['draft', 'calculated'].includes(run.status as string)) {
        throw fail('INVALID_TRANSITION', 409, `Cannot submit a payroll run that is ${run.status}`);
      }
      if (Number(run.employee_count) === 0) {
        throw fail('EMPTY_RUN', 422, 'Calculate the payroll run before submitting for approval');
      }
      await this.workflow.transition(
        tx,
        this.wfActor(a, 'payroll:run:create'),
        run.workflow_id,
        'submit',
        {
          comment: i.comment,
        },
      );
      await tx.query(
        `UPDATE payroll_runs SET status='pending_approval', updated_at=now() WHERE id=$1`,
        [id],
      );
      return this.getRunIn(tx, id);
    });
  }

  async approveRun(a: PayrollActor, id: string, i: z.infer<typeof payrollDecisionSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const run = (await tx.query(`SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!run) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');
      if (run.status !== 'pending_approval') {
        throw fail('INVALID_TRANSITION', 409, `Cannot approve a payroll run that is ${run.status}`);
      }
      // WorkflowService enforces separation of duties (preparer != approver) and fires registerApprovedHook
      await this.workflow.transition(
        tx,
        this.wfActor(a, 'payroll:run:approve'),
        run.workflow_id,
        'approve',
        {
          comment: i.comment,
        },
      );
      return this.getRunIn(tx, id);
    });
  }

  private async postApprovedRunIn(tx: Tx, tenantId: string, runId: string, actorId: string | null) {
    const run = (await tx.query(`SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE`, [runId]))
      .rows[0];
    if (!run || run.posting_journal_id) return;

    const totalGross = BigInt(run.total_gross);
    const totalNet = BigInt(run.total_net);
    const totalPaye = BigInt(run.total_paye);
    const totalPenEmp = BigInt(run.total_pension_employee);
    const totalPenEmpr = BigInt(run.total_pension_employer);
    const totalNhf = BigInt(run.total_nhf);
    const otherDed = BigInt(run.total_deductions) - (totalPaye + totalPenEmp + totalNhf);

    const has6110 = Boolean((await tx.query(`SELECT 1 FROM accounts WHERE code='6110'`)).rowCount);

    const branchId = (run.branch_id as string | null) ?? undefined;
    const lines: Array<{
      accountKey?: string;
      accountCode?: string;
      debit?: bigint;
      credit?: bigint;
      branchId?: string;
      memo?: string;
    }> = [];

    if (totalGross > 0n) {
      lines.push({
        accountKey: 'PAYROLL_EXPENSE',
        debit: totalGross,
        branchId,
        memo: `Salaries and wages — ${run.number}`,
      });
    }
    if (totalPenEmpr > 0n) {
      lines.push({
        ...(has6110 ? { accountCode: '6110' } : { accountKey: 'PAYROLL_EXPENSE' }),
        debit: totalPenEmpr,
        branchId,
        memo: `Employer pension contribution — ${run.number}`,
      });
    }
    if (totalNet > 0n) {
      lines.push({
        accountKey: 'SALARIES_PAYABLE',
        credit: totalNet,
        branchId,
        memo: `Net salaries payable — ${run.number}`,
      });
    }
    if (totalPaye > 0n) {
      lines.push({
        accountKey: 'PAYE_PAYABLE',
        credit: totalPaye,
        branchId,
        memo: `PAYE payable — ${run.number}`,
      });
    }
    if (totalPenEmp + totalPenEmpr > 0n) {
      lines.push({
        accountKey: 'PENSION_PAYABLE',
        credit: totalPenEmp + totalPenEmpr,
        branchId,
        memo: `Pension payable (employee + employer) — ${run.number}`,
      });
    }
    if (totalNhf > 0n) {
      lines.push({
        accountKey: 'NHF_PAYABLE',
        credit: totalNhf,
        branchId,
        memo: `NHF payable — ${run.number}`,
      });
    }
    const qardDeds = (
      await tx.query(
        `SELECT loan_id, amount_kobo::text AS amount FROM payroll_qard_deductions WHERE run_id=$1`,
        [runId],
      )
    ).rows as Array<{ loan_id: string; amount: string }>;
    const qardTotal = qardDeds.reduce((t, d) => t + BigInt(d.amount), 0n);
    if (qardTotal > 0n) {
      lines.push({
        accountCode: await ensureQardStaffReceivable(tx, tenantId),
        credit: qardTotal,
        branchId,
        memo: `Qard Hasan repayments from staff — ${run.number}`,
      });
    }
    const otherNonQard = otherDed - qardTotal;
    if (otherNonQard > 0n) {
      // EMP_PAYABLE is mapped on first use (the expense-claim path does the same); a tenant that has never had a
      // claim owed to staff has no mapping yet, and posting would fail with "No account is mapped for EMP_PAYABLE".
      await ensureEmployeePayable(tx, tenantId);
      lines.push({
        accountKey: 'EMP_PAYABLE',
        credit: otherNonQard,
        branchId,
        memo: `Other payroll deductions — ${run.number}`,
      });
    }

    let journalId: string | null = null;
    if (lines.length >= 2) {
      const posted = await this.posting.post(tx, tenantId, {
        entryDate: this.today(),
        sourceType: 'payroll_run',
        sourceId: runId,
        branchId,
        currency: 'NGN',
        memo: `Payroll run ${run.number} (${run.period_year}-${String(run.period_month).padStart(2, '0')})`,
        postedBy: actorId ?? (run.created_by as string),
        lines,
      });
      journalId = posted.id;
    }

    await tx.query(
      `UPDATE payroll_runs
          SET status='posted', posting_journal_id=$2, approved_by=$3, approved_at=now(), updated_at=now()
        WHERE id=$1`,
      [runId, journalId, actorId],
    );

    // Each Qard deduction becomes a repayment on its loan; a loan paid off by it is marked repaid.
    const payDate = periodEndDate(Number(run.period_year), Number(run.period_month));
    for (const d of qardDeds) {
      const loan = (
        await tx.query(
          `SELECT principal_kobo::text AS principal, repaid_kobo::text AS repaid, status
             FROM qard_hasan_loans WHERE id=$1 FOR UPDATE`,
          [d.loan_id],
        )
      ).rows[0];
      if (!loan || loan.status !== 'active') continue;
      const owed = BigInt(loan.principal) - BigInt(loan.repaid);
      const amt = BigInt(d.amount) < owed ? BigInt(d.amount) : owed;
      if (amt <= 0n) continue;
      await tx.query(
        `INSERT INTO qard_hasan_repayments (tenant_id, loan_id, amount_kobo, paid_date, method, reference, entry_id, created_by)
         VALUES ($1, $2, $3::bigint, $4::date, 'payroll_deduction', $5, $6, $7)`,
        [tenantId, d.loan_id, amt.toString(), payDate, run.number, journalId, actorId],
      );
      const repaid = BigInt(loan.repaid) + amt;
      await tx.query(`UPDATE qard_hasan_loans SET repaid_kobo=$2::bigint, status=$3 WHERE id=$1`, [
        d.loan_id,
        repaid.toString(),
        repaid >= BigInt(loan.principal) ? 'repaid' : 'active',
      ]);
    }

    if (run.workflow_id) {
      await this.workflow.transitionSystem(tx, tenantId, run.workflow_id as string, 'post');
    }

    await this.audit.record(tx, {
      module: 'payroll',
      action: 'payroll_run_posted',
      entityType: 'payroll_run',
      entityId: runId,
      summary: `Payroll run ${run.number} approved and posted to ledger`,
    });
  }

  async rejectRun(a: PayrollActor, id: string, i: z.infer<typeof payrollDecisionSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const run = (await tx.query(`SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!run) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');
      await this.workflow.transition(
        tx,
        this.wfActor(a, 'payroll:run:approve'),
        run.workflow_id,
        'reject',
        {
          comment: i.comment || 'Rejected',
        },
      );
      await tx.query(`UPDATE payroll_runs SET status='rejected', updated_at=now() WHERE id=$1`, [
        id,
      ]);
      return this.getRunIn(tx, id);
    });
  }

  async reopenRun(a: PayrollActor, id: string) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const run = (await tx.query(`SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!run) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');
      await this.workflow.transition(
        tx,
        this.wfActor(a, 'payroll:run:create'),
        run.workflow_id,
        'reopen',
      );
      await tx.query(`UPDATE payroll_runs SET status='calculated', updated_at=now() WHERE id=$1`, [
        id,
      ]);
      return this.getRunIn(tx, id);
    });
  }

  async cancelRun(a: PayrollActor, id: string, i: z.infer<typeof payrollDecisionSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const run = (await tx.query(`SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!run) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');
      if (['posted', 'paid', 'cancelled'].includes(run.status as string)) {
        throw fail('RUN_LOCKED', 409, `Cannot cancel a payroll run that is already ${run.status}`);
      }
      await this.workflow.transition(
        tx,
        this.wfActor(a, 'payroll:run:create'),
        run.workflow_id,
        'cancel',
        {
          comment: i.comment || 'Cancelled',
        },
      );
      await tx.query(`UPDATE payroll_runs SET status='cancelled', updated_at=now() WHERE id=$1`, [
        id,
      ]);
      return this.getRunIn(tx, id);
    });
  }

  async payRun(a: PayrollActor, id: string, i: z.infer<typeof payPayrollRunSchema>) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const run = (await tx.query(`SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE`, [id]))
        .rows[0];
      if (!run) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');
      if (run.status !== 'posted') {
        throw fail(
          'INVALID_TRANSITION',
          409,
          `Only an approved and posted payroll run can be paid (currently ${run.status})`,
        );
      }

      const bankAcc =
        i.paymentAccountId ?? (await this.accountByMappingOrCode(tx, 'BANK_DEFAULT', '1110'));
      const bankCode = (await tx.query(`SELECT code FROM accounts WHERE id=$1`, [bankAcc])).rows[0]
        ?.code as string | undefined;
      if (!bankCode) throw fail('ACCOUNT_NOT_FOUND', 404, 'Payment account not found');
      const totalNet = BigInt(run.total_net);
      const branchId = (run.branch_id as string | null) ?? undefined;

      await this.workflow.transition(
        tx,
        this.wfActor(a, 'payroll:run:approve'),
        run.workflow_id,
        'pay',
        {
          comment: i.reference,
        },
      );

      let paymentJournalId: string | null = null;
      if (totalNet > 0n) {
        const posted = await this.posting.post(tx, a.tenantId, {
          entryDate: i.paymentDate ?? this.today(),
          sourceType: 'payroll_payment',
          sourceId: id,
          branchId,
          currency: 'NGN',
          memo: `Salary payment — ${run.number}${i.reference ? ` (${i.reference})` : ''}`,
          postedBy: a.userId,
          lines: [
            {
              accountKey: 'SALARIES_PAYABLE',
              debit: totalNet,
              branchId,
              memo: `Settle salaries payable — ${run.number}`,
            },
            {
              accountCode: bankCode,
              credit: totalNet,
              branchId,
              memo: `Bank disbursement — ${run.number}`,
            },
          ],
        });
        paymentJournalId = posted.id;
      }

      await tx.query(
        `UPDATE payroll_runs
            SET status='paid', payment_journal_id=$2, payment_account_id=$3, paid_at=now(), updated_at=now()
          WHERE id=$1`,
        [id, paymentJournalId, bankAcc],
      );

      await this.audit.record(tx, {
        module: 'payroll',
        action: 'payroll_run_paid',
        entityType: 'payroll_run',
        entityId: id,
        summary: `Payroll run ${run.number} marked paid`,
      });

      return this.getRunIn(tx, id);
    });
  }

  // ---------------------------------------------------------------- payslip PDF & bank CSV (PAY-009, PAY-010)

  async payslipPdf(a: PayrollActor, itemId: string): Promise<{ pdf: Buffer; filename: string }> {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT i.*, r.number AS run_number, r.status AS run_status, r.run_type,
                r.period_year, r.period_month, r.branch_id, e.user_id AS employee_user_id,
                t.name AS company_name, t.address AS company_address, t.phone AS company_phone, t.email AS company_email
           FROM payroll_run_items i
           JOIN payroll_runs r ON r.id = i.run_id
           JOIN employees e ON e.id = i.employee_id
           JOIN tenants t ON t.id = i.tenant_id
          WHERE i.id=$1`,
        [itemId],
      );
      const x = r.rows[0];
      if (!x) throw fail('PAYSLIP_NOT_FOUND', 404, 'Payslip not found');
      const canReadAllRuns = a.permissions?.has('payroll:run:read') ?? false;
      if (!canReadAllRuns) {
        if (x.employee_user_id !== a.userId) {
          throw fail('FORBIDDEN', 403, 'You can only download your own payslip');
        }
      } else {
        this.assertBranchAllowed(a.branchScope, (x.branch_id as string | null) ?? null);
      }

      return this.renderSlip(x);
    });
  }

  private async renderSlip(x: Record<string, any>): Promise<{ pdf: Buffer; filename: string }> {
    const companyLines: string[] = [];
    if (x.company_address) companyLines.push(x.company_address as string);
    if (x.company_phone) companyLines.push(x.company_phone as string);
    if (x.company_email) companyLines.push(x.company_email as string);
    const pdf = await renderPayslipPdf(
      {
        company: { name: x.company_name as string, lines: companyLines },
        runNumber: x.run_number as string,
        runStatus: x.run_status as string,
        runType: x.run_type as string,
        periodYear: Number(x.period_year),
        periodMonth: Number(x.period_month),
        employeeName: x.employee_name as string,
        staffNo: x.staff_no as string,
        departmentName: (x.department_name as string | null) ?? null,
        designationName: (x.designation_name as string | null) ?? null,
        structureName: (x.structure_name as string | null) ?? null,
        bankName: (x.bank_name as string | null) ?? null,
        bankAccountName: (x.bank_account_name as string | null) ?? null,
        bankAccountLast4: (x.bank_account_last4 as string | null) ?? null,
        grossPay: BigInt(x.gross_pay),
        totalDeductions: BigInt(x.total_deductions),
        netPay: BigInt(x.net_pay),
        pensionEmployer: BigInt(x.pension_employer),
        lines: x.lines_json as PayslipLine[],
      },
      this.clock.now(),
    );
    const filename = `payslip-${x.run_number}-${x.staff_no}.pdf`.replace(/[^A-Za-z0-9._-]/g, '-');
    return { pdf, filename };
  }

  async myPayslips(tenantId: string, userId: string) {
    return this.db.forTenant(tenantId, async (tx) => {
      const r = await tx.query(
        `SELECT i.id, r.number AS run_number, r.period_year, r.period_month, r.status,
                i.gross_pay, i.total_deductions, i.net_pay
           FROM payroll_run_items i
           JOIN payroll_runs r ON r.id = i.run_id
           JOIN employees e ON e.id = i.employee_id
          WHERE e.user_id = $1 AND r.status IN ('approved', 'posted', 'paid')
          ORDER BY r.period_year DESC, r.period_month DESC`,
        [userId],
      );
      return {
        payslips: r.rows.map((x) => ({
          id: x.id as string,
          runNumber: x.run_number as string,
          periodYear: Number(x.period_year),
          periodMonth: Number(x.period_month),
          status: x.status as string,
          grossPay: String(x.gross_pay),
          totalDeductions: String(x.total_deductions),
          netPay: String(x.net_pay),
        })),
      };
    });
  }

  async bankPaymentCsv(
    a: PayrollActor,
    runId: string,
    format: BankCsvFormat = 'nibss',
  ): Promise<{ csv: string; filename: string; missingBankCount: number }> {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const run = (
        await tx.query(
          `SELECT id, number, period_year, period_month, branch_id FROM payroll_runs WHERE id=$1`,
          [runId],
        )
      ).rows[0];
      if (!run) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');
      this.assertBranchAllowed(a.branchScope, (run.branch_id as string | null) ?? null);

      const items = await tx.query(
        `SELECT i.staff_no, i.employee_name,
                COALESCE(NULLIF(btrim(e.bank_name), ''), i.bank_name) AS bank_name,
                COALESCE(NULLIF(btrim(e.bank_account_name), ''), i.bank_account_name) AS bank_account_name,
                i.net_pay,
                e.bank_account_no_enc
           FROM payroll_run_items i
           JOIN employees e ON e.id = i.employee_id
          WHERE i.run_id=$1 AND i.net_pay > 0
          ORDER BY lower(i.employee_name)`,
        [runId],
      );

      const narration = `Salary ${run.period_year}-${String(run.period_month).padStart(2, '0')} (${run.number})`;
      let missingBankCount = 0;
      const csv = buildBankPaymentCsv(
        items.rows.map((x) => {
          const accountNumber = this.decryptBankNo(x.bank_account_no_enc as Buffer | null);
          if (!accountNumber || !x.bank_name) missingBankCount++;
          return {
            staffNo: x.staff_no as string,
            employeeName: x.employee_name as string,
            bankName: (x.bank_name as string | null) ?? '',
            accountName: (x.bank_account_name as string | null) ?? (x.employee_name as string),
            accountNumber,
            netPayKobo: BigInt(x.net_pay),
            narration,
          };
        }),
        format,
      );

      await this.audit.record(tx, {
        module: 'payroll',
        action: 'bank_file_exported',
        category: 'data',
        entityType: 'payroll_run',
        entityId: runId,
        summary: `Exported ${format.toUpperCase()} bank payment CSV for ${run.number}`,
      });

      return {
        csv,
        filename: `${run.number}-bank-${format}.csv`.replace(/[^A-Za-z0-9._-]/g, '-'),
        missingBankCount,
      };
    });
  }

  async emailPayslips(
    a: PayrollActor,
    runId: string,
    opts: { itemIds?: string[]; onlyUnsent?: boolean } = {},
  ) {
    return this.db.forTenant(a.tenantId, async (tx) => {
      const run = (
        await tx.query(
          `SELECT r.id, r.number, r.status, r.period_year, r.period_month, r.branch_id, t.name AS company_name
             FROM payroll_runs r JOIN tenants t ON t.id = r.tenant_id
            WHERE r.id=$1`,
          [runId],
        )
      ).rows[0];
      if (!run) throw fail('PAYROLL_RUN_NOT_FOUND', 404, 'Payroll run not found');
      this.assertBranchAllowed(a.branchScope, (run.branch_id as string | null) ?? null);
      if (!['approved', 'posted', 'paid'].includes(run.status as string)) {
        throw fail(
          'INVALID_TRANSITION',
          409,
          'Approve the payroll run before emailing payslips to employees',
        );
      }

      const items = await tx.query(
        `SELECT i.*, r.number AS run_number, r.status AS run_status, r.run_type, r.period_year, r.period_month,
                t.name AS company_name, t.address AS company_address, t.phone AS company_phone, t.email AS company_email,
                COALESCE(NULLIF(trim(e.email), ''), u.email) AS to_email
           FROM payroll_run_items i
           JOIN payroll_runs r ON r.id = i.run_id
           JOIN tenants t ON t.id = i.tenant_id
           JOIN employees e ON e.id = i.employee_id
           LEFT JOIN users u ON u.id = e.user_id
          WHERE i.run_id=$1
            AND ($2::uuid[] IS NULL OR i.id = ANY($2::uuid[]))
            AND (NOT $3::boolean OR i.payslip_emailed_at IS NULL)
          ORDER BY lower(i.employee_name)`,
        [runId, opts.itemIds?.length ? opts.itemIds : null, opts.onlyUnsent === true],
      );
      if (opts.itemIds?.length && items.rowCount !== new Set(opts.itemIds).size)
        throw fail('PAYSLIP_NOT_FOUND', 404, 'Payslip not found in this run');

      const fmt = (kobo: string) =>
        `NGN ${(Number(kobo) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      const period = new Date(
        Date.UTC(Number(run.period_year), Number(run.period_month) - 1, 1),
      ).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      let sent = 0;
      const skippedNoEmail: string[] = [];
      const failed: string[] = [];

      for (const item of items.rows) {
        const email = (item.to_email as string | null)?.trim();
        if (!email) {
          skippedNoEmail.push(item.employee_name as string);
          continue;
        }
        try {
          const { pdf, filename } = await this.renderSlip(item);
          await this.mail.send({
            to: email,
            kind: 'notification',
            brand: { name: run.company_name as string },
            subject: `Your payslip for ${period}`,
            text: [
              `Hello ${item.employee_name},`,
              '',
              `Your payslip for ${period} (${run.number}) from ${run.company_name} is attached.`,
              '',
              `Gross pay: ${fmt(String(item.gross_pay))}`,
              `Total deductions: ${fmt(String(item.total_deductions))}`,
              `Net pay: ${fmt(String(item.net_pay))}`,
              '',
              'If anything on it looks wrong, please speak to whoever runs payroll.',
            ].join('\n'),
            token: item.id as string,
            attachments: [{ filename, contentType: 'application/pdf', content: pdf }],
          });
          await tx.query(`UPDATE payroll_run_items SET payslip_emailed_at = now() WHERE id=$1`, [
            item.id,
          ]);
          sent++;
        } catch {
          // the provider's words can carry the address; name only the employee
          failed.push(item.employee_name as string);
        }
      }

      if (sent > 0)
        await this.audit.record(tx, {
          module: 'payroll',
          action: 'payslips_emailed',
          entityType: 'payroll_run',
          entityId: runId,
          summary:
            items.rowCount === 1 && sent === 1
              ? `Emailed ${items.rows[0].employee_name}'s payslip for ${run.number}`
              : `Emailed ${sent} payslip${sent === 1 ? '' : 's'} for ${run.number}`,
        });

      return { sent, skippedNoEmail: skippedNoEmail.length, noEmail: skippedNoEmail, failed };
    });
  }
}
