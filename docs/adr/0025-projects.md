# ADR 0025: Projects, Unified Statuses, Budget Ceilings & Ledger Rollups (M4-S6)

- **Status**: Accepted
- **Date**: 2026-11-24
- **Milestone**: M4-S6 (PRD `PRJ-001` – `PRJ-007`)

## Context

In v1, project records carried inconsistent statuses (`Draft`, `Submitted`) outside the filter list, lacked budget sanity limits (allowing a ₦100B typo), and did not roll up actual costs and revenues from accounting documents.

## Decision

1. **Single Unified Status List (`PRJ-001`)**:
   - `PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'completed', 'cancelled']` is defined once in `@barakah/contracts`, enforced by a Postgres `CHECK` constraint, and reused in all UI forms and filters.

2. **Configurable Positive Budget Ceiling (`PRJ-007`)**:
   - `projects.budget` enforces `budget > 0`, and `tenants.project_budget_ceiling` defaults to ₦1,000,000,000 (`100_000_000_000` kobo). Projects exceeding the ceiling are refused with `422 BUDGET_EXCEEDS_CEILING`.

3. **Operational & Ledger Linking (`PRJ-002`, `PRJ-003`, `PRJ-006`)**:
   - Added `project_id` with composite `(tenant_id, project_id)` foreign keys to `sales_invoices`, `bills`, `expense_claims`, `requisitions`, and `payroll_runs`.
   - Linking a document updates both the source document and its posted `journal_lines.project_id`, keeping project profitability and budget-vs-actual reports reconciled with the general ledger.

4. **Tasks, Milestones & Integer-Precision Timesheets (`PRJ-004`, `PRJ-005`)**:
   - `project_tasks` computes delivery progress percentage (`done / total`).
   - `project_timesheets` stores `hours_hundredths` (integer hundredths of an hour) and `hourly_rate` (kobo) so labour costs feed project totals and budget categories without floating-point drift.
