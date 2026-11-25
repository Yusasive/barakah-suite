# ADR 0024: Fixed Assets Register, Idempotent Depreciation & Disposal Ledger Postings (M4-S5)

- **Status**: Accepted
- **Date**: 2026-11-24
- **Milestone**: M4-S5 (PRD `FA-001` – `FA-009`)

## Context

Businesses need a fixed assets register that keeps physical tracking (custodian, branch, location, serial number, photos, transfers, maintenance) strictly reconciled with the general ledger (`1600` Fixed Assets at Cost, `1610` Accumulated Depreciation, `6500` Depreciation Expense).

## Decision

1. **Categories with Inheritable Defaults (`FA-002`)**:
   - `asset_categories` store default `depreciation_method` (`straight_line` | `reducing_balance`), `useful_life_months`, `residual_value_bps`, and optional custom ledger account overrides (`asset_account_id`, `accum_dep_account_id`, `dep_expense_account_id`).
   - Assets inherit category defaults at creation time and may override them.

2. **Integer-Kobo Depreciation Engine (`FA-003`)**:
   - Straight-line: `roundHalfUp((cost - residual) / usefulLifeMonths)`.
   - Reducing balance: double-declining monthly rate `roundHalfUp((netBookValue * 2) / usefulLifeMonths)`.
   - Clamped to remaining depreciable base so Net Book Value never drops below `residual_value`.

3. **Idempotent Monthly Depreciation Run (`FA-004`)**:
   - `depreciation_runs` enforces `UNIQUE (tenant_id, period_year, period_month)`.
   - Re-running a completed period returns the existing run (`replayed: true`) without posting duplicate journal entries.
   - Posts one balanced journal (`DR 6500` Depreciation Expense / `CR 1610` Accumulated Depreciation, grouped by account).

4. **Capitalisation, Maintenance & Disposal Postings (`FA-005`, `FA-006`, `FA-007`)**:
   - Manual capitalisation posts `DR 1600 / CR Bank (1110)` (or chosen contra account); bill-purchased assets link `bill_id` without double-posting.
   - Maintenance with `cost > 0` posts either `DR 1600 / CR Bank` (when `capitalise = true`, also adding to `purchase_cost`) or `DR 6300 / CR Bank` (when expensed).
   - Disposal/write-off derecognises `purchase_cost` and `accumulated_depreciation`, debits proceeds (`1110`), and books exact gain (`CR 4100`) or loss (`DR 6500`).
