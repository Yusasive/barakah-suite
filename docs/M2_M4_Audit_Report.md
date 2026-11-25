# Barakah Suite v2 — M2–M4 Deep Audit & Readiness Report

**Audit date:** 2026-11-24  
**Scope:** Milestones 2, 3, and 4 (Core Platform, Accounting, Web/Admin/Site, Inventory, HR, Payroll, CRM, Fixed Assets, Projects)  
**Baseline:** All 42 database migrations (`0001`–`0042`) applied cleanly; `pnpm typecheck` passing (7/7 workspace packages); M4 & security Vitest suites green.

---

## 1. Immediate Bugs & Laps (Fix First)

- [x] **P0 · `pg` `DATE` string-slice bug in CRM & Payroll**  
  Calling `String(col).slice(0, 10)` on a PostgreSQL `DATE` column (returned by `node-postgres` as a JS `Date`) produces `"Tue Nov 24"` instead of `"2026-11-24"`.
  - `apps/api/src/crm/crm.service.ts:66` (`expected_close_date`)
  - `apps/api/src/payroll/payroll.service.ts:597` (`statutory_tables.effective_from`)
  - **Fix:** Use a shared `isoDate()` helper (or `::text` in SQL), matching the fix already applied in `assets.service.ts` and `projects.service.ts`.

- [x] **P0 · Missing `ParseUUIDPipe` on 16 Payroll endpoints**  
  `apps/api/src/payroll/payroll.controller.ts` (lines 53–228) omits `ParseUUIDPipe` on `@Param('id')`, `@Param('adjustmentId')`, and `@Param('itemId')`. Malformed IDs reach Postgres and crash with an unhandled `22P02` **500** instead of **400**.
  - **Fix:** Apply `new ParseUUIDPipe()` to all UUID route params in `PayrollController`.

- [x] **P1 · Attachment size limit mismatch (`DOC-001`)**  
  `apps/api/src/files/upload-policy.ts` permits **10 MB** per PRD `DOC-001`, but `apps/api/src/attachments/attachments.service.ts` hardcodes **5 MB** (`5 * 1024 * 1024`) and `MAX_ATTACHMENT_BASE64 = 7_200_000`.
  - **Fix:** Align `attachments.service.ts` and body size limit to 10 MB (`MAX_ATTACHMENT_BASE64 = 14_000_000`).

---

## 2. Security, Tenancy & Access Control

### Strengths
- Forced PostgreSQL RLS (`ENABLE` + `FORCE`) and composite `(tenant_id, ...)` foreign keys across all tenant tables (verified by `apps/api/test/rls.test.ts`).
- Separate staff realm for Admin Console (`apps/admin`: own DB role, signing key, cookie, mandatory 2FA).
- Magic-byte file upload inspection blocking disguised executables and SVG scripts (`upload-policy.ts`).
- Spreadsheet formula-injection neutralization on CSV exports.
- Separation of duties enforced on approval workflows (creator cannot approve).
- `:export` permission checks enforced across Accounting, Inventory, HR, Payroll, CRM, Fixed Assets, and Projects.

### Gaps to Close
- [x] **Branch-scope parity on Inventory & HR single-record GETs and reports**  
  `Assets` and `Projects` enforce `branchScope` across all detail, mutation, and report endpoints. `Inventory` (`getStockEntry`, `stockBalance`, `stockLedger`) and `HR` (`getEmployee`, `employeeLeaveBalances`, `headcount`, `attendanceSummary`) currently only filter list endpoints — a branch-restricted user can fetch another branch's record by UUID.
- [x] **Malware scanning (`DOC-002`)**  
  Wired pluggable `MalwareScanner` (`none` | `eicar` | `clamav` TCP `INSTREAM`) into `AttachmentsService` and the outbox worker (`attachment.uploaded`), with download gating (`423`/`409`), byte wiping on quarantine, security audit logging, uploader notification, and UI status badges.
- [x] **Blob storage scaling**  
  Wired pluggable `BlobStorage` (`ATTACHMENT_STORAGE=db | s3`) with zero-dependency AWS SigV4 signing & pre-signed URLs for AWS S3, Cloudflare R2, and MinIO (`0043_attachments_storage_and_scan.sql`).

---

## 3. Accounting & Cross-Module Integration

### Strengths
- Immutable append-only `journal_entries` / `journal_lines` with DB-level balance and open-period triggers.
- Weighted-average inventory costing with `FOR UPDATE` item-ID ordering to prevent overselling and deadlocks.
- Idempotent monthly depreciation with monotonic period enforcement and balanced disposal gain/loss journals.
- Payroll accrual + payment posting with strict separation of duties and statutory table versioning.
- Live project profitability and category budget-vs-actual rolling up from timesheets, posted bill lines, posted expenses, requisitions, and payroll runs.

### Gaps to Close
- [x] **UoM conversions on Sales & Purchases (`INV-003`)**  
  Added optional `uomId` to `lineSchema` (shared by Sales & Purchases) and wired automatic UoM-to-base conversion in `StockService.record()` via `InventoryService.conversionFactorToBase()`.
- [x] **Direct `projectId` tagging at document creation (`PRJ-002`)**  
  Added optional `projectId` to `invoiceSchema`, `billSchema`, `expenseSchema`, `requisitionSchema`, and `createPayrollRunSchema`, persisted `project_id` on insert across all 5 services, and added Project pickers on Invoice, Bill, Expense, and Payroll Run forms.
- [x] **Inventory ↔ Ledger reconciliation check**  
  Surfaced prominent variance warning banner on `/inventory/reports` whenever stock valuation diverges from the Inventory control account (`1400`).
- [x] **Unverified statutory table warning banner (`PAY-003`)**  
  Warning banner on Payroll Run detail now links directly to `/payroll/statutory` so accountants can verify Nigerian statutory rates before filing.

---

## 4. Product & PRD Completeness (M2 → M4)

| Area | Status | Open Items |
|---|---|---|
| **M2 / M3 Core Platform** | ~95% | • **Paystack live/test key run:** Only the dev stand-in payment adapter has been exercised (`docs/M3_Build_Plan.md`).<br>• **S8 AWS Staging:** Terraform, Dockerfiles, and runbooks are written & locally rehearsed, not yet applied (awaiting client AWS account, DNS, email sending domain).<br>• **Admin Console (`apps/admin`):** Staff auth, 2FA, companies, requests, audit, referrals, approvals are built; operational billing/analytics/feature-flag screens are slated for M5. |
| **M4-S1 · Inventory** | **P0 100%** | • `INV-010` *(P1)* Stocktake count sheets & variance posting. |
| **M4-S2 · HR** | **P0 100%** | • `HR-009` *(P1)* Appraisals (cycles, goals, ratings, sign-off).<br>• `HR-010` *(P1)* Staff loans & salary advances auto-deducted in payroll.<br>• `HR-011` *(P1)* Employee exit workflow & clearance checklist.<br>• `HR-014` *(P1)* Unified Employee Self-Service portal (`/payroll/my-payslips` is live; extend to profile, leave, attendance). |
| **M4-S3 · Payroll** | **P0 100%** | • All P0 & P1 (`PAY-014` 13th-month & bonus runs) complete. |
| **M4-S4 · CRM** | **P0 100%** | • All P0 & P1 (`CRM-005` overdue activity dashboard + reminder handler, `CRM-008` reports) complete. |
| **M4-S5 · Fixed Assets** | **P0 100%** | • All P0 & P1 (`FA-007` maintenance log, due dashboard card & reminder handler, `FA-009` transfers) complete. |
| **M4-S6 · Projects** | **P0 100%** | • All P0 & P1 (`PRJ-001..007`, direct `projectId` tagging, task owners, timesheets, profitability) complete. |
| **PRD 8.8 · Budgeting** | Not started *(P1)* | • `BUD-001..005` Company-wide budgeting by account/department/branch with ledger variance & threshold alerts. |

---

## 5. Testing, QA & Performance

- [x] **Browser E2E coverage for M4 (`apps/web/e2e/`)**  
  Added `apps/web/e2e/journey-m4-operations.spec.ts` covering Inventory, HR, Payroll, CRM, Fixed Assets, and Projects end-to-end journeys.
- [x] **Property-based tests (`fast-check`)**  
  Added `fast-check` invariants to `apps/api/test/hr.logic.test.ts` and `apps/api/test/projects.logic.test.ts` (all M4 logic suites now have property-based coverage).
- [x] **Pagination on Assets & Projects lists**  
  Added `limit`/`offset`/`more` pagination to `GET /assets` and `GET /projects`, and wired `<Pager />` on `/assets` and `/projects`.
- [x] **Composite indexes for project rollups**  
  Added `apps/api/db/migrations/0044_project_rollup_indexes.sql` with partial composite indexes on `(tenant_id, project_id, status)` across all 6 project-linked tables.

---

## 6. Recommended Execution Order

1. **Phase A — Quick Bugfix & Security Parity Pass** — **DONE**
   - [x] Fix `pg` `DATE` bugs in `crm.service.ts` and `payroll.service.ts`.
   - [x] Add `ParseUUIDPipe` to all 16 `payroll.controller.ts` params.
   - [x] Align attachment limit to 10 MB (`DOC-001`).
   - [x] Enforce `branchScope` on `Inventory` and `HR` single-record GETs and reports.
2. **Phase B — M4 E2E Verification** — **DONE**
   - [x] Added Playwright E2E spec (`apps/web/e2e/journey-m4-operations.spec.ts`) covering `/inventory`, `/hr`, `/payroll`, `/crm`, `/assets`, and `/projects`.
3. **Phase C — Commit & Tag Milestone 4** — **NEXT**
   - [ ] Clean commit of all M4 work (`0035`–`0044` + hardening + audit fixes) before starting M5 or client staging deployment (`S8` + live Paystack keys).
4. **Phase D — Client Staging & P1 Roadmap**
   - [ ] Apply AWS staging Terraform (`S8`) and verify Paystack with live test keys once client credentials/domain are ready.
   - [ ] Prioritize optional P1 modules as needed (Stocktake, Staff Loans, Appraisals, Exit workflow, Company-wide Budgeting).
