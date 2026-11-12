# Barakah Suite

Multi-tenant business and Islamic finance platform for Nigerian small and medium businesses.
Client: MTECH Noble Hub International Ltd. See [docs/](docs/) for the PRD and TRD.

## Project status

| Milestone                      | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1 Discovery and documentation | Accepted. See `docs/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| M2 UI/UX design                | Accepted. See `design/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| M3 Core platform               | In progress. Done: S1 API skeleton, S2 ledger, S3 identity, S4 access control and trust (permissions, audit log, roles and users, approval workflow, notifications, rate limits and request hardening), S5 plans and billing (plans, trial, Paystack checkout and signed webhooks, upgrades and scheduled downgrades, read-only lapse, user limits, reminders, settlement snapshot; the Paystack adapter still needs a run with live test keys). S6a contacts, sales invoices, receipts, credit notes, customer statements and receivables ageing. S6b bills, supplier payments with approval, supplier credit notes, payables ageing and requisitions paid in one click. S6c quick sale (invoice, ledger and receipt in one step, with the day's cash-up) and waybills (never send more than was sold, partial delivery). S6d bank accounts, statement import (CSV), matching, booking bank charges, reconciliation (save, finish, reopen), transfers, cash and bank books. S6e financial reports (trial balance, profit and loss, balance sheet, VAT summary, general ledger), Excel and PDF export of every report, printable invoices, receipts, credit notes and waybills, and customer share links with e-mail. S6 is complete. S7a the business web app: design system as `@barakah/ui`, sign-up, e-mail confirmation, log-in, password reset, invitations, permission-aware shell, dashboard, customers, invoices (create, issue, pay, PDF, share link) and the public invoice page, with browser tests of design journey 1. S7b (part 1): plan and billing with checkout, upgrades, scheduled downgrades and billing history (design journey 2), quick sale with change and the day's takings, and the six main reports with Excel and PDF export; a development-only stand-in payment page for the fake provider. S7b (part 2): users and roles (invite, change role, deactivate, custom roles), approvals inbox, notifications with e-mail choices, profile with two-step sign-in and sessions; a wrong password or code no longer signs the person out, and the API survives dropped database connections. S7b (part 3): suppliers, bills (record, edit, record in the books, cancel), payments to suppliers through the approval workflow, and a chart-of-accounts read endpoint for choosing a bill line's cost account. S7b (part 4): requisitions (raise, approve, pay) and waybills (from an issued invoice, dispatch, confirm delivery in part). S7b (part 5): receipts (record, apply what is left to a later invoice), credit notes (draft, issue) and the customer page with its statement and Excel/PDF export. S7b (part 6): banking: cash and bank balances, bank accounts, transfers, cash and bank books with export, CSV statement import, automatic and suggested matching, recording bank charges, and reconciliation. This completes S7b. S7c (part 1): the public site (home, what it does, pricing from live plan data, contact and demo requests stored through a rate-limited public endpoint). S8 (written, not yet run in AWS): container images for the API, worker, web and site; Terraform for staging; a deploy script and workflow; alarms; runbooks; a rehearsal that proves the deployment order on a clean database. See `docs/adr/0018-staging-on-aws.md` for what is and is not verified. Next: apply it in an AWS account (needs the Client's account and domain), then the admin console shell at the start of M5. See `docs/M3_Build_Plan.md`. Not usable by end users yet. |
| M4 to M6                       | Not started                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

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

### 2. The platform (API, web app, public site)

Requirements: Node 24 (`nvm use`), pnpm 9 (`corepack enable`), Docker Desktop running.

**First time only**

```bash
pnpm install
cp .env.example .env                  # development settings; no real secrets in it
pnpm db:up                            # Postgres on :5440 and Redis on :6390 (creates the database roles)
pnpm build                            # the shared packages are used from their built output
pnpm --filter @barakah/api migrate    # create the tables
pnpm --filter @barakah/api seed:plans # the plans. Example prices, development only
pnpm --filter @barakah/api seed:demo  # optional: a demo business with three logins and sample books
```

After pulling new code, run `pnpm install`, `pnpm build` and `pnpm --filter @barakah/api migrate` again.

**Every time** (one terminal each)

```bash
pnpm db:up                            # if Docker was restarted
pnpm --filter @barakah/api dev        # API         http://localhost:3000   (check /health/ready)
pnpm --filter @barakah/api worker     # background jobs: notifications and e-mail (needed for notifications to appear)
pnpm --filter @barakah/web dev        # business app http://localhost:3001
pnpm --filter @barakah/site dev       # public site  http://localhost:3002   (its pricing page needs the API)
```

**Demo logins** (after `seed:demo`; development only, and it refuses to run on anything but this machine). Everyone's password is `Harmattan-wind-2026`. Sign in at http://localhost:3001/login.

| Person     | E-mail                       | Can                                                                  |
| ---------- | ---------------------------- | -------------------------------------------------------------------- |
| Owner      | `owner@demo.example.ng`      | Everything in the business, including users and roles                |
| Accountant | `accountant@demo.example.ng` | Work with the books and approve payments; cannot manage users        |
| Read-only  | `readonly@demo.example.ng`   | Look at everything allowed to them; cannot create or change anything |

The demo business, Demo Traders Ltd, has customers and suppliers, six invoices (paid, part-paid, overdue, awaiting payment and a draft), a till sale and a supplier bill. Run `seed:demo` again and it changes nothing. To start over, erase the local database (see "Other commands") and repeat the first-time steps.

There is no platform admin login yet: the staff console is planned for M5. The Owner is the administrator of their own business.

**Or make your own:** open http://localhost:3001/signup, create a business, then confirm your e-mail. E-mail is not sent in development: the API prints it in its terminal, so copy the link from there. After logging in you have a 14-day trial of the default plan. Paying for a plan uses a stand-in payment page (`/dev/fake-pay`) that exists only in development.

| What             | Where                                                            |
| ---------------- | ---------------------------------------------------------------- |
| Business app     | http://localhost:3001                                            |
| Public site      | http://localhost:3002                                            |
| API              | http://localhost:3000                                            |
| Postgres / Redis | `localhost:5440` / `localhost:6390` (`infra/docker/compose.yml`) |

Ports 5440 and 6390 are used so they do not clash with other local projects. Change them in `infra/docker/compose.yml` and `.env` if needed.

**Tests**

```bash
pnpm test                             # unit, tenant-isolation and API tests (they use their own barakah_test database)
pnpm --filter @barakah/web exec playwright install chromium   # first time only
pnpm --filter @barakah/web e2e        # browser tests: real API, real database (barakah_e2e), real browser, the site too
SHOTS=1 pnpm --filter @barakah/web e2e   # also saves screenshots to apps/web/e2e/.tmp/shots
pnpm typecheck                        # TypeScript, all packages
pnpm format                           # Prettier (CI runs format:check)
```

The browser tests start their own servers on ports 3100 to 3102, so you can leave your development servers running. They never touch your development data.

**Other commands**

```bash
pnpm db:down                          # stop Postgres and Redis (data is kept)
docker compose -f infra/docker/compose.yml down -v   # stop AND erase the local database, then repeat "First time only"
```

**If something does not start**

| Symptom                                                       | Fix                                                                                                        |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `ECONNREFUSED ... 5440` or `/health/ready` answers 503        | Docker is not running, or `pnpm db:up` was not run. Then run `pnpm --filter @barakah/api migrate`          |
| `relation "..." does not exist`                               | Migrations are behind: `pnpm --filter @barakah/api migrate`                                                |
| `Cannot find module '@barakah/contracts'` or a missing export | `pnpm build` (the shared packages must be built)                                                           |
| Sign-in works but pages show "Something went wrong"           | The API is not running, or is on another port than `NEXT_PUBLIC_API_URL` (default `http://localhost:3000`) |
| No confirmation e-mail                                        | Read the API terminal; development only logs e-mail                                                        |
| Notifications never appear                                    | Start the worker                                                                                           |

### 3. The production images and a deployment rehearsal

Needs Docker. This builds the same images that staging will run and proves the deployment order (database roles, migrations, plans, services) on a clean database. It does not need AWS.

```bash
docker build -f infra/docker/api.Dockerfile  -t barakah-api:local .
docker build -f infra/docker/web.Dockerfile  -t barakah-web:local  --build-arg NEXT_PUBLIC_API_URL=http://localhost:4000 --build-arg NEXT_PUBLIC_APP_URL=http://localhost:4001 --build-arg NEXT_PUBLIC_SITE_URL=http://localhost:4002 .
docker build -f infra/docker/site.Dockerfile -t barakah-site:local --build-arg NEXT_PUBLIC_API_URL=http://localhost:4000 --build-arg NEXT_PUBLIC_APP_URL=http://localhost:4001 --build-arg NEXT_PUBLIC_SITE_URL=http://localhost:4002 .
infra/scripts/rehearse.sh             # ends with REHEARSAL PASSED
```

Putting it on AWS is a separate job that needs an AWS account and a domain: see [docs/runbooks/first-deployment.md](docs/runbooks/first-deployment.md) and [ADR 0018](docs/adr/0018-staging-on-aws.md). It has not been run yet.

## Layout

```
apps/api        API: identity, access control, ledger, billing, accounting, reports, banking
apps/web        The business web app (Next.js): sign-up and log-in, dashboard, accounting, banking, settings
apps/site       The public site (Next.js): home, features, pricing, contact and demo
packages/contracts   Shared schemas, permissions, Money and the invoice arithmetic
packages/ui     The M2 design system as a React component library
design/         M2 design system, prototype and design notes
docs/           PRD, TRD, M1 sign-off pack, brand assets, ADRs, runbooks
infra/          Docker (local and the production images), Terraform for staging, deploy and rehearsal scripts
private/        Internal commercial documents, git-ignored
```

The planned structure for the full application follows TRD section 4 (`apps/web`, `apps/admin`, `apps/site`, `packages/ui`, and others).

## Rules CI enforces

- Every table with a `tenant_id` has forced row-level security and a `tenant_isolation` policy (`apps/api/test/rls.test.ts`). A new table without them fails the build.
- Money is integer minor units (`Money` in `@barakah/contracts`), never floating point.
- Formatting, types and tests must pass before merge (`.github/workflows/ci.yml`).
