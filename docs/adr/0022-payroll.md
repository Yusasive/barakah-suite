# ADR 0022: Payroll Engine, Safe Formulas, Statutory Tables & Ledger Integration (M4-S3)

- **Status**: Accepted
- **Date**: 2026-11-23
- **Milestone**: M4-S3 (PRD `PAY-001` – `PAY-014`)

## Context

Barakah Suite needs a Nigerian-compliant multi-tenant payroll engine that eliminates v1 defects (duplicate and future-dated payroll runs, unverified hardcoded tax rates, self-approved payrolls, and manual ledger reconciliation) while maintaining integer-kobo precision and strict separation of duties.

## Decision

1. **Safe Recursive-Descent Formula Parser (`PAY-001`)**:
   - Salary component formulas (`basic * 0.10`, `min(basic * 0.15, 5000000)`) are evaluated by a pure recursive-descent arithmetic parser in `apps/api/src/payroll/payroll.logic.ts`.
   - `eval` and `new Function` are never used. Expressions are bounded in length (300 chars) and nesting depth (16), and only allow `+ - * / ( )`, numeric literals, named variables, and `min`/`max`/`round`.

2. **Versioned Statutory Tables (`PAY-003`)**:
   - Nigerian PITA PAYE bands, Consolidated Relief Allowance (CRA), 1% minimum tax floor, PRA 2014 Pension (8% employee / 10% employer of pensionable pay), and NHF (2.5% of basic) are stored as effective-dated rows in `statutory_tables`.
   - Default tables are seeded lazily with `is_verified = FALSE` and visibly flagged *"To be confirmed by your tax adviser"* until an accountant verifies them.

3. **Period & Duplicate Guards (`PAY-004`, `PAY-005`)**:
   - Future-dated runs (strictly after current Africa/Lagos month) are refused with `422 FUTURE_PAYROLL_PERIOD`.
   - A partial unique index `payroll_runs_period_scope_uniq` enforces at most one non-cancelled run per `(tenant_id, run_type, period_year, period_month, branch_id, department_id)`.

4. **Frozen Payslip Snapshots (`PAY-002`, `PAY-009`)**:
   - Each `payroll_run_items` row snapshots employee details, bank metadata, amounts, and `lines_json` at calculation time so later edits to salary structures or statutory tables never alter historical runs.

5. **Unified Approval Workflow & Double-Entry Ledger Posting (`PAY-007`, `PAY-011`)**:
   - Runs are registered in `WorkflowService` (`payroll_run`), enforcing separation of duties (preparer cannot approve).
   - A `registerApprovedHook('payroll_run', ...)` atomically posts the payroll journal on approval:
     - DR `6100` Salaries and Wages (`total_gross`)
     - DR `6110` Employer Pension Contribution (`total_pension_employer`)
     - CR `2440` Salaries Payable (`total_net`)
     - CR `2410` PAYE Payable (`total_paye`)
     - CR `2420` Pension Payable (`total_pension_employee + total_pension_employer`)
     - CR `2430` NHF Payable (`total_nhf`)
     - CR `2150` Other Deductions Clearing (`other_deductions`, if any)
   - Marking a posted run as paid posts DR `2440` Salaries Payable / CR Bank (`total_net`).

6. **Encrypted Bank Export (`PAY-010`)**:
   - Bank transfer CSVs (NIBSS, GTBank, Zenith, Access) decrypt `employees.bank_account_no_enc` on the fly under `payroll:run:export` and write an audit log entry.
