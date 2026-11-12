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
| S7 | Web apps from the M2 designs: tenant app, admin console shell, public site | The M2 journeys run against the real API. The admin console shell (S7d) is the staff sign-in and the console frame; the working screens behind it are M5 (see ADR 0019) |
| S8 | Staging on AWS with Terraform, monitoring, deployment runbooks | Staging reachable over HTTPS; CI green |

## Rules for every slice

- Tests first for money, ledger, isolation and permission rules. Property-based tests where an invariant exists (for example, debits equal credits).
- No feature merges with a table that lacks row-level security (enforced by `apps/api/test/rls.test.ts`).
- Money is integer kobo everywhere (`Money` in `@barakah/contracts`).
- Changes to the database are new numbered migrations, never edits to an applied one.
- Anything outside the Milestone Plan is a change request, not a quiet addition.

## Needed from the Client during M3

Paystack test and live keys, a domain with DNS access, AWS account authority, email sending domain access, and confirmation of plan prices, trial length and grace period.

## Where each slice stands

This is the running record that used to sit in the README's status table. The table above says what each slice is for and when it counts as done; this says where it actually is. Detail for each decision is in the numbered notes in [adr/](adr/).

- S1 to S5: S1 API skeleton, S2 ledger, S3 identity, S4 access control and trust (permissions, audit log, roles and users, approval workflow, notifications, rate limits and request hardening), S5 plans and billing (plans, trial, Paystack checkout and signed webhooks, upgrades and scheduled downgrades, read-only lapse, user limits, reminders, settlement snapshot; the Paystack adapter still needs a run with live test keys).
- S6a contacts, sales invoices, receipts, credit notes, customer statements and receivables ageing.
- S6b bills, supplier payments with approval, supplier credit notes, payables ageing and requisitions paid in one click.
- S6c quick sale (invoice, ledger and receipt in one step, with the day's cash-up) and waybills (never send more than was sold, partial delivery).
- S6d bank accounts, statement import (CSV), matching, booking bank charges, reconciliation (save, finish, reopen), transfers, cash and bank books.
- S6e financial reports (trial balance, profit and loss, balance sheet, VAT summary, general ledger), Excel and PDF export of every report, printable invoices, receipts, credit notes and waybills, and customer share links with e-mail.
- S6 is complete.
- S7a the business web app: design system as `@barakah/ui`, sign-up, e-mail confirmation, log-in, password reset, invitations, permission-aware shell, dashboard, customers, invoices (create, issue, pay, PDF, share link) and the public invoice page, with browser tests of design journey 1.
- S7b (part 1): plan and billing with checkout, upgrades, scheduled downgrades and billing history (design journey 2), quick sale with change and the day's takings, and the six main reports with Excel and PDF export; a development-only stand-in payment page for the fake provider.
- S7b (part 2): users and roles (invite, change role, deactivate, custom roles), approvals inbox, notifications with e-mail choices, profile with two-step sign-in and sessions; a wrong password or code no longer signs the person out, and the API survives dropped database connections.
- S7b (part 3): suppliers, bills (record, edit, record in the books, cancel), payments to suppliers through the approval workflow, and a chart-of-accounts read endpoint for choosing a bill line's cost account.
- S7b (part 4): requisitions (raise, approve, pay) and waybills (from an issued invoice, dispatch, confirm delivery in part).
- S7b (part 5): receipts (record, apply what is left to a later invoice), credit notes (draft, issue) and the customer page with its statement and Excel/PDF export.
- S7b (part 6): banking: cash and bank balances, bank accounts, transfers, cash and bank books with export, CSV statement import, automatic and suggested matching, recording bank charges, and reconciliation. This completes S7b.
- S7c (part 1): the public site (home, what it does, pricing from live plan data, contact and demo requests stored through a rate-limited public endpoint).
- S8 (written, not yet run in AWS): container images for the API, worker, web and site; Terraform for staging; a deploy script and workflow; alarms; runbooks; a rehearsal that proves the deployment order on a clean database. See `docs/adr/0018-staging-on-aws.md` for what is and is not verified.
- S7d: the admin console shell: a separate staff realm on the API (own table, signing key, cookie and database role), mandatory password plus authenticator code, and the console frame with every section from the design marked as arriving in M5 (ADR 0019). See `docs/M3_Build_Plan.md`. Not usable by end users yet.

## What is still open for M3

- **S8, staging on AWS:** written and rehearsed locally, never applied. It needs the Client's AWS account and a domain.
- **Paystack:** the real adapter has not been run with live test keys. Only the development stand-in provider has been exercised.
- **From the Client:** Paystack keys, DNS access, and the e-mail sending domain.
