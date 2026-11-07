# Milestone 3 build plan: core platform

Order of work, with the checklist item each slice satisfies (Milestone Plan section 5). Each slice ends with passing automated tests before the next starts.

| Slice | Scope | Done when |
|---|---|---|
| S1 | API skeleton: configuration, request context, structured logging, RFC 7807 errors, health checks, database access with tenant-scoped transactions | API starts, health is green, a tenant-scoped transaction cannot see another tenant |
| S2 | Ledger core: accounts, fiscal periods, journal entries and lines, balance, immutability and open-period triggers, posting engine with idempotency and reversal | Trial balance always balances; a closed period rejects entries; a posted entry can only be reversed |
| S3 | Identity: register, verify email, login, refresh rotation, two-factor, sessions, tenant provisioning | A new user can sign up, verify, create a company and log in |
| S4 | Access control and trust: roles and permissions, branch scope, workflow engine, audit log, notifications | A user without a permission cannot use the feature; creator cannot approve |
| S5 | Plans and billing: plan catalogue, trial and subscription states, Paystack with signed, idempotent webhooks and hourly reconciliation, settlement snapshot | A replayed webhook never activates twice |
| S6 | Accounting documents: invoices, payments, credit notes, quick sale, requisitions, waybills, bank statement import and reconciliation, reports, PDF and Excel export | Invoice and receipt post correctly; reports match reference examples |
| S7 | Web apps from the M2 designs: tenant app, admin console shell, public site | The M2 journeys run against the real API |
| S8 | Staging on AWS with Terraform, monitoring, deployment runbooks | Staging reachable over HTTPS; CI green |

## Rules for every slice

- Tests first for money, ledger, isolation and permission rules. Property-based tests where an invariant exists (for example, debits equal credits).
- No feature merges with a table that lacks row-level security (enforced by `apps/api/test/rls.test.ts`).
- Money is integer kobo everywhere (`Money` in `@barakah/contracts`).
- Changes to the database are new numbered migrations, never edits to an applied one.
- Anything outside the Milestone Plan is a change request, not a quiet addition.

## Needed from the Client during M3

Paystack test and live keys, a domain with DNS access, AWS account authority, email sending domain access, and confirmation of plan prices, trial length and grace period.
