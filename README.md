# Barakah Suite

Multi-tenant business and Islamic finance platform for Nigerian small and medium businesses.
Client: MTECH Noble Hub International Ltd. See [docs/](docs/) for the PRD and TRD.

## Project status

| Milestone                      | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M1 Discovery and documentation | Accepted. See `docs/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| M2 UI/UX design                | Accepted. See `design/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| M3 Core platform               | In progress. Done: S1 API skeleton, S2 ledger, S3 identity, S4 access control and trust (permissions, audit log, roles and users, approval workflow, notifications, rate limits and request hardening), S5 plans and billing (plans, trial, Paystack checkout and signed webhooks, upgrades and scheduled downgrades, read-only lapse, user limits, reminders, settlement snapshot; the Paystack adapter still needs a run with live test keys). S6a contacts, sales invoices, receipts, credit notes, customer statements and receivables ageing. S6b bills, supplier payments with approval, supplier credit notes, payables ageing and requisitions paid in one click. S6c quick sale (invoice, ledger and receipt in one step, with the day's cash-up) and waybills (never send more than was sold, partial delivery). S6d bank accounts, statement import (CSV), matching, booking bank charges, reconciliation (save, finish, reopen), transfers, cash and bank books. S6e financial reports (trial balance, profit and loss, balance sheet, VAT summary, general ledger), Excel and PDF export of every report, printable invoices, receipts, credit notes and waybills, and customer share links with e-mail. S6 is complete. S7a the business web app: design system as `@barakah/ui`, sign-up, e-mail confirmation, log-in, password reset, invitations, permission-aware shell, dashboard, customers, invoices (create, issue, pay, PDF, share link) and the public invoice page, with browser tests of design journey 1. S7b (part 1): plan and billing with checkout, upgrades, scheduled downgrades and billing history (design journey 2), quick sale with change and the day's takings, and the six main reports with Excel and PDF export; a development-only stand-in payment page for the fake provider. S7b (part 2): users and roles (invite, change role, deactivate, custom roles), approvals inbox, notifications with e-mail choices, profile with two-step sign-in and sessions; a wrong password or code no longer signs the person out, and the API survives dropped database connections. S7b (part 3): suppliers, bills (record, edit, record in the books, cancel), payments to suppliers through the approval workflow, and a chart-of-accounts read endpoint for choosing a bill line's cost account. S7b (part 4): requisitions (raise, approve, pay) and waybills (from an issued invoice, dispatch, confirm delivery in part). Next: the remaining accounting screens (banking, receipts, credit notes, customer statements); then S7c, the admin console and public site shell. See `docs/M3_Build_Plan.md`. Not usable by end users yet. |
| M4 to M6                       | Not started                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## What you can run today

### 1. The design prototype (M2)

Open `design/prototype.html` in a browser. It links to the four journeys and all 82 screens. It is plain HTML, so no install is needed.

To serve it over HTTP, for example to open it on a phone on the same network:

```bash
cd design
python3 -m http.server 8000
# then open http://localhost:8000/prototype.html
```

The design system (tokens and components) is at `design/index.html`. All data on screen is sample data and nothing is saved.

Design checks (need Google Chrome on macOS and Python 3):

```bash
python3 design/tools/check.py      # layout at 390px width and broken links
python3 design/tools/a11y.py       # WCAG 2.1 A and AA scan of every screen
python3 design/tools/contrast.py   # colour contrast ratios
python3 design/tools/gen/build.py auth business_core accounting operations islamic admin states   # rebuild screens/
```

`design/screens/` is generated from `design/tools/gen/`. To change a screen, edit the generator and rebuild.

### 2. The platform foundation (M3 start)

Requirements: Node 24 (`nvm use`), pnpm 9, Docker.

```bash
pnpm install
cp .env.example .env               # first time only
pnpm db:up                         # Postgres on :5440, Redis on :6390
pnpm --filter @barakah/api migrate # apply database migrations
pnpm test                          # unit, tenant-isolation and real-server smoke tests
pnpm --filter @barakah/api dev     # run the API on http://localhost:3000 (try /health/ready)
pnpm --filter @barakah/api worker  # run the background worker (notifications and e-mail queues)
pnpm --filter @barakah/web dev     # the web app on http://localhost:3001 (needs the API running)
```

Sign-up e-mails are written to the API's log in development: copy the link from there.

Browser tests (a real browser against the real API and a throwaway `barakah_e2e` database):

```bash
pnpm --filter @barakah/web exec playwright install chromium   # first time only
pnpm --filter @barakah/web e2e
SHOTS=1 pnpm --filter @barakah/web e2e                        # also saves screenshots to apps/web/e2e/.tmp/shots
```

Other commands:

```bash
pnpm typecheck     # TypeScript, all packages
pnpm build         # build all packages
pnpm format        # Prettier
pnpm db:down       # stop the database and Redis
```

Ports 5440 and 6390 are used so they do not clash with other local projects. Change them in `infra/docker/compose.yml` and `.env` if needed.

The tests create a separate `barakah_test` database, so they never touch your development data.

## Layout

```
apps/api        API: identity, access control, ledger, billing, accounting, reports, banking
apps/web        The business web app (Next.js): sign-up and log-in, dashboard, customers, invoices
packages/contracts   Shared schemas, permissions, Money and the invoice arithmetic
packages/ui     The M2 design system as a React component library
design/         M2 design system, prototype and design notes
docs/           PRD, TRD, M1 sign-off pack, brand assets
infra/          Docker (local) and Terraform (not started)
private/        Internal commercial documents, git-ignored
```

The planned structure for the full application follows TRD section 4 (`apps/web`, `apps/admin`, `apps/site`, `packages/ui`, and others).

## Rules CI enforces

- Every table with a `tenant_id` has forced row-level security and a `tenant_isolation` policy (`apps/api/test/rls.test.ts`). A new table without them fails the build.
- Money is integer minor units (`Money` in `@barakah/contracts`), never floating point.
- Formatting, types and tests must pass before merge (`.github/workflows/ci.yml`).
