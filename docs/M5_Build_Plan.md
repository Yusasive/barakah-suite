# Milestone 5 build plan: Barakah Amanah Index (BAI), AFCR & Barakah Vendor Network

Order of work for Milestone 5, covering the **Barakah Amanah Index & Amanah Financing Compliance Record** (Revised Board Proposal, Dec 2026) and the **Barakah Vendor Network / Vendor Database & Management Portal** (PRD v1.0, 1 Dec 2026).

Every slice delivers numbered SQL migrations (`0053_...` onward) with `ENABLE` + `FORCE ROW LEVEL SECURITY`, shared Zod contracts in `packages/contracts`, NestJS API modules + background jobs, automated unit/isolation tests, and Sovereign Editorial Fintech screens across `apps/web` and `apps/admin`.

| Slice | Module | Scope | Done when |
|---|---|---|---|
| M5-S1 | Shared KYC & Verification (`KYC`) | Migration `0053_kyc_and_amanah_index.sql`; 6 weighted verification items (`business_profile` 3, `owner_nin` 5, `cac_registration` 7, `tax_id` 5, `business_address` 5, `bank_bvn` 5 = 30 pts); document attachment refs, status lifecycle (`not_submitted`, `pending`, `approved`, `rejected`, `expired`, `revoked`); tenant submission UI; Admin `/kyc` review queue with approve/reject/request-docs & immutable audit log | Approved KYC feeds both BAI (30 pts) and Vendor Network visibility without duplicate records; incomplete/expired/revoked mandatory KYC caps BAI at 74 |
| M5-S2 | Barakah Amanah Index (`BAI`) | Pure deterministic `40–30–30` scoring engine (`amanah-scoring.ts`): rolling 90-day / 12-week income (15) & expenditure (15) consistency + record quality (10), virtual account inflows (12), outflows (12) & reconciliation (6), approved KYC (30); excludes drafts/cancelled/duplicates; documented inactive weeks; unrounded eligibility (`>= 75` for 30 consecutive days + 90-day history); daily snapshot persistence & `JobsController` tick; `/amanah` gauge & pillar breakdown UI with mandatory Section 17 notice | Unit tests pass every board-proposal scenario (8/12 weeks = 10 pts, KYC cap 74, no-KYC max 70, streak reset, unrounded 74.9 vs 75.0); daily recalculation is idempotent |
| M5-S3 | Financing Compliance (`AFCR`) & Funding | Partner institutions, financing applications & non-punitive rejection outcomes, disbursed facilities, repayment schedules, verified instalments, non-stacking overdue deduction bands (`-5` to `-50`), multi-facility max-severity rule, recovery countdowns (`30–180` days), disputes, secondary-approval manual overrides, 7 compliance classifications (`First-Time Applicant` → `Distinguished` / `Under Recovery` / `Restricted`); Admin `/funding` console & customer financing ledger | Active arrears independently lock applications regardless of score; resolution lifts deduction while preserving recovery lock; manual adjustments require secondary approval & audit trail |
| M5-S4 | Vendor Network Core (`VND-1`) | "One organisation, two subscriptions": extend `billing` for independent Vendor tiers (Basic ₦2,800 / Standard ₦7,000 / Premium ₦14,000 + configurable 20% ERP loyalty discount, 7-day grace period); vendor profiles & product catalogues; ERP Inventory `publishToVendorNetwork` auto-sync (hide at zero stock, restore on restock, zero exposure of private costs/margins); `Accounting > Suppliers > Vendor Database` discovery, filters & deduplicated **Add to Suppliers**; Admin `/vendors` visibility & moderation console | Strict visibility invariant enforced across search, featured, API & direct links (`approved KYC AND active/grace sub AND no restriction AND >= 1 available item`); ERP/Vendor subscriptions operate independently |
| M5-S5 | Vendor Engagement & Intelligence (`VND-2`) | Quotation requests (`New → Viewed → Responded → Accepted/Declined → Closed`); transaction-verified 5-criterion reviews (one per eligible bill/receipt/quotation, no vendor deletion, moderated with reason); earned credibility badges vs labelled `Featured Vendor`; complaints investigation workflow; configurable ranking weights (`40/25/15/10/10`); vendor & admin analytics; independent vendor → ERP upgrade flow | Self-reviews & unverified reviews blocked; explicit buyer sort overrides tier weighting; vendor upgrade preserves ratings, catalogue & history |

## Architecture & governance rules

- **Single Organisation Identity**: One `tenants` row (`ORG-*`) owns both ERP and Vendor Network entitlements and shares one approved `kyc_verifications` record. No duplicate organisations or logins.
- **Row-Level Security & Privacy**: Every tenant-owned table enforces `ENABLE` + `FORCE ROW LEVEL SECURITY` (`barakah_app` isolated by `app.tenant_id`, `barakah_platform` read-only/admin scoped). Private purchase costs, margins, and raw KYC documents are never returned on public or cross-tenant discovery APIs.
- **Deterministic Calculations**: BAI scores, AFCR deductions, compliance locks, and Vendor visibility rules are calculated automatically from verified records — never subjective ratings. Any manual compliance correction requires documented evidence, reason, secondary approval (`workflow`), and an immutable `audit` entry.
- **Zero-Denominator & Edge Cases (BAI)**:
  - Rolling window: 90 calendar days partitioned into 12 ISO-aligned 7-day weeks ending on `snapshot_date`.
  - `eligible_weeks = max(0, 12 - documented_inactive_weeks)`. If `eligible_weeks === 0`, consistency points default to `0` (never `NaN`/`Infinity`).
  - Virtual account share: if total actual business payments in a direction equal `0`, direction points = `0` (cannot earn points on zero activity).
  - Eligibility always evaluates the **unrounded** effective score (`>= 75.0000`).
- **Mandatory Customer Notice**: Displayed on the Amanah Index dashboard, application screen, and pre-submission confirmation verbatim per Section 17 of the Board Proposal.

## Where each slice stands

- **M5-S1 (Shared KYC) & M5-S2 (BAI Core Engine & UI):** in progress — migration `0053_kyc_and_amanah_index.sql`, shared contracts `packages/contracts/src/amanah.ts`, pure scoring engine + unit tests `apps/api/src/amanah/amanah-scoring.ts`, API module `apps/api/src/amanah/`, daily cron wiring in `JobsController`, and `/amanah` Sovereign Editorial Fintech dashboard in `apps/web`.
- **M5-S3 (AFCR & Funding Console):** planned next (migration `0054_financing_compliance.sql`).
- **M5-S4 (Vendor Network Core):** planned (migration `0055_vendor_network.sql`).
- **M5-S5 (Vendor Engagement & Analytics):** planned (migration `0056_vendor_engagement.sql`).
