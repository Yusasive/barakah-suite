# Barakah Suite: Technical Requirements Document (TRD)

| Field | Value |
|---|---|
| Product | Barakah Suite (v2) |
| Document | Technical Requirements Document |
| Version | 1.1 (draft for review) |
| Date | 5 November 2026 |
| Author | Yusuf Abdullahi Temidayo |
| Client | MTECH Noble Hub International Ltd. |
| Status | Draft, to be confirmed at the end of Milestone 1 |
| Companion document | Barakah Suite PRD (requirement IDs such as `ACC-043` refer to it) |

---

## Table of contents

1. Purpose, scope and reading guide
2. Architecture overview
3. Technology stack
4. Repository and code structure
5. Multi-tenancy and data isolation
6. Data model
7. Core engines and domain logic
8. API design
9. Frontend architecture
10. Integrations
11. Security
12. Infrastructure and deployment
13. Observability and operations
14. Performance and scalability
15. Testing strategy
16. Migration from Barakah Suite v1
17. Delivery plan
18. Risks, decisions and open technical questions
19. Appendices
20. Document control

---

## 1. Purpose, scope and reading guide

### 1.1 Purpose

This document describes how Barakah Suite v2 will be built so that the requirements in the PRD are met. It is written for the engineer building the system, the client's technical reviewer, and anyone who will maintain the platform later.

### 1.2 Scope

In scope: architecture, technology choices, data model, the core business engines (accounting, inventory, payroll, workflow, billing, Islamic finance, funding), the API, the web applications, integrations, security, infrastructure, testing, data migration and the delivery plan.

Out of scope: visual design (covered by the design system in Milestone 2), legal opinions, and the P2 items listed in the PRD.

### 1.3 How the TRD maps to the PRD

| PRD area | Main TRD sections |
|---|---|
| Identity, tenancy, RBAC, workflows (AUTH, RBAC, WF) | 5, 7.4, 7.5, 11 |
| Plans and billing (BILL) | 7.6, 10.1 |
| Accounting (ACC) | 6, 7.1 |
| Inventory (INV) | 7.2 |
| HR and payroll (HR, PAY) | 7.3 |
| CRM, assets, projects, budgeting (CRM, FA, PRJ, BUD) | 6, 8 |
| Islamic finance (ZAK, FUND, ISL, TKF, SHA) | 7.7, 7.8, 7.9 |
| Readiness, funding, investments (FIN, FAP, INVST) | 7.10, 7.11 |
| Payments and banking (PAYM) | 10.1 to 10.3 |
| Admin console (ADM) | 5.5, 7.12, 8.2, 9.1 |
| Non-functional requirements (NFR) | 11 to 15 |
| Compliance (section 15 of the PRD) | 11.4 |

### 1.4 Conventions

- "Must", "should" and "may" carry their usual meanings.
- Code samples are illustrative and show intent. Exact signatures are settled during implementation.
- Library names are the preferred choice. Versions are pinned to the current stable release when the repository is created in Milestone 1.
- Where a choice has real alternatives, the reasoning is recorded in section 18 as an architecture decision record (ADR).

---

## 2. Architecture overview

### 2.1 Principles

1. **Boring and proven.** One language across the stack (TypeScript), one database (PostgreSQL), mainstream frameworks. This keeps the system maintainable by a small team.
2. **A modular monolith, not microservices.** One deployable backend with strict internal module boundaries. It can be split later if a module needs to scale independently (ADR-001).
3. **The ledger is the source of truth.** Every financial figure in the product can be traced to journal lines. Reports read the ledger; they never keep their own copy of the truth.
4. **Isolation by default.** Tenant isolation is enforced twice: in the application and in the database (row-level security).
5. **Configuration over code.** Plans, tax rates, statutory tables, nisab values, workflow definitions and permissions are data.
6. **Everything important is idempotent.** Webhooks, payroll runs, depreciation runs and imports can be repeated safely.
7. **Asynchronous where it hurts.** Anything slow or unreliable (email, PDFs, reports, provider calls, scans) runs in background jobs.
8. **Observable and recoverable.** Structured logs, metrics, traces, tested backups and a written runbook.

### 2.2 System context

```mermaid
flowchart LR
  subgraph Users
    T[Tenant users<br/>owners, accountants, HR, store, sales]
    A[Platform staff<br/>admins, support, reviewers]
    G[Referral agents]
    P[Public visitors]
  end

  subgraph Barakah[Barakah Suite]
    WEB[Web app<br/>Next.js]
    ADM[Admin console<br/>Next.js]
    SITE[Marketing site<br/>Next.js]
    API[API<br/>NestJS]
    WRK[Background workers<br/>NestJS + BullMQ]
  end

  subgraph Data
    PG[(PostgreSQL)]
    RD[(Redis)]
    S3[(Object storage)]
  end

  subgraph Partners[External services]
    PAY[Paystack / Flutterwave]
    KYC[KYC provider<br/>BVN and NIN]
    OB[Open banking provider]
    EML[Email provider]
    SMS[SMS provider]
    DEV[POS and attendance devices]
  end

  T --> WEB --> API
  A --> ADM --> API
  G --> SITE
  P --> SITE
  SITE --> API
  API --> PG
  API --> RD
  API --> S3
  WRK --> PG
  WRK --> RD
  WRK --> S3
  API <--> PAY
  API <--> KYC
  API <--> OB
  WRK --> EML
  WRK --> SMS
  DEV --> API
```

### 2.3 Containers and responsibilities

| Container | Technology | Responsibility |
|---|---|---|
| **Web app** (`apps/web`) | Next.js, TypeScript | The tenant application: all business modules for tenant users |
| **Admin console** (`apps/admin`) | Next.js, TypeScript | The platform operator console, on a separate address with separate login |
| **Marketing site** (`apps/site`) | Next.js (static generation) | Public pages, pricing, demo request. May share the repository and design system |
| **API** (`apps/api`) | NestJS, TypeScript | Single REST API for all clients; authentication, authorisation, business rules |
| **Worker** (`apps/worker`) | NestJS standalone, BullMQ | Background jobs: email, SMS, PDFs, reports, imports, schedules, reconciliation, scans |
| **PostgreSQL** | PostgreSQL | System of record, row-level security, ledger |
| **Redis** | Redis | Job queues, rate limits, short-lived caches, lock coordination |
| **Object storage** | S3-compatible | Attachments, documents, generated PDFs, exports |

The API and the worker are built from the same code base and the same Docker image, started with different commands. This keeps business logic in one place.

### 2.4 Module boundaries inside the backend

The backend is organised into modules that mirror the business. A module owns its tables, its services and its API. A module may call another only through that module's exported service interface or through domain events, never by reading its tables directly.

```mermaid
flowchart TB
  subgraph Platform
    AUTH[auth]
    TEN[tenants]
    RBAC[rbac]
    WF[workflow]
    BILL[billing]
    AUD[audit]
    NOTIF[notifications]
    FILES[files]
  end
  subgraph Core
    LEDGER[ledger]
    ACC[accounting]
    INV[inventory]
  end
  subgraph Operations
    HR[hr]
    PAY[payroll]
    CRM[crm]
    FA[assets]
    PRJ[projects]
    BUD[budgeting]
    QHSE[qhse]
  end
  subgraph Islamic
    ZAK[zakah]
    FUND[funds]
    ISL[contracts]
  end
  subgraph Finance
    READY[readiness]
    FUNDING[funding]
    INVEST[investments]
    PAYM[payments]
  end
  subgraph PlatformOps
    ADMIN[admin]
    AGENTS[agents]
    SETTLE[settlement]
    SUPPORT[support]
  end

  ACC --> LEDGER
  INV --> LEDGER
  PAY --> LEDGER
  FA --> LEDGER
  ZAK --> LEDGER
  FUND --> LEDGER
  ISL --> LEDGER
  BILL --> SETTLE
  READY --> LEDGER
  READY --> PAY
  READY --> INV
```

Rules:

- Only the **ledger** module writes to `journal_entries` and `journal_lines`. Every other module requests a posting through `LedgerService.post()`.
- **Audit**, **notifications** and **files** are called by every module through small, stable interfaces.
- Dependencies point downward and inward: operations modules depend on core and platform modules, never the other way around.
- An automated check in CI (using a dependency rules tool) fails the build if a module imports another module's internals.

### 2.5 Request lifecycle

```mermaid
sequenceDiagram
  participant B as Browser
  participant G as API gateway (NestJS)
  participant A as Auth guard
  participant P as Permission and plan guard
  participant S as Service
  participant D as PostgreSQL
  participant Q as Queue

  B->>G: POST /api/v1/invoices (cookie, CSRF header, Idempotency-Key)
  G->>A: verify access token, load tenant and user
  A->>P: check role permission, plan entitlement, branch scope
  P->>S: call InvoiceService.create(dto, ctx)
  S->>D: BEGIN; set app.tenant_id; insert invoice; post journal; update stock; insert outbox event
  D-->>S: COMMIT
  S-->>G: invoice
  G-->>B: 201 Created
  D-)Q: outbox relay publishes InvoiceCreated
  Q-)Q: worker generates PDF and sends email
```

Key points:

- One database transaction covers the invoice, its journal entry, its stock movement and its outbox event. Either everything is saved or nothing is.
- Side effects (emails, PDFs, analytics) happen after commit through the **outbox pattern**: an `outbox_events` row is written in the same transaction and a relay moves it to the queue. A crash can never lose an event, and duplicates are handled by idempotent consumers.

### 2.6 Environments

| Environment | Purpose | Data | Deployment |
|---|---|---|---|
| Local | Development with Docker Compose | Seed data | Manual |
| Dev (optional) | Shared integration checks | Seed data | On merge to `develop` |
| Staging | Production-like testing, UAT, partner sandboxes | Anonymised copy and seed data | On merge to `main` |
| Production | Live | Real | Manual approval after staging passes |

---

## 3. Technology stack

| Layer | Choice | Reason |
|---|---|---|
| Language | TypeScript (strict mode) everywhere | One language; shared types and validation between front end and back end |
| Backend framework | NestJS | Structure, dependency injection, guards and interceptors, first-class modules; matches the client's stack preference |
| API style | REST with OpenAPI 3 | Simple, cacheable, easy for partners; OpenAPI generates the typed client |
| Validation | Zod schemas in a shared `contracts` package, applied in NestJS through a validation pipe | One schema defines the request, the form validation and the OpenAPI document |
| Database | PostgreSQL (current stable major version) | Transactions, row-level security, constraint triggers, JSONB, numeric types, strong reporting SQL |
| ORM and migrations | Prisma for data access and migration files, plus hand-written SQL migrations for policies, triggers and special indexes | Type safety and productivity; raw SQL where Prisma cannot express a feature (ADR-004) |
| Reporting queries | Hand-written parameterised SQL through a thin query helper | Reports need window functions and aggregates that are clearer in SQL |
| Cache, queues | Redis with BullMQ | Reliable job queue with retries, delays and repeatable jobs |
| Object storage | Amazon S3 or an S3-compatible service | Cheap, durable, signed URLs |
| Front end framework | Next.js (App Router), React, TypeScript | Server rendering for the public site, strong ecosystem; matches the client's stack preference |
| UI components | Tailwind CSS with Radix UI primitives (shadcn/ui pattern) in a shared `ui` package | Accessible, themeable, no heavy runtime |
| Data fetching | TanStack Query with a generated typed API client | Caching, retries, optimistic updates |
| Tables and forms | TanStack Table; React Hook Form with Zod | Large tables, good form performance, shared validation |
| Charts | Recharts | Simple, accessible enough, small |
| Internationalisation | next-intl (or equivalent) with ICU messages | Hausa and Arabic can be added later; right-to-left through CSS logical properties |
| PDF generation | Headless Chromium (Playwright) rendering HTML templates, in the worker | Pixel-accurate invoices and payslips from the same templates as the web |
| Email | Amazon SES or Resend (adapter) | Deliverability and cost; swap through the adapter |
| SMS | Termii or a similar Nigerian provider (adapter) | Local delivery rates |
| Payments | Paystack first, Flutterwave behind the same adapter | Nigerian cards, transfers, USSD |
| KYC | A licensed Nigerian identity provider such as Smile ID, Dojah or Prembly (adapter) | BVN and NIN checks; choice made in M1 after pricing and approval |
| Open banking | Mono or a similar provider (adapter, P1) | Statement feeds with consent |
| Malware scanning | ClamAV in a small container | Scan uploads before release |
| Hosting | AWS (ECS on Fargate, RDS for PostgreSQL, ElastiCache for Redis, S3, CloudFront, SES, Secrets Manager, KMS, WAF) | Managed services reduce operational load (ADR-002) |
| Infrastructure as code | Terraform | Reproducible environments |
| CI/CD | GitHub Actions | Same place as the code |
| Monitoring | Sentry for errors; OpenTelemetry for traces and metrics; a managed log and metrics stack (CloudWatch or Grafana Cloud) | One view of health |
| Testing | Vitest or Jest, Supertest, Testcontainers, Playwright, fast-check, k6 | See section 15 |
| Code quality | ESLint, Prettier, TypeScript strict, dependency-cruiser, commit lint | Consistency and boundary checks |
| Package management | pnpm workspaces with Turborepo | Fast builds in a monorepo |

---

## 4. Repository and code structure

A single monorepo keeps the contract between front end and back end honest.

```text
barakah-suite/
├─ apps/
│  ├─ api/                  NestJS API (and worker entry point)
│  │  ├─ src/
│  │  │  ├─ main.ts
│  │  │  ├─ worker.ts
│  │  │  ├─ common/         guards, interceptors, filters, pipes, decorators
│  │  │  ├─ platform/       auth, tenants, rbac, workflow, billing, audit, notifications, files
│  │  │  ├─ core/           ledger, accounting, inventory
│  │  │  ├─ operations/     hr, payroll, crm, assets, projects, budgeting, qhse
│  │  │  ├─ islamic/        zakah, funds, contracts, takaful
│  │  │  ├─ finance/        readiness, funding, investments, payments
│  │  │  └─ admin/          admin-only modules (agents, settlement, support, platform settings)
│  │  ├─ prisma/            schema.prisma, migrations (SQL), seed
│  │  └─ test/
│  ├─ web/                  Next.js tenant app
│  ├─ admin/                Next.js admin console
│  └─ site/                 Next.js marketing site
├─ packages/
│  ├─ contracts/            Zod schemas, DTO types, enums, permission catalogue
│  ├─ api-client/           Generated typed client from OpenAPI
│  ├─ ui/                   Design system components and tokens
│  ├─ config/               Shared ESLint, TypeScript, Tailwind configs
│  └─ i18n/                 Message catalogues
├─ infra/
│  ├─ terraform/            Environments and modules
│  └─ docker/               Dockerfiles, compose files
├─ docs/
│  ├─ adr/                  Architecture decision records
│  ├─ runbooks/             Operations runbooks
│  └─ api/                  Generated OpenAPI output
└─ .github/workflows/       CI/CD pipelines
```

### 4.1 Module template

Every backend module follows the same shape so that anyone can find things:

```text
accounting/
├─ accounting.module.ts
├─ api/                 controllers and request/response mapping
├─ application/         use cases (services) that orchestrate work
├─ domain/              entities, value objects, rules, pure functions (no framework imports)
├─ infrastructure/      repositories (Prisma and SQL), external adapters
├─ events/              event definitions and handlers
└─ tests/
```

Rules for business logic:

- Rules that decide money, quantity or compliance live in `domain/` as pure functions so they can be tested without a database.
- Controllers contain no business rules. They validate input, call one use case and map the result.
- A use case that changes data runs inside one transaction managed by a `UnitOfWork` helper.

### 4.2 Conventions

| Topic | Convention |
|---|---|
| Naming | Files in kebab-case; classes in PascalCase; database tables and columns in snake_case |
| Money | Integer minor units (kobo) in a `BIGINT` column with a 3-letter currency code. In code, a `Money` value object; never floating point |
| Quantities | `NUMERIC(18,4)` in the database, decimal strings in JSON, a decimal library in code |
| Dates | Dates without time as `DATE`; instants as `TIMESTAMPTZ` stored in UTC; display in West Africa Time |
| Identifiers | UUID version 7 (time-ordered) generated in the application; human-facing document numbers are separate and gap-free |
| Errors | Typed domain errors mapped to RFC 7807 problem responses (section 8.1) |
| Logging | Structured JSON, one line per event, with request ID, tenant ID and user ID; no personal data or secrets |
| Commits | Conventional commits; pull requests need passing checks; squash merge |
| Branching | Trunk-based with short-lived feature branches |
| Feature flags | A simple flags table plus environment overrides, used for P1 features and risky rollouts |

---

## 5. Multi-tenancy and data isolation

### 5.1 Model

All tenants share one database and one schema. Every tenant-owned table has a `tenant_id` column. This model is the simplest to operate and scales well to thousands of small tenants (ADR-003). Isolation is enforced in three places:

1. **Application layer.** Every request carries a verified tenant context. Repositories always filter by it.
2. **Database layer.** PostgreSQL row-level security (RLS) refuses any row whose `tenant_id` does not match the session's tenant, even if the application has a bug.
3. **Test layer.** An automated suite creates two tenants and tries to read and write across the boundary on every table and endpoint (section 15).

### 5.2 Tenant context

A request is tied to a tenant by the access token, which holds the user ID, the tenant ID, the membership ID and the role ID. The tenant is chosen at login or when the user switches tenant. The token is never accepted for any other tenant.

```ts
// common/tenant-context.ts
export interface RequestContext {
  requestId: string;
  actor: 'tenant_user' | 'platform_user' | 'system';
  userId: string;
  tenantId?: string;            // present for tenant_user
  membershipId?: string;
  roleId?: string;
  branchScope: 'all' | string[];
  permissions: ReadonlySet<string>;
  modules: ReadonlySet<string>; // from the plan entitlements
}
```

The context lives in an `AsyncLocalStorage` store so services can read it without passing it through every call.

### 5.3 Row-level security

Two database roles are used:

| Role | Used by | Rights |
|---|---|---|
| `barakah_app` | Tenant API and workers acting for a tenant | Read and write on tenant tables, subject to RLS; no `BYPASSRLS`; not the table owner |
| `barakah_platform` | Admin API for cross-tenant reads | Read-only on selected tables and views; separate connection string; every use is audited |
| `barakah_migrator` | Migrations only | Owns the schema; never used at runtime |

Policy applied to every tenant table:

```sql
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON accounts
  FOR ALL
  TO barakah_app
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY platform_read ON accounts
  FOR SELECT
  TO barakah_platform
  USING (true);
```

If `app.tenant_id` is not set, the comparison yields no rows, so a forgotten context fails closed instead of leaking data.

The setting is applied at the start of each transaction:

```sql
SELECT set_config('app.tenant_id', $1, true);   -- true = local to the transaction
```

Because connections are pooled, the value must be transaction-local. A Prisma client extension wraps every operation so that `set_config` and the query run in the same transaction:

```ts
// platform/db/tenant-prisma.extension.ts
export const withTenant = (prisma: PrismaClient, ctx: () => RequestContext) =>
  prisma.$extends({
    query: {
      $allModels: {
        async $allOperations({ args, query }) {
          const { tenantId } = ctx();
          if (!tenantId) throw new Error('Tenant context missing');
          const [, result] = await prisma.$transaction([
            prisma.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`,
            query(args),
          ]);
          return result;
        },
      },
    },
  });
```

For multi-step use cases, the `UnitOfWork` opens one interactive transaction, sets the tenant once, and passes a transaction-bound client to every repository.

A migration check script fails CI if any table with a `tenant_id` column lacks RLS or the standard policy.

### 5.4 Branch scope

Branches are an inner scope within a tenant. They are enforced in the application layer, not in RLS (to keep policies simple and fast):

- Membership holds `branch_ids` (null means all branches).
- Repositories for branch-aware tables accept a `BranchScope` and add `branch_id = ANY($branches)` to the query.
- Reports pass the scope into every query. Tests cover each branch-aware report.
- Tables that are branch-aware: invoices, payments, stock ledger and balances, warehouses, employees, payroll runs, journal entries (via the dimension on lines), assets, projects.

### 5.5 Platform (admin) realm

- Platform staff are stored in a separate table (`platform_users`) with separate roles, tokens (different audience and signing key), cookies and address.
- Platform requests use `barakah_platform`, which cannot write to tenant tables. Changes to a tenant (extend trial, suspend, KYC decision) go through dedicated service methods that run under `barakah_app` with an explicit tenant context and write an audit entry naming the platform user.
- Cross-tenant listing endpoints (companies, vendors, customers, finance views) are paginated and search-driven. A tenant picker is a type-ahead search endpoint, never a full list.
- A **support access grant** (`support_access_grants`: tenant, platform user, reason, expires at) is required before a support agent can open tenant detail beyond the summary. Each read is logged.

### 5.6 Tenant provisioning

When a tenant signs up, one transaction does all of the following:

1. Create the tenant, the owner user (or link an existing user) and the owner membership.
2. Create default roles by copying the system role templates.
3. Create the default chart of accounts (with Islamic accounts) from a versioned template.
4. Create the first fiscal year and its monthly periods.
5. Create document sequences (invoice, bill, receipt, payment, journal, payroll, waybill, donation receipt).
6. Create default settings (negative stock policy set to block, tax rates, zakah settings, notification defaults).
7. Create the trial subscription for the chosen plan.
8. Emit `TenantCreated` to the outbox (welcome email, referral attribution, admin alert).

Provisioning is idempotent on the signup request ID, so a retry never creates a second tenant.

### 5.7 Fair use

| Control | How |
|---|---|
| Rate limits | Per user and per tenant, in Redis: for example 300 requests per minute per user, lower on authentication endpoints |
| Report and export concurrency | At most 2 heavy jobs per tenant at once; others queue |
| Storage quota | Per plan; checked at upload |
| Statement timeouts | Database `statement_timeout` of 15 seconds for requests and 5 minutes for background jobs |
| Row caps | Lists are always paginated; exports stream |

---

## 6. Data model

### 6.1 Conventions

- Every tenant table has `id UUID PRIMARY KEY`, `tenant_id UUID NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `created_by UUID`, and `version INTEGER NOT NULL DEFAULT 1` for optimistic locking where concurrent edits matter.
- Money columns are `BIGINT` in minor units with a `currency CHAR(3)`.
- Soft deletion (`deleted_at`) is used only for master data (contacts, items). Financial documents are never deleted: they are cancelled or reversed.
- Foreign keys are composite where it protects isolation: child tables reference `(tenant_id, id)` of the parent so a row can never point to another tenant's parent.
- Enumerations are `TEXT` with a `CHECK` constraint (easier to evolve than database enums).
- Indexes start with `tenant_id`.

### 6.2 Entity relationship overview

**Identity, tenancy and access**

```mermaid
erDiagram
  TENANTS ||--o{ TENANT_USERS : has
  USERS ||--o{ TENANT_USERS : joins
  TENANT_USERS }o--|| ROLES : assigned
  ROLES ||--o{ ROLE_PERMISSIONS : grants
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : defines
  TENANTS ||--o{ BRANCHES : has
  TENANTS ||--o{ SUBSCRIPTIONS : subscribes
  PLANS ||--o{ PLAN_VERSIONS : versions
  PLAN_VERSIONS ||--o{ SUBSCRIPTIONS : priced_by
  SUBSCRIPTIONS ||--o{ BILLING_INVOICES : bills
  BILLING_INVOICES ||--o{ BILLING_PAYMENTS : paid_by
  TENANTS ||--o{ KYC_SUBMISSIONS : submits
```

**Ledger and accounting**

```mermaid
erDiagram
  ACCOUNTS ||--o{ JOURNAL_LINES : posted_to
  JOURNAL_ENTRIES ||--|{ JOURNAL_LINES : contains
  FISCAL_YEARS ||--o{ FISCAL_PERIODS : splits
  FISCAL_PERIODS ||--o{ JOURNAL_ENTRIES : holds
  CONTACTS ||--o{ INVOICES : billed
  INVOICES ||--|{ INVOICE_LINES : has
  INVOICES ||--o| JOURNAL_ENTRIES : posts
  CONTACTS ||--o{ PAYMENTS : pays
  PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : allocates
  INVOICES ||--o{ PAYMENT_ALLOCATIONS : settled
  BANK_ACCOUNTS ||--o{ BANK_STATEMENT_LINES : imports
  BANK_STATEMENT_LINES }o--o| JOURNAL_LINES : matched
```

**Inventory, HR and payroll**

```mermaid
erDiagram
  ITEMS ||--o{ STOCK_BALANCES : held
  WAREHOUSES ||--o{ STOCK_BALANCES : stores
  ITEMS ||--o{ STOCK_LEDGER : moves
  EMPLOYEES ||--o{ EMPLOYEE_SALARIES : earns
  SALARY_STRUCTURES ||--o{ SALARY_STRUCTURE_COMPONENTS : composed
  PAYROLL_RUNS ||--o{ PAYROLL_RUN_ITEMS : includes
  EMPLOYEES ||--o{ PAYROLL_RUN_ITEMS : paid
  PAYROLL_RUN_ITEMS ||--o{ PAYROLL_RUN_ITEM_LINES : breaks_into
  EMPLOYEES ||--o{ LEAVE_REQUESTS : requests
  EMPLOYEES ||--o{ ATTENDANCE_RECORDS : logs
```

**Islamic finance, funding and platform operations**

```mermaid
erDiagram
  FUNDS ||--o{ DISBURSEMENTS : pays
  BENEFICIARIES ||--o{ DISBURSEMENTS : receives
  DONORS ||--o{ DONATIONS : gives
  FUNDS ||--o{ DONATIONS : receives
  ZAKAH_ASSESSMENTS ||--|{ ZAKAH_ASSESSMENT_LINES : built_from
  ZAKAH_ASSESSMENTS ||--o{ ZAKAH_PAYMENTS : settled_by
  FUNDING_APPLICATIONS ||--o{ FUNDING_DOCUMENTS : supported_by
  FUNDING_APPLICATIONS ||--o{ APPLICATION_EVENTS : tracked_by
  INVESTMENT_LISTINGS ||--o{ INVESTMENT_APPLICATIONS : receives
  AGENTS ||--o{ COMMISSIONS : earns
  AGENTS ||--o{ PAYOUT_REQUESTS : requests
  SUPPORT_TICKETS ||--o{ TICKET_MESSAGES : contains
```

### 6.3 Core DDL

The statements below define the parts of the schema that carry the most risk. The full schema is produced as migration files in Milestone 1.

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Tenants and users -------------------------------------------------------

CREATE TABLE tenants (
  id                 UUID PRIMARY KEY,
  name               TEXT NOT NULL,
  slug               CITEXT UNIQUE NOT NULL,
  category           TEXT,
  country            CHAR(2) NOT NULL DEFAULT 'NG',
  state              TEXT,
  address            TEXT,
  phone              TEXT,
  email              CITEXT,
  base_currency      CHAR(3) NOT NULL DEFAULT 'NGN',
  fiscal_year_start  SMALLINT NOT NULL DEFAULT 1 CHECK (fiscal_year_start BETWEEN 1 AND 12),
  status             TEXT NOT NULL DEFAULT 'active'
                     CHECK (status IN ('active','suspended','closed')),
  kyc_status         TEXT NOT NULL DEFAULT 'not_submitted'
                     CHECK (kyc_status IN ('not_submitted','pending','under_review','verified','rejected')),
  agent_id           UUID,
  settings           JSONB NOT NULL DEFAULT '{}',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id                UUID PRIMARY KEY,
  email             CITEXT UNIQUE NOT NULL,
  phone             TEXT,
  full_name         TEXT NOT NULL,
  password_hash     TEXT NOT NULL,                  -- Argon2id
  email_verified_at TIMESTAMPTZ,
  totp_secret_enc   BYTEA,                          -- encrypted with an application key
  totp_enabled      BOOLEAN NOT NULL DEFAULT false,
  failed_logins     INTEGER NOT NULL DEFAULT 0,
  locked_until      TIMESTAMPTZ,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  last_login_at     TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tenant_users (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  user_id     UUID NOT NULL REFERENCES users(id),
  role_id     UUID NOT NULL,
  branch_ids  UUID[],                                -- NULL = all branches
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','deactivated')),
  invited_by  UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id)
);

-- Plans and subscriptions -------------------------------------------------

CREATE TABLE plans (
  id          UUID PRIMARY KEY,
  code        TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  tier        TEXT NOT NULL CHECK (tier IN ('starter','growth','enterprise','foundation')),
  description TEXT,
  active      BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE plan_versions (
  id                     UUID PRIMARY KEY,
  plan_id                UUID NOT NULL REFERENCES plans(id),
  version                INTEGER NOT NULL,
  user_limit             INTEGER,                    -- NULL = unlimited
  price_monthly          BIGINT NOT NULL CHECK (price_monthly >= 0),
  price_yearly           BIGINT NOT NULL CHECK (price_yearly >= 0),
  partner_price_monthly  BIGINT NOT NULL CHECK (partner_price_monthly >= 0),
  partner_price_yearly   BIGINT NOT NULL CHECK (partner_price_yearly >= 0),
  modules                TEXT[] NOT NULL,            -- module keys
  features               JSONB NOT NULL DEFAULT '{}',-- {"multi_currency": true, "api_access": false}
  storage_quota_mb       INTEGER NOT NULL DEFAULT 1024,
  effective_from         TIMESTAMPTZ NOT NULL,
  UNIQUE (plan_id, version)
);

CREATE TABLE subscriptions (
  id                    UUID PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id),
  plan_version_id       UUID NOT NULL REFERENCES plan_versions(id),
  status                TEXT NOT NULL CHECK (status IN
                          ('trialing','active','past_due','expired','cancelled','no_plan')),
  billing_cycle         TEXT NOT NULL CHECK (billing_cycle IN ('monthly','yearly')),
  trial_ends_at         TIMESTAMPTZ,
  current_period_start  TIMESTAMPTZ,
  current_period_end    TIMESTAMPTZ,
  grace_ends_at         TIMESTAMPTZ,
  cancel_at_period_end  BOOLEAN NOT NULL DEFAULT false,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_live_subscription_per_tenant
  ON subscriptions (tenant_id) WHERE status IN ('trialing','active','past_due');

-- Chart of accounts and periods ------------------------------------------

CREATE TABLE accounts (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  code          TEXT NOT NULL,
  name          TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('asset','liability','equity','income','expense')),
  subtype       TEXT NOT NULL,                       -- bank, cash, receivable, payable, tax, fixed_asset, ...
  parent_id     UUID,
  is_system     BOOLEAN NOT NULL DEFAULT false,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  currency      CHAR(3),
  flags         JSONB NOT NULL DEFAULT '{}',         -- {"non_compliant_income": true}
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, id)
);

CREATE TABLE fiscal_periods (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  name        TEXT NOT NULL,
  start_date  DATE NOT NULL,
  end_date    DATE NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  closed_at   TIMESTAMPTZ,
  closed_by   UUID,
  CHECK (end_date >= start_date),
  EXCLUDE USING gist (tenant_id WITH =, daterange(start_date, end_date, '[]') WITH &&),
  UNIQUE (tenant_id, id)
);

-- The ledger ---------------------------------------------------------------

CREATE TABLE journal_entries (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id),
  entry_no        BIGINT NOT NULL,                   -- gap-free per tenant
  entry_date      DATE NOT NULL,
  period_id       UUID NOT NULL,
  branch_id       UUID,
  source_type     TEXT NOT NULL,                     -- 'sales_invoice', 'payment', 'payroll_run', 'manual', ...
  source_id       UUID,
  memo            TEXT,
  currency        CHAR(3) NOT NULL,
  reversal_of_id  UUID,                              -- set when this entry reverses another
  posted_by       UUID,
  posted_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, entry_no),
  UNIQUE (tenant_id, source_type, source_id, reversal_of_id),  -- one posting per source event
  FOREIGN KEY (tenant_id, period_id) REFERENCES fiscal_periods (tenant_id, id)
);

CREATE TABLE journal_lines (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL,
  entry_id    UUID NOT NULL REFERENCES journal_entries(id),
  line_no     SMALLINT NOT NULL,
  account_id  UUID NOT NULL,
  debit       BIGINT NOT NULL DEFAULT 0 CHECK (debit  >= 0),
  credit      BIGINT NOT NULL DEFAULT 0 CHECK (credit >= 0),
  fx_rate     NUMERIC(18,8),                          -- NULL when in base currency
  contact_id  UUID,
  branch_id   UUID,
  project_id  UUID,
  fund_id     UUID,                                   -- restricted-fund dimension
  memo        TEXT,
  CHECK ((debit = 0) <> (credit = 0)),                -- exactly one side per line
  FOREIGN KEY (tenant_id, account_id) REFERENCES accounts (tenant_id, id),
  UNIQUE (entry_id, line_no)
);
CREATE INDEX journal_lines_account_idx ON journal_lines (tenant_id, account_id, entry_id);
CREATE INDEX journal_lines_contact_idx ON journal_lines (tenant_id, contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX journal_lines_fund_idx    ON journal_lines (tenant_id, fund_id)    WHERE fund_id IS NOT NULL;
CREATE INDEX journal_lines_project_idx ON journal_lines (tenant_id, project_id) WHERE project_id IS NOT NULL;

-- Per-period running totals, maintained by the posting engine in the same transaction.
CREATE TABLE period_balances (
  tenant_id     UUID NOT NULL,
  period_id     UUID NOT NULL,
  account_id    UUID NOT NULL,
  branch_id     UUID NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  debit_total   BIGINT NOT NULL DEFAULT 0,
  credit_total  BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, period_id, account_id, branch_id)
);

-- Gap-free document numbers ----------------------------------------------

CREATE TABLE document_sequences (
  tenant_id   UUID NOT NULL,
  doc_type    TEXT NOT NULL,                          -- 'sales_invoice', 'bill', 'receipt', ...
  scope       TEXT NOT NULL DEFAULT '',               -- optional: branch code, year
  prefix      TEXT NOT NULL DEFAULT '',
  next_value  BIGINT NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, doc_type, scope)
);
```

**Ledger guard rails (SQL).** These protect the rule "debits equal credits, entries never change" even if application code has a bug:

```sql
-- 1. Entries must balance, checked at commit time.
CREATE FUNCTION assert_entry_balanced() RETURNS trigger AS $$
DECLARE d BIGINT; c BIGINT;
BEGIN
  SELECT COALESCE(SUM(debit),0), COALESCE(SUM(credit),0)
    INTO d, c FROM journal_lines WHERE entry_id = NEW.entry_id;
  IF d <> c THEN
    RAISE EXCEPTION 'Journal entry % is not balanced (debit %, credit %)', NEW.entry_id, d, c;
  END IF;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_entry_balanced
  AFTER INSERT ON journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_entry_balanced();

-- 2. Posted entries and lines are append-only.
CREATE FUNCTION forbid_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: the ledger is append-only', TG_OP, TG_TABLE_NAME;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_lines_immutable   BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER trg_entries_immutable BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- 3. Closed periods accept no new entries.
CREATE FUNCTION assert_period_open() RETURNS trigger AS $$
BEGIN
  IF (SELECT status FROM fiscal_periods WHERE id = NEW.period_id) <> 'open' THEN
    RAISE EXCEPTION 'Period % is closed', NEW.period_id;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_period_open BEFORE INSERT ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION assert_period_open();
```

A correction is a new entry with `reversal_of_id` pointing at the original, followed by the corrected entry.

**Gap-free numbering.** The next number is taken with a row lock inside the same transaction as the document insert, so two users never get the same number and a rolled-back save never burns one:

```sql
UPDATE document_sequences
   SET next_value = next_value + 1
 WHERE tenant_id = $1 AND doc_type = $2 AND scope = $3
RETURNING prefix, next_value - 1 AS value;
```

```sql
-- Sales and purchase documents -------------------------------------------

CREATE TABLE contacts (
  id                 UUID PRIMARY KEY,
  tenant_id          UUID NOT NULL REFERENCES tenants(id),
  type               TEXT NOT NULL DEFAULT 'company' CHECK (type IN ('person','company')),
  name               TEXT NOT NULL,
  contact_person     TEXT,
  email              CITEXT,
  phone_e164         TEXT,                             -- normalised, always text
  address            TEXT,
  tax_id             TEXT,
  is_customer        BOOLEAN NOT NULL DEFAULT false,
  is_supplier        BOOLEAN NOT NULL DEFAULT false,
  credit_limit       BIGINT,
  payment_terms_days SMALLINT,
  bank_details_enc   BYTEA,                            -- field-level encrypted
  tags               TEXT[] NOT NULL DEFAULT '{}',
  owner_user_id      UUID,
  deleted_at         TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX contacts_name_trgm ON contacts USING gin (name gin_trgm_ops);

CREATE TABLE invoices (
  id               UUID PRIMARY KEY,
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  kind             TEXT NOT NULL CHECK (kind IN ('sales','purchase')),
  number           TEXT NOT NULL,
  contact_id       UUID NOT NULL,
  branch_id        UUID,
  project_id       UUID,
  issue_date       DATE NOT NULL,
  due_date         DATE,
  currency         CHAR(3) NOT NULL,
  subtotal         BIGINT NOT NULL,
  discount_total   BIGINT NOT NULL DEFAULT 0,
  tax_total        BIGINT NOT NULL DEFAULT 0,
  total            BIGINT NOT NULL,
  amount_paid      BIGINT NOT NULL DEFAULT 0,
  status           TEXT NOT NULL CHECK (status IN
                     ('draft','submitted','partially_paid','paid','overdue','cancelled')),
  journal_entry_id UUID,
  notes            TEXT,
  version          INTEGER NOT NULL DEFAULT 1,
  created_by       UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, number),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id),
  CHECK (amount_paid >= 0 AND amount_paid <= total)
);

CREATE TABLE invoice_lines (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL,
  invoice_id    UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  line_no       SMALLINT NOT NULL,
  item_id       UUID,
  description   TEXT NOT NULL,
  quantity      NUMERIC(18,4) NOT NULL CHECK (quantity > 0),
  unit_price    BIGINT NOT NULL CHECK (unit_price >= 0),
  discount      BIGINT NOT NULL DEFAULT 0,
  tax_rate_id   UUID,
  tax_amount    BIGINT NOT NULL DEFAULT 0,
  line_total    BIGINT NOT NULL,
  account_id    UUID,
  UNIQUE (invoice_id, line_no)
);

CREATE TABLE payments (
  id               UUID PRIMARY KEY,
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  kind             TEXT NOT NULL CHECK (kind IN ('receipt','payment')),
  number           TEXT NOT NULL,
  contact_id       UUID NOT NULL,
  method           TEXT NOT NULL CHECK (method IN ('cash','transfer','cheque','card','pos','mobile_money')),
  bank_account_id  UUID,                                -- NULL = cash
  amount           BIGINT NOT NULL CHECK (amount > 0),
  payment_date     DATE NOT NULL,
  reference        TEXT,
  journal_entry_id UUID,
  created_by       UUID,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, number)
);

CREATE TABLE payment_allocations (
  tenant_id   UUID NOT NULL,
  payment_id  UUID NOT NULL REFERENCES payments(id),
  invoice_id  UUID NOT NULL REFERENCES invoices(id),
  amount      BIGINT NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payment_id, invoice_id)
);
```

```sql
-- Inventory -----------------------------------------------------------------

CREATE TABLE stock_balances (
  tenant_id     UUID NOT NULL,
  item_id       UUID NOT NULL,
  warehouse_id  UUID NOT NULL,
  quantity      NUMERIC(18,4) NOT NULL DEFAULT 0,
  avg_cost      BIGINT NOT NULL DEFAULT 0,            -- per unit, minor units
  value         BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, item_id, warehouse_id)
);

CREATE TABLE stock_ledger (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL,
  item_id       UUID NOT NULL,
  warehouse_id  UUID NOT NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN
                  ('receipt','issue','transfer_in','transfer_out','adjustment','opening','sale','purchase','return')),
  quantity      NUMERIC(18,4) NOT NULL,               -- positive in, negative out
  unit_cost     BIGINT NOT NULL,
  value         BIGINT NOT NULL,
  balance_qty   NUMERIC(18,4) NOT NULL,               -- running balance after this movement
  source_type   TEXT,
  source_id     UUID,
  journal_entry_id UUID,
  moved_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stock_ledger_item_idx ON stock_ledger (tenant_id, item_id, moved_at);
```

```sql
-- Workflow, audit, outbox, idempotency ---------------------------------------

CREATE TABLE workflow_instances (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL,
  definition_id  UUID NOT NULL,
  doc_type       TEXT NOT NULL,
  doc_id         UUID NOT NULL,
  current_state  TEXT NOT NULL,
  created_by     UUID NOT NULL,                       -- for separation of duties
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, doc_type, doc_id)
);

CREATE TABLE audit_log (
  id           UUID NOT NULL,
  tenant_id    UUID,                                  -- NULL for platform events
  actor_type   TEXT NOT NULL,
  actor_id     UUID,
  actor_role   TEXT,
  branch_id    UUID,
  module       TEXT NOT NULL,
  action       TEXT NOT NULL,                         -- create, update, delete, approve, login, export, ...
  entity_type  TEXT,
  entity_id    UUID,
  summary      TEXT,
  changes      JSONB,                                 -- {"field": {"from": x, "to": y}}, secrets removed
  ip           INET,
  source       TEXT NOT NULL,                         -- web, api, system
  request_id   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);
-- Monthly partitions are created ahead of time by a scheduled job.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM barakah_app, barakah_platform;

CREATE TABLE outbox_events (
  id             BIGSERIAL PRIMARY KEY,
  tenant_id      UUID,
  event_type     TEXT NOT NULL,
  aggregate_type TEXT NOT NULL,
  aggregate_id   UUID NOT NULL,
  payload        JSONB NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at   TIMESTAMPTZ
);
CREATE INDEX outbox_unpublished ON outbox_events (id) WHERE published_at IS NULL;

CREATE TABLE idempotency_keys (
  tenant_id     UUID NOT NULL,
  key           TEXT NOT NULL,
  request_hash  TEXT NOT NULL,
  response_code SMALLINT,
  response_body JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, key)
);
```

### 6.4 Table catalogue

The remaining tables, by module. All carry the standard columns from 6.1.

| Module | Tables |
|---|---|
| Tenancy and access | `branches`, `roles`, `role_permissions`, `permissions`, `invitations`, `refresh_tokens`, `password_resets`, `support_access_grants`, `platform_users`, `platform_roles` |
| Settings | `tenant_settings`, `tax_rates`, `bank_accounts`, `feature_flags`, `notification_preferences` |
| Billing | `billing_invoices`, `billing_payments`, `payment_provider_events` (raw webhooks), `discount_codes` (P1), `settlements`, `settlement_lines` |
| Accounting | `fiscal_years`, `bank_statement_lines`, `bank_reconciliations`, `requisitions`, `requisition_lines`, `waybills`, `waybill_lines`, `credit_notes`, `recurring_journals` (P1), `exchange_rates` (P1) |
| Inventory | `items`, `item_groups`, `uoms`, `uom_conversions`, `warehouses`, `stock_entries`, `stock_entry_lines`, `stock_counts` (P1) |
| HR | `employees`, `departments`, `designations`, `employee_documents`, `leave_types`, `leave_balances`, `leave_requests`, `shifts`, `attendance_records`, `appraisal_cycles`, `appraisals`, `staff_loans` (P1) |
| Payroll | `salary_components`, `salary_structures`, `salary_structure_components`, `employee_salaries`, `tax_tables`, `tax_table_bands`, `payroll_runs`, `payroll_run_items`, `payroll_run_item_lines`, `payroll_adjustments` |
| CRM | `lead_sources`, `leads`, `lead_activities` (P1) |
| Assets | `asset_categories`, `assets`, `asset_depreciation_runs`, `asset_depreciation_lines`, `asset_disposals`, `asset_maintenance` (P1) |
| Projects | `projects`, `project_tasks` (P1), `project_timesheets` (P1), `project_budget_lines` |
| Budgeting (P1) | `budget_periods`, `budgets`, `budget_lines` |
| Documents | `files`, `file_links`, `file_scans` |
| QHSE (P1) | `qhse_incidents`, `qhse_audits`, `qhse_inspections`, `qhse_trainings`, `qhse_compliance_items` |
| Workflow | `workflow_definitions`, `workflow_states`, `workflow_transitions`, `workflow_history` |
| Islamic finance | `zakah_settings`, `nisab_values` (platform), `zakah_assessments`, `zakah_assessment_lines`, `zakah_payments`, `funds`, `donors`, `donations`, `campaigns`, `beneficiaries`, `disbursements`, `waqf_assets`, `qard_hasan_loans`, `qard_hasan_repayments`, `islamic_contracts` (P1), `contract_schedules` (P1), `takaful_providers` (P1), `takaful_policies` (P1) |
| Readiness and funding | `readiness_scores`, `consents`, `funding_applications`, `funding_documents`, `application_events`, `institutions` (P1), `routing_rules` (P1) |
| Investments | `investment_listings`, `investment_documents`, `investment_applications` |
| Agents | `agents`, `commission_rules`, `commissions`, `payout_requests` |
| Support and messaging | `support_tickets`, `ticket_messages`, `ticket_attachments`, `broadcasts`, `broadcast_recipients`, `notifications`, `email_log` |
| KYC | `kyc_submissions`, `kyc_documents`, `kyc_reviews` |
| Website | `leads_web` (demo and contact requests), `site_content` |
| Platform | `platform_settings`, `webhook_endpoints` (P2), `jobs_log` |

### 6.5 Indexing and performance notes

- Every list screen has an index that matches its default filter and sort, always starting with `tenant_id`.
- Reports that read the ledger use `period_balances` for totals and `journal_lines` for drill-down.
- `journal_lines` is the largest table. Partitioning by hash of `tenant_id` or by date range is a planned option once a tenant exceeds roughly 20 million lines or the table passes about 200 million rows (section 14).
- Text search on names uses `pg_trgm`. Full-text search for documents is P1.
- Statistics targets are raised on `tenant_id` columns so the planner estimates tenant-sized scans correctly.

---

## 7. Core engines and domain logic

Each engine below is a service inside the modular monolith. Other modules call it through its public interface only.

### 7.1 Posting engine (ledger)

**Purpose.** The single path by which anything reaches the ledger. Sales, purchases, payments, payroll, depreciation, stock movements, donations, zakah payments and manual journals all produce a `PostingRequest`. The engine validates it and writes the journal entry.

```ts
export interface PostingRequest {
  tenantId: string;
  entryDate: string;                 // ISO date
  sourceType: string;                // 'sales_invoice' | 'payment' | 'payroll_run' | ...
  sourceId: string;
  branchId?: string;
  currency: string;
  memo?: string;
  reversalOfId?: string;
  lines: Array<{
    accountCode: string;             // resolved to account_id by the engine
    debit?: bigint;
    credit?: bigint;
    contactId?: string;
    projectId?: string;
    fundId?: string;
    fxRate?: string;
    memo?: string;
  }>;
}
```

**Steps (one database transaction):**

1. Check the source has not been posted already (unique key on source type, source ID and reversal reference). A repeat call returns the existing entry, so retries are safe.
2. Resolve the fiscal period from `entryDate`. Reject if there is none or it is closed.
3. Resolve account codes through the **account mapping** (for example `AR_CONTROL`, `SALES_REVENUE`, `VAT_OUTPUT`, `INVENTORY`, `COGS`). Mappings are per tenant and editable, so a business can change which account receives sales without code changes.
4. Check totals: sum of debits equals sum of credits, at least two lines, every amount positive, every account active and not a header account.
5. Check fund rules: a line that touches a restricted fund must carry `fundId`, and the fund must have enough balance for a debit to its liability or net-asset account.
6. Take the next `entry_no` from the sequence, insert the entry and lines, and update `period_balances` using an upsert that adds the line totals.
7. Write the outbox event `JournalPosted`.

The database triggers in section 6.3 are the last line of defence. The engine's own checks exist to give clear error messages before the trigger fires.

**Reversal.** `reverse(entryId, reason, date)` builds a mirror entry (debits and credits swapped), links it with `reversal_of_id`, and marks the source document as reversed or cancelled. An entry can be reversed only once.

**Foreign currency.** Lines carry the transaction amount in base currency and the `fx_rate` used. Revaluation of open foreign balances is P1 and posts to an unrealised gain or loss account.

**Account mapping (examples).**

| Key | Default account | Used by |
|---|---|---|
| `AR_CONTROL` | 1200 Accounts receivable | Sales invoices, receipts |
| `AP_CONTROL` | 2100 Accounts payable | Purchase invoices, payments |
| `SALES_REVENUE` | 4000 Sales | Sales invoices |
| `VAT_OUTPUT` / `VAT_INPUT` | 2300 / 1300 | Invoices |
| `INVENTORY` | 1400 Inventory | Stock movements |
| `COGS` | 5000 Cost of goods sold | Sales of stock items |
| `PAYROLL_EXPENSE` | 6100 Salaries | Payroll posting |
| `PAYE_PAYABLE`, `PENSION_PAYABLE`, `NHF_PAYABLE` | 2400 range | Payroll posting |
| `ZAKAH_PAYABLE` | 2500 | Zakah assessments and payments |
| `FUND_RESTRICTED_NET` | 3300 | Restricted donations |
| `NON_COMPLIANT_INCOME` | 2600 | Purification workflow |

**Typical postings.**

| Event | Debit | Credit |
|---|---|---|
| Sales invoice (stock item) | AR; COGS | Sales; VAT output; Inventory |
| Receipt against invoice | Bank or cash | AR |
| Purchase invoice (stock item) | Inventory; VAT input | AP |
| Payment to supplier | AP | Bank or cash |
| Payroll approval | Salaries; employer pension | Net pay payable; PAYE payable; pension payable; NHF payable |
| Payroll payment | Net pay payable | Bank |
| Depreciation | Depreciation expense | Accumulated depreciation |
| Restricted donation | Bank | Fund balance (restricted) |
| Zakah paid | Zakah payable | Bank |

### 7.2 Inventory engine

**Costing method.** Weighted average cost per item per warehouse. FIFO is P2.

**Receipt of stock** (`qty > 0`, `unitCost`):

```
newValue = oldValue + qty * unitCost
newQty   = oldQty + qty
avgCost  = round(newValue / newQty)         // half-up, minor units
```

**Issue of stock** (`qty < 0`) uses the current `avgCost` and does not change it. The cost of goods sold is `abs(qty) * avgCost`.

**Concurrency.** The balance row is locked with `SELECT ... FOR UPDATE` in the same transaction as the ledger insert. Locks are always taken in item ID order to avoid deadlocks when an invoice has many lines.

**Negative stock policy.** A tenant setting: `block` (default), `warn` or `allow`. When `block`, an issue that would take the balance below zero fails with `INSUFFICIENT_STOCK` and lists the shortfall per item. When negative stock is allowed, costing uses the last known average cost and the item is flagged for review.

**Transfers.** One `transfer_out` and one `transfer_in` movement in a single transaction, at the source warehouse's average cost. The destination's average is recalculated like a receipt.

**Adjustments and counts.** A count creates adjustment movements for the difference, posted to an inventory adjustment account, and needs approval above a threshold.

**Integrity check.** A nightly job verifies that `stock_balances.quantity` equals the sum of `stock_ledger.quantity` and that the inventory control account equals the sum of balance values. Differences raise an alert.

### 7.3 Payroll engine

**Inputs.** Employees with an active salary structure, attendance and leave for the period, one-off adjustments, loan deductions (P1), and the statutory tax table in force on the pay date.

**Run lifecycle.** `draft` then `calculated` then `submitted` then `approved` then `posted` then `paid`. A run in `calculated` can be recalculated. After `approved` it is locked; changes need a reversal.

**Calculation.** For each employee:

1. Compute each earning component. A component is either a fixed amount, a percentage of another component, or a formula.
2. Compute pro-rating for partial months (joiners, leavers, unpaid leave) using calendar days or working days, as set per tenant.
3. Apply statutory deductions in order: pension (employee share), NHF, then PAYE on taxable pay after reliefs.
4. Apply other deductions and adjustments.
5. Compute employer contributions (employer pension, NSITF, ITF) as cost lines, not deductions.
6. Net pay is gross earnings less all deductions.

**Statutory data is data, not code.** Tax bands, relief rules, pension rates and caps live in versioned tables (`tax_tables`, `tax_table_bands`) with an effective date. When the law changes, an administrator adds a new version. Old runs keep pointing to the version they used, so historical payslips never change.

Example of a band table (illustrative values only; the actual figures are loaded and verified against the current tax law before launch):

| Band order | Band width (annual) | Rate |
|---|---|---|
| 1 | first band | rate 1 |
| 2 | next band | rate 2 |
| n | remainder | top rate |

**Formula evaluator.** Custom components may use formulas such as `BASIC * 0.10`. Formulas are parsed by a small expression parser (numbers, `+ - * /`, parentheses, named variables, `MIN`, `MAX`, `ROUND`). They are never run with `eval` or any general script engine. Variables are limited to a whitelist (component codes, `DAYS_IN_PERIOD`, `DAYS_WORKED`). Division by zero and unknown variables fail the calculation of that employee with a clear message.

**Outputs.** One `payroll_run_item` per employee and its lines, payslip PDFs (generated asynchronously), a bank payment file (CSV in the bank's upload format, configurable), statutory schedules (PAYE, pension, NHF), and the journal entry on posting.

**Precision.** All amounts are integers in kobo. Percentages use exact decimal arithmetic (library `decimal.js` or integer basis points); rounding is half-up at the line level and the rounding difference is allocated to the largest line so totals reconcile.

### 7.4 Workflow engine

**Model.** A workflow definition belongs to a document type and has states, transitions and rules. Each transition names the permission needed, the next state and optional conditions.

```json
{
  "docType": "purchase_invoice",
  "states": ["draft", "submitted", "approved", "rejected", "posted"],
  "transitions": [
    { "from": "draft",     "to": "submitted", "action": "submit",  "permission": "accounting:purchase:create" },
    { "from": "submitted", "to": "approved",  "action": "approve", "permission": "accounting:purchase:approve",
      "rules": [{ "type": "amountAtMost", "field": "total", "value": 50000000 }, { "type": "notCreator" }] },
    { "from": "submitted", "to": "rejected",  "action": "reject",  "permission": "accounting:purchase:approve", "requireComment": true },
    { "from": "approved",  "to": "posted",    "action": "post",    "permission": "accounting:purchase:post", "system": true }
  ]
}
```

**Rules supported.**

- `notCreator`: the approver cannot be the creator (separation of duties).
- `amountAtMost` and `amountAbove`: amount thresholds that route to different approvers or levels.
- `sameBranch`: the approver must belong to the document's branch.
- `delegate`: an approver can delegate for a date range; the delegate's action is recorded as "on behalf of".

**Guarantees.** Each transition runs in a transaction that checks the current state and version (optimistic lock), writes `workflow_history` and an audit entry, and emits an outbox event. An illegal transition returns `409 INVALID_TRANSITION`.

**Escalation.** A scheduled job finds approvals pending longer than the configured time and notifies the next level (P1).

### 7.5 Authorisation (RBAC) engine

**Permission format.** `module:resource:action`, for example `accounting:invoice:create`, `hr:employee:read`, `payroll:run:approve`. Wildcards (`accounting:*:read`) are allowed in role definitions only and are expanded when the token is built.

**Evaluation order for a request:**

1. Authenticated and token valid.
2. Tenant active and subscription state allows the action (read-only when expired or past due after grace).
3. Module is in the plan's entitlements. If not, return `402 MODULE_NOT_IN_PLAN` with an upgrade hint.
4. User holds the permission.
5. Branch scope allows the record.
6. Record-level rule if any (own records only, creator cannot approve).

**Implementation.** A NestJS guard reads required permissions from a decorator, and an interceptor adds the tenant and branch scope to the request context.

```ts
@Post(':id/approve')
@RequirePermission('accounting:purchase:approve')
@RequireModule('accounting')
approve(@Param('id') id: string, @Ctx() ctx: RequestContext) { ... }
```

**Caching.** The resolved permission set is built at login and refreshed on role change using a version number held in Redis. When an administrator edits a role, the version increments and the next request rebuilds the set, so changes apply within seconds without forcing a logout.

**Permission catalogue.** Defined in code as a typed list and synchronised to the `permissions` table on deploy. A CI check fails if a route requires a permission that is not in the catalogue.

### 7.6 Billing and subscription engine

**States.**

```mermaid
stateDiagram-v2
  [*] --> trialing: sign up
  trialing --> active: payment confirmed
  trialing --> expired: trial ends unpaid
  active --> past_due: renewal fails
  past_due --> active: payment confirmed in grace
  past_due --> expired: grace ends
  active --> cancelled: cancel at period end
  expired --> active: payment confirmed
  cancelled --> active: resubscribe
```

**Rules.**

- Trial length, grace days and read-only behaviour are configuration (default 14 days trial, 7 days grace).
- When expired, the tenant keeps read and export access and loses write access to everything except billing.
- Plan change takes effect at the next renewal for downgrades and immediately for upgrades. P0 charges the price difference for the current period using full-period rules (PRD BILL-010). Day-by-day pro-rata is P1 (PRD BILL-010a).
- Plans are versioned. Existing subscribers keep the version they bought until they change plan or an administrator migrates them.

**Payment flow (Paystack first).**

1. The server creates a `billing_invoice` and calls the provider's initialise endpoint with a unique reference derived from the invoice ID.
2. The user pays on the provider's page and returns to a callback URL.
3. The callback page only shows "verifying". Activation never trusts the callback.
4. The provider's **webhook** is the source of truth. The handler:
   - verifies the HMAC signature (`x-paystack-signature`, SHA-512 of the raw body with the secret key) using a constant-time comparison;
   - stores the raw event in `payment_provider_events` with a unique constraint on the provider event ID, so a replay is ignored;
   - calls the provider's **verify** endpoint to confirm status and amount;
   - checks the amount and currency equal the invoice, within the expected reference;
   - in one transaction marks the invoice paid, creates `billing_payments`, activates or renews the subscription, writes a settlement snapshot, and emits `SubscriptionActivated`.
5. A reconciliation job runs every hour for invoices still pending after 15 minutes and verifies them with the provider, to cover lost webhooks.

**Settlement snapshot (distribution partner).** At the moment of payment the system stores the plan version, the Mtech price, the partner price (one third of the Mtech price at launch, configurable per plan version), the partner or agent attributed to the tenant, and the resulting amounts. Later price changes never alter past settlements. Admin finance views read from these snapshots.

**Refunds and disputes.** Handled manually by an administrator in P0 (record the refund, adjust the subscription, write an audit entry). Provider refund API calls are P1.

### 7.7 Zakah engine

**Inputs.** Assessment date (Gregorian, with the Hijri equivalent), the tenant's zakah settings (method, nisab basis, rate), and account balances grouped by zakah category.

**Categories and default mapping.**

| Category | Ledger source | Treatment |
|---|---|---|
| Cash and bank | Accounts with subtype cash and bank | Included at balance |
| Receivables | Receivable accounts | Included if the debt is expected to be collected (configurable per account, with a bad-debt exclusion) |
| Trade inventory | Inventory accounts | Included at cost (market value override allowed) |
| Investments | Investment accounts | Included per tenant setting |
| Short-term liabilities | Payables due within the year | Deducted |
| Fixed assets | Fixed asset accounts | Excluded (not zakatable) |

**Algorithm.**

```
zakatable   = cash + collectible_receivables + inventory + investments
net_wealth  = zakatable - deductible_liabilities
nisab       = nisab_weight * price_per_gram(basis)      // gold 85 g or silver 595 g
if net_wealth >= nisab:
    zakah_due = net_wealth * rate                       // 2.5% on the Gregorian year
                                                        // 2.5775% if the tenant uses the 354 day year
else:
    zakah_due = 0
```

Two details are explicit settings:

- **Nisab basis.** Silver or gold. The default for businesses is silver because it is lower and favours the recipient; the choice is shown and explained to the user and recorded on the assessment.
- **Year basis.** Hijri (354 days, rate 2.5%) or Gregorian (365 days, rate 2.5775% to compensate for the shorter lunar year). The user's choice is stored per assessment.

**Nisab values.** The platform administrator maintains a `nisab_values` table (date, metal, price per gram in NGN, source). A user can override with their own price and the override is recorded.

**Hawl.** The engine records the date the tenant's wealth first reached nisab and the Hijri due date one lunar year later. If wealth fell below nisab during the year, the user is asked to confirm whether the hawl restarted. The engine does not decide this silently.

**Workflow.** `draft` then `finalised` (locked, snapshot of every input stored in `zakah_assessment_lines`) then `partially_paid` or `paid`. Payments post to the ledger (Dr Zakah payable, Cr Bank) and can be linked to a disbursement from the zakah fund.

**Reminders.** A scheduled job sends reminders 30, 7 and 1 days before the Hijri due date.

**Hijri dates.** Conversion uses the Umm al-Qura calendar through a tested library, with a documented tolerance of one day. The user can adjust the date by one day to match local moon sighting. Fixed-date calculations always store both the Gregorian and Hijri dates.

**Disclaimer.** The output page states that the figure is a calculation aid based on the chosen method and that the user should consult a qualified scholar for personal rulings.

### 7.8 Funds, donations and restricted money

- A **fund** has a type (zakah, sadaqah, waqf, qard hasan, general, project-restricted), an optional restriction text, and a ledger dimension.
- A **donation** posts Dr Bank, Cr Fund balance, tagged with `fund_id`, and generates a numbered receipt.
- A **disbursement** is allowed only when `fund balance >= amount` and (for restricted funds) the purpose matches the restriction. Violations return `409 FUND_RESTRICTION`. Overrides need a specific permission and a written reason, and are audited.
- **Fund balance** is computed from the ledger lines carrying the fund dimension, never from a separate counter that could drift.
- **Waqf** assets have a register entry. Waqf principal is not spendable; only the income is posted to the spendable fund.
- **Qard hasan** loans have a schedule of repayments with no profit. Overdue repayments create reminders. Early repayment is accepted without penalty. Write-off is a workflow with approval.
- **Purification (P1).** Income posted to accounts flagged `non_compliant_income` accumulates in a purification balance. The user can create a charitable disbursement that clears it.

### 7.9 Islamic contracts (P1)

Contracts are modelled as templates over a common engine. Each has a parameter form, a schedule generator and a posting map.

| Contract | Key inputs | Schedule logic |
|---|---|---|
| Murabaha | Cost, markup (fixed amount or rate), term, instalments | Selling price fixed at signing; equal instalments of selling price; no late-payment growth of principal |
| Ijarah | Asset cost, rental, term, purchase option | Periodic rental income; depreciation on the asset; optional transfer at end |
| Musharakah (diminishing) | Total capital, shares, unit price, rental rate | Rental on the partner's share plus unit purchase each period |
| Mudarabah | Capital, profit-sharing ratio | Profit split by ratio at period end; losses borne by capital provider |
| Salam, Istisna | Price, delivery date, specifications | Milestone-based receipts and delivery tracking |

The generator is a pure function (`inputs -> schedule[]`), covered by unit and property-based tests (total of instalments equals selling price, no negative balances). Posting uses the posting engine with contract-specific mappings.

### 7.10 Readiness score

The score (0 to 100) estimates how ready a business is for financing, from data the system already holds. The weights below are the proposal and are confirmed in Milestone 1.

| Dimension | Weight | Examples of signals |
|---|---|---|
| Identity and compliance | 20 | KYC verified, CAC, tax ID, business address |
| Financial records | 25 | Months of bookkeeping, reconciled bank accounts, closed periods |
| Revenue and trading activity | 20 | Invoice volume, collection rate, revenue trend |
| Financial health | 15 | Positive cash flow, receivable ageing, payable discipline |
| Governance | 10 | Roles used, approvals used, audit log activity |
| Documentation | 10 | Uploaded registration and financial documents |

Each dimension returns a number between 0 and its weight, with the contributing signals stored as JSON so the user sees what to improve. Scores are recalculated nightly and when key events occur. The history is kept in `readiness_scores` so trends can be shown. The score is advisory and never an approval decision.

### 7.11 Funding application routing

Applications have a status path: `draft`, `submitted`, `under_review`, `more_info_requested`, `matched` or `declined`, `offer_made`, `accepted` or `withdrawn`, `closed`. Every change writes `application_events`. In P0 an administrator manually reviews and forwards applications, and the user sees status updates. Institution matching rules and partner API submission are P1.

Consent is captured per application: the user sees exactly which data and documents will be shared and who sees them, and the consent record (text version, time, IP) is stored.

### 7.12 Agents and commissions

- A tenant is attributed to an agent through a referral code at signup, recorded on `tenants.agent_id`. Attribution cannot be changed by the agent.
- A **commission rule** defines rate or fixed amount, applicable plans, first payment only or recurring, and an effective period.
- On `SubscriptionActivated` and on each renewal payment, the engine creates a `commission` in `pending` status, referencing the billing payment and the rule used. The unique key (billing payment, agent, rule) prevents duplicates.
- A commission becomes `payable` after the clawback window passes without a refund (configurable). Payout requests collect payable commissions; an administrator approves and marks them paid, with the transfer reference.
- All commission amounts are snapshots and are never recalculated after creation.

### 7.13 Notification engine

- Domain events from the outbox are mapped to notification templates. The worker renders the template with the user's locale and sends via the channel adapters (in-app, email, SMS, WhatsApp as P1).
- Per-user preferences decide which categories go to which channels. Security and billing messages cannot be switched off.
- Each send is recorded in `email_log` or `notifications` with the provider message ID and status. Failed sends are retried with exponential backoff up to five times, then marked failed and visible to administrators.
- Templates are stored in the repository as MJML with variables validated by Zod, and tested with snapshot tests.
- Broadcasts from the admin console are queued in batches, honour opt-outs for marketing categories, and report delivered, failed and opened counts where the channel supports it.

### 7.14 Background jobs

| Queue | Jobs | Notes |
|---|---|---|
| `outbox` | Publish outbox events to handlers | Polls every second; `SELECT ... FOR UPDATE SKIP LOCKED` batches |
| `notifications` | Send email, SMS, in-app | Retries with backoff |
| `reports` | Generate PDF and Excel exports | Concurrency limit per tenant |
| `billing` | Reconcile pending payments, expire trials, send renewal reminders | Scheduled |
| `accounting` | Recurring invoices and journals, depreciation runs, overdue marking | Scheduled, idempotent per period |
| `zakah` | Hijri date reminders, nisab reminder to admins | Scheduled |
| `readiness` | Nightly score recalculation | Batched per tenant |
| `maintenance` | Create audit partitions, purge expired files and tokens, integrity checks | Scheduled |
| `files` | Virus scan, thumbnail | Triggered on upload |

All jobs carry the tenant ID, are idempotent (job ID derived from the business key), and write start, finish and failure to `jobs_log`. A dead-letter queue and an admin screen show failed jobs.

---

## 8. API design

### 8.1 Conventions

| Topic | Rule |
|---|---|
| Style | REST over HTTPS, JSON bodies, versioned under `/api/v1` |
| Contracts | Request and response schemas are Zod schemas in `packages/contracts`; OpenAPI 3.1 is generated from them and published in every environment except production (behind admin login there) |
| Naming | Plural nouns, kebab-case paths, camelCase JSON fields |
| Identifiers | UUIDv7 strings |
| Money | `{ "amount": "1250000", "currency": "NGN" }` where amount is an integer string of minor units (avoids JavaScript number limits) |
| Dates | Dates as `YYYY-MM-DD`; timestamps as ISO 8601 UTC with `Z`; display conversion to Africa/Lagos happens in the client |
| Pagination | Cursor-based: `?limit=50&cursor=...`, response `{ data, nextCursor }`; limit capped at 200 |
| Filtering and sorting | `?filter[status]=paid&sort=-issueDate`, only on indexed fields listed in the contract |
| Concurrency | `ETag` and `If-Match` on updates of documents that carry a `version` |
| Idempotency | `Idempotency-Key` header required on all POSTs that create money-affecting records (payments, invoices submit, payroll approve, donations); stored 24 hours |
| Tenant | Taken from the access token; never from the URL or body |
| Errors | RFC 7807 `application/problem+json` |
| Rate limits | `429` with `Retry-After`; limits in 5.7 |
| Compression | gzip or brotli |

**Error shape.**

```json
{
  "type": "https://docs.barakahsuite.com/errors/insufficient-stock",
  "title": "Insufficient stock",
  "status": 409,
  "code": "INSUFFICIENT_STOCK",
  "detail": "Item SKU-014 has 3 units available in Main Warehouse but 5 were requested.",
  "requestId": "01JC3Q8S2H7XV9T4N6M0",
  "errors": [
    { "path": "lines[0].quantity", "message": "Only 3 available", "code": "OUT_OF_STOCK" }
  ]
}
```

Messages shown to users are keys translated by the front end; `detail` is for developers and support.

**Standard status codes.** `200`, `201`, `204`, `400` (malformed), `401` (not authenticated), `402` (module not in plan or subscription state), `403` (no permission), `404`, `409` (state conflict, version conflict, business rule), `412` (If-Match failed), `422` (validation), `429`, `500`, `503`.

### 8.2 Endpoint catalogue

The catalogue lists resource groups with their main operations. Full request and response schemas are in the generated OpenAPI document.

**Authentication and account** (`/auth`, `/me`)

| Method and path | Purpose |
|---|---|
| `POST /auth/register` | Create account and tenant (idempotent on request ID) |
| `POST /auth/login` | Email and password; returns challenge if 2FA is on |
| `POST /auth/2fa/verify` | Complete login with TOTP or recovery code |
| `POST /auth/refresh` | Rotate refresh token |
| `POST /auth/logout` | Revoke the session |
| `POST /auth/forgot-password`, `POST /auth/reset-password` | Reset flow |
| `POST /auth/verify-email` | Email verification |
| `GET /me`, `PATCH /me` | Profile |
| `GET /me/tenants`, `POST /me/switch-tenant` | Tenant list and switch |
| `GET /me/sessions`, `DELETE /me/sessions/:id` | Session management |
| `POST /me/2fa/enable`, `POST /me/2fa/disable` | Two-factor management |

**Organisation, users and roles** (`/org`)

| Method and path | Purpose |
|---|---|
| `GET/PATCH /org/profile` | Business profile, logo |
| `GET/POST/PATCH /org/branches` | Branches |
| `GET/POST /org/users`, `PATCH /org/users/:id`, `POST /org/users/:id/deactivate` | Users |
| `POST /org/invitations`, `POST /org/invitations/:token/accept` | Invitations |
| `GET/POST/PATCH/DELETE /org/roles` | Roles; `GET /org/permissions` for the catalogue |
| `GET/PATCH /org/settings` | Tenant settings (numbering, negative stock, tax, zakah) |
| `GET /org/audit-log` | Audit search and export |

**Billing** (`/billing`)

| Method and path | Purpose |
|---|---|
| `GET /billing/plans` | Plans with modules and prices |
| `GET /billing/subscription` | Current state, trial end, usage against limits |
| `POST /billing/checkout` | Create billing invoice and payment session |
| `GET /billing/invoices`, `GET /billing/invoices/:id` | History and receipts |
| `POST /billing/cancel`, `POST /billing/resume` | Cancel at period end, resume |
| `POST /webhooks/paystack`, `POST /webhooks/flutterwave` | Provider webhooks (signature verified, no auth) |

**Accounting** (`/accounting`)

| Method and path | Purpose |
|---|---|
| `GET/POST/PATCH /accounting/accounts` | Chart of accounts |
| `GET/POST /accounting/journals`, `POST /accounting/journals/:id/reverse` | Manual journals |
| `GET/POST/PATCH /accounting/invoices`, `POST .../:id/submit`, `.../cancel` | Sales and purchase invoices (`kind` filter) |
| `GET/POST /accounting/payments`, `POST /accounting/payments/:id/allocate` | Receipts and payments |
| `GET/POST /accounting/credit-notes` | Credit notes |
| `GET/POST /accounting/bank-accounts`, `POST .../:id/statements/import` | Banking and CSV import |
| `GET/POST /accounting/reconciliations` | Reconciliation sessions |
| `GET/POST /accounting/fiscal-periods/:id/close`, `.../reopen` | Period control |
| `GET/POST /accounting/requisitions`, `.../waybills` | Requisitions and waybills |

**Inventory** (`/inventory`)

| Method and path | Purpose |
|---|---|
| `GET/POST/PATCH /inventory/items`, `/item-groups`, `/uoms`, `/warehouses` | Master data |
| `GET /inventory/stock` | Balances by item and warehouse |
| `GET /inventory/ledger` | Movements for an item |
| `POST /inventory/receipts`, `/issues`, `/transfers`, `/adjustments` | Stock entries |

**People** (`/hr`, `/payroll`)

| Method and path | Purpose |
|---|---|
| `GET/POST/PATCH /hr/employees`, `/departments`, `/designations` | Employees |
| `GET/POST /hr/leave-requests`, `POST .../:id/approve`, `.../reject` | Leave |
| `GET/POST /hr/attendance` | Attendance |
| `GET/POST /payroll/components`, `/structures`, `/employee-salaries` | Setup |
| `GET/POST /payroll/runs`, `POST /payroll/runs/:id/calculate`, `/submit`, `/approve`, `/post`, `/pay` | Run lifecycle |
| `GET /payroll/runs/:id/items`, `GET /payroll/runs/:id/bank-file`, `GET /payroll/payslips/:id` | Outputs |
| `GET /payroll/statutory/:type` | PAYE, pension and NHF schedules |

**CRM, assets, projects, documents**

| Method and path | Purpose |
|---|---|
| `GET/POST/PATCH /crm/contacts`, `/crm/leads`, `POST /crm/leads/:id/convert` | Contacts and leads |
| `GET/POST/PATCH /assets`, `POST /assets/depreciation-runs`, `POST /assets/:id/dispose` | Fixed assets |
| `GET/POST/PATCH /projects`, `.../tasks`, `.../timesheets` | Projects (tasks and timesheets P1) |
| `POST /files/upload-url`, `POST /files/:id/complete`, `GET /files/:id/download-url` | Uploads and downloads through signed URLs |

**Islamic finance** (`/islamic`)

| Method and path | Purpose |
|---|---|
| `GET/PATCH /islamic/zakah/settings` | Method, nisab basis, year basis |
| `GET /islamic/zakah/preview` | Compute figures without saving |
| `POST /islamic/zakah/assessments`, `POST .../:id/finalise`, `POST .../:id/payments` | Assessment lifecycle |
| `GET/POST/PATCH /islamic/funds`, `GET /islamic/funds/:id/statement` | Funds |
| `GET/POST /islamic/donors`, `/donations`, `/campaigns` | Donor management |
| `GET/POST /islamic/beneficiaries`, `/disbursements`, `POST /islamic/disbursements/:id/approve` | Beneficiaries and disbursements |
| `GET/POST /islamic/waqf-assets`, `/qard-hasan/loans`, `.../repayments` | Waqf and qard hasan |
| `GET/POST /islamic/contracts`, `GET .../:id/schedule` | Contracts (P1) |
| `GET/POST /islamic/takaful/policies` | Takaful register (P1) |

**Funding and investments** (`/funding`, `/investments`)

| Method and path | Purpose |
|---|---|
| `GET /funding/readiness` | Current score and breakdown |
| `GET /funding/readiness/history` | Trend |
| `POST /funding/applications`, `GET/PATCH .../:id`, `POST .../:id/submit`, `.../withdraw` | Applications |
| `POST /funding/applications/:id/documents` | Supporting documents |
| `GET /investments/listings`, `POST /investments/listings/:id/apply` | Investment opportunities |

**Reports** (`/reports`)

| Method and path | Purpose |
|---|---|
| `GET /reports/catalogue` | Reports available to this user |
| `GET /reports/:key?from=&to=&branch=` | Run a report (JSON) |
| `POST /reports/:key/export` | Queue PDF or Excel export; returns job ID |
| `GET /jobs/:id` | Job status and download link |

**Support and notifications**

| Method and path | Purpose |
|---|---|
| `GET/POST /support/tickets`, `POST .../:id/messages` | Tickets |
| `GET /notifications`, `POST /notifications/read` | In-app notifications |
| `GET/PATCH /notifications/preferences` | Preferences |
| `GET/POST /kyc/submissions`, `POST /kyc/submissions/:id/documents` | KYC |
| `GET /agents/me`, `GET /agents/me/commissions`, `POST /agents/me/payouts` | Agent self-service |

**Admin API** (`/admin/v1`, separate host `admin-api` and separate token audience)

| Method and path | Purpose |
|---|---|
| `POST /admin/v1/auth/login`, `/2fa/verify`, `/refresh`, `/logout` | Staff authentication (two-factor mandatory) |
| `GET /admin/v1/overview` | Dashboard metrics |
| `GET /admin/v1/tenants`, `GET .../:id` | Search and detail |
| `POST /admin/v1/tenants/:id/suspend`, `/reactivate`, `/extend-trial`, `/change-plan` | Tenant actions (reason required) |
| `GET/POST /admin/v1/plans`, `POST .../:id/versions` | Plan management |
| `GET /admin/v1/finance/payments`, `/settlements`, `/revenue` | Finance views |
| `GET/POST /admin/v1/kyc`, `POST .../:id/approve`, `.../reject` | KYC review |
| `GET/POST /admin/v1/agents`, `/commissions`, `/payouts`, `POST .../:id/approve` | Agents and payouts |
| `GET/POST /admin/v1/funding/applications`, `.../:id/status` | Funding operations |
| `GET/POST /admin/v1/investments/listings` | Listing management |
| `GET /admin/v1/support/tickets`, `POST .../:id/reply`, `.../assign` | Support desk |
| `POST /admin/v1/broadcasts`, `GET /admin/v1/broadcasts/:id` | Broadcasts |
| `GET /admin/v1/audit-log` | Platform audit |
| `GET/PATCH /admin/v1/settings`, `/nisab-values`, `/feature-flags` | Platform configuration |
| `GET/POST/PATCH /admin/v1/staff`, `/roles` | Staff and platform roles |
| `GET /admin/v1/jobs`, `POST /admin/v1/jobs/:id/retry` | Operations |

### 8.3 Webhooks and events (outbound, P2)

Tenants can later subscribe to events such as `invoice.paid` or `payment.received`. Deliveries are signed (HMAC-SHA256 with a per-endpoint secret), retried with backoff for 24 hours, and visible in a delivery log. The event names and payloads are the same as the internal outbox events, so no new design is needed.

---

## 9. Frontend architecture

### 9.1 Applications

| App | Audience | Notes |
|---|---|---|
| `apps/web` | Business users | The product. Next.js App Router, authenticated, client-heavy screens with server-rendered shells |
| `apps/admin` | Mtech staff | Separate build, host and cookies; stricter CSP; no shared session with the product |
| `apps/site` | Public | Marketing, pricing, features, blog, contact and demo forms; server-rendered and statically generated for speed and SEO |

### 9.2 Structure and patterns

- **Routing.** Route groups by module (`/accounting`, `/inventory`, `/hr`, ...). Navigation is built from the user's permissions and the plan's modules, so users do not see what they cannot use. Modules outside the plan appear locked with an upgrade prompt.
- **Server state.** TanStack Query with query keys that include the tenant ID. Mutations invalidate by key. Optimistic updates only for low-risk actions (marking a notification read).
- **Forms.** React Hook Form with Zod resolvers using the same schemas as the API, so validation rules cannot drift.
- **Tables.** TanStack Table with server-side pagination, sorting and filtering, column visibility, saved views (P1), and CSV export.
- **Money and numbers.** A single `Money` component and formatter. Amounts are held as integers and formatted by locale; inputs parse user text into minor units.
- **Documents and print.** Invoices, receipts and payslips use server-rendered PDFs (Playwright) so what the user sees is what is sent.
- **Dates.** `date-fns` with Africa/Lagos as the default display zone. Hijri dates are shown next to Gregorian where the Islamic modules need them, using a tested Umm al-Qura library.
- **Feature flags.** Read from `/me` and from the plan; gated at route and component level.
- **Error handling.** One error boundary per route. API problem details map to field errors or toasts. A global handler detects `401` (refresh once, then redirect to login), `402` (show upgrade prompt) and `403` (show access message).

### 9.3 Session handling and CSRF

- Access token (15 minutes) and refresh token (30 days, rotating, single use) are stored in `httpOnly`, `Secure`, `SameSite=Lax` cookies. No token is ever stored in `localStorage` or `sessionStorage`.
- Because cookies are sent automatically, state-changing requests require a **CSRF double-submit token**: the server sets a readable `csrf` cookie, the client copies its value to an `X-CSRF-Token` header, and the server rejects a mismatch. `Origin` is also checked.
- The admin app uses different cookie names, a different domain and a different token audience, so a product session cannot reach admin APIs and the reverse.
- Idle timeout (default 30 minutes for admin, configurable for tenants) clears the session client-side and the server rejects expired tokens.
- Refresh token reuse (a rotated token presented again) revokes the whole session family and alerts the user.

### 9.4 Design system

The interface is intended to feel calm, trustworthy and editorial, with an Islamic geometric influence used lightly.

| Element | Direction |
|---|---|
| Colour | A deep green and warm gold accent on a neutral off-white, with semantic colours for success, warning, danger and info; all pairs meet WCAG AA contrast; dark mode is P1 |
| Typography | A readable sans-serif for the interface (Inter or similar) and an optional serif for headings on the public site; Arabic script support with a suitable Naskh font for RTL content |
| Texture | Subtle geometric pattern as a background on hero areas and empty states, never behind data |
| Surfaces | Cards with soft borders; selective glass effect on floating panels only (modals, command bar); no glass on tables or forms |
| Density | Compact tables by default for finance users, with a comfortable setting |
| Motion | Short transitions (150 to 200 ms) that respect `prefers-reduced-motion` |
| Components | Radix UI primitives styled with Tailwind and design tokens; a shared `packages/ui` library with Storybook documentation |
| Layout direction | Logical CSS properties (`margin-inline-start`) so Arabic RTL works without a second stylesheet |

**Design tokens** live in one file (`packages/ui/tokens`) as CSS variables and a TypeScript map, and are the source for both Tailwind and Figma exports.

### 9.5 Accessibility and internationalisation

- Target is WCAG 2.1 AA. Keyboard navigation for every action, visible focus, labelled controls, ARIA live regions for toasts and async status, and tables with proper headers.
- Automated checks (`axe`) run in Playwright for the main journeys; manual screen reader checks before launch.
- Strings come from `next-intl` message files. English ships in P0. The code, date, number and layout handling is ready for Arabic, Hausa and Yoruba, which are added as translation files in P1.
- Numbers use the `en-NG` locale by default with grouping and currency symbol `₦`.

### 9.6 Performance budget

| Metric | Target |
|---|---|
| Largest Contentful Paint (public site, 4G) | Under 2.5 seconds |
| Interaction latency in the app | Under 200 ms for common actions |
| Initial JavaScript for the dashboard route | Under 250 KB gzipped |
| List screens | First page of results under 800 ms at the 95th percentile |

Route-level code splitting, dynamic import for charts and PDF viewers, image optimisation, and an asset CDN keep the budget. CI fails if the bundle grows by more than 10 percent without sign-off.

### 9.7 Offline and low connectivity

Many users have unstable connections. P0 includes: clear retry banners, preserved form drafts in memory during a retry, request timeouts with friendly messages, and no data loss on a failed save. A fuller offline mode (queueing sales while offline) is P2.

---

## 10. Integrations

### 10.1 Adapter pattern

Every external provider sits behind a port (an interface owned by us) and an adapter (an implementation per provider). Business code depends only on the port. This keeps Paystack, Flutterwave, the KYC provider and others replaceable and lets tests use in-memory fakes.

```ts
export interface PaymentGateway {
  initialise(input: {
    reference: string; amount: bigint; currency: string;
    email: string; callbackUrl: string; metadata: Record<string, string>;
  }): Promise<{ authorizationUrl: string; providerReference: string }>;

  verify(reference: string): Promise<{
    status: 'success' | 'failed' | 'pending';
    amount: bigint; currency: string; paidAt?: Date; raw: unknown;
  }>;

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
  parseWebhook(rawBody: Buffer): ProviderEvent;
}
```

All adapters share: a timeout (10 seconds), retries with jitter on network errors and `5xx` only for idempotent calls, a circuit breaker, structured logs without secrets, and an event record of every request and response summary for support.

### 10.2 Provider catalogue

| Capability | Primary | Alternative | Phase | Notes |
|---|---|---|---|---|
| Subscription card and transfer payments | Paystack | Flutterwave (P1) | P0 (Paystack) | Webhook plus verify; sandbox keys in non-production |
| Email | AWS SES | Resend | P0 | Domain with SPF, DKIM and DMARC set up in Milestone 3 |
| SMS | Termii | Africa's Talking | P0 (OTP and alerts) | Sender ID registration needed in Nigeria |
| WhatsApp notifications | Meta Cloud API via a provider | None | P1 | Template approval required |
| Identity verification (BVN, NIN, CAC lookups) | A licensed KYC provider (such as Smile ID, Dojah or Prembly) | Another from the list | P0 for BVN/NIN, P1 for CAC | Selection and contract are an open question (Q-list in the PRD) |
| Bank statement import | CSV and MT940 upload | Open banking aggregator (Mono, Okra successor) | P0 for CSV, P1 for aggregator | Aggregator requires customer consent flow |
| Virus scanning | ClamAV service | Cloud malware scanning | P0 | Files stay quarantined until clean |
| Document PDFs | Playwright (headless Chromium) | None | P0 | Runs in the worker |
| Error tracking | Sentry | None | P0 | PII scrubbing enabled |
| Product analytics | PostHog (self-hosted or EU cloud) | None | P1 | Consent-based |
| Maps and address | None in P0 | | | |
| Gold and silver price feed for nisab | Manual entry by platform admin | Automated feed | P0 manual, P1 automated | A feed adds dependency and cost; manual entry is acceptable at start |

### 10.3 Webhook handling rules (inbound)

1. Read the raw body before any parsing.
2. Verify the signature in constant time. Reject with `401` on failure and log.
3. Insert into `payment_provider_events` with a unique constraint on the provider event ID. A duplicate returns `200` immediately.
4. Acknowledge fast with `200`, and process in a background job unless the work is trivial.
5. Never trust the payload alone: call the provider's verify endpoint before changing money state.
6. Make handlers idempotent: processing the same event twice has the same result as once.
7. Alert if no webhook has been received for a pending payment after 15 minutes (reconciliation job covers this).

### 10.4 Secrets and keys

Provider keys are stored in AWS Secrets Manager, injected into task definitions at runtime, rotated at least yearly (and immediately on suspected exposure), and never logged. Sandbox and live keys differ by environment and are never shared. Per-tenant integration secrets (for example a tenant's own bank connection) are encrypted with envelope encryption using KMS data keys.

### 10.5 Data import and export

- **Import.** CSV templates for contacts, items, opening stock, opening balances, employees, and chart of accounts. The importer validates in a dry run, shows row-level errors, and commits only when the user confirms; large imports run as jobs.
- **Export.** Every list screen exports CSV; every report exports PDF and Excel. Full tenant export (all data as CSV plus attachments in a ZIP) is available to the owner to meet data portability expectations.
- **Public API (P2).** Personal access tokens scoped by permission, with documentation and sandbox. Not part of P0.

---

## 11. Security

### 11.1 Threat model summary

| Threat | Main controls |
|---|---|
| Cross-tenant data access | RLS with forced policies, tenant from token only, composite foreign keys, automated isolation tests |
| Account takeover | Argon2id hashes, breach-list check, lockout and throttling, TOTP two-factor, new-device alerts, session revocation |
| Privilege escalation | Server-side permission checks on every route, separation of duties, role changes audited, admin realm isolated |
| Payment fraud and tampering | Webhook signature, server-side verify, amount and currency match, idempotency, settlement snapshots |
| Injection | Parameterised queries only (Prisma and bound raw SQL), Zod validation on every input, output encoding, no dynamic SQL from user input |
| XSS | React escaping, strict Content Security Policy, sanitised rich text, no inline scripts |
| CSRF | SameSite cookies, double-submit token, Origin check |
| SSRF | No user-supplied URLs fetched by the server; allow-list for outbound hosts in adapters |
| File upload abuse | Type and size limits, content sniffing, virus scan, quarantine bucket, signed URLs with short expiry, no direct execution |
| Data leakage in logs | Redaction of tokens, passwords, BVN/NIN, bank details and card data; logging allow-list for fields |
| Insider misuse | Support access grants with reason and expiry, audit of every platform action, least-privilege database roles |
| Denial of service | WAF rate rules, per-user and per-tenant limits, job concurrency caps, statement timeouts |
| Supply chain | Lockfile, Dependabot, `pnpm audit` in CI, pinned base images, SBOM, image scanning |

### 11.2 Authentication

- **Passwords.** Argon2id (memory 64 MB, iterations 3, parallelism 1, tuned on the production instance size). Minimum 10 characters, checked against a breached-password list, no composition rules that encourage weak patterns.
- **Throttling.** Five failed logins in 15 minutes locks the account for 15 minutes and notifies the owner; throttled per IP and per account in Redis.
- **Two-factor.** TOTP (RFC 6238) with ten single-use recovery codes stored hashed. Mandatory for platform staff, for tenant owners on Enterprise plans (policy option), and strongly prompted for everyone else.
- **Tokens.** Access token is a signed JWT (EdDSA) with 15-minute life holding user, tenant, membership and role IDs plus a permission version. Refresh tokens are opaque random strings stored hashed, rotated on every use, with reuse detection.
- **Email verification and invitations.** Single-use tokens with 24 to 72 hour expiry, stored hashed.
- **Sessions.** Listed and revocable by the user. Logout revokes the refresh token family.
- **Platform realm.** Separate signing key, audience, cookie names and IP allow-list option. Idle timeout of 30 minutes.

### 11.3 Data protection

| Data | At rest | In transit | Additional |
|---|---|---|---|
| Database | RDS encryption with KMS | TLS 1.2+ | Private subnets, no public endpoint |
| Files | S3 with KMS | TLS | Private buckets, signed URLs, versioning on |
| Backups | Encrypted | TLS | Cross-region copy; restore tested quarterly |
| BVN, NIN, bank details, TOTP secrets | Field-level encryption (AES-256-GCM with KMS data keys) | TLS | Never in logs; masked in UI; access audited |
| Passwords and tokens | Hashed | TLS | Never recoverable |

Card data is never handled by our systems: payment pages are hosted by the provider (PCI-DSS scope stays at SAQ A level).

### 11.4 Privacy engineering (NDPA 2023)

- **Lawful basis and consent.** Consent screens for marketing, funding data sharing and KYC processing, stored with text version, time and IP. Withdrawal is possible from settings.
- **Data subject rights.** Admin tools to export a person's data, correct it, and delete or anonymise it where law allows. Financial records that must be retained are kept but detached from marketing and profile data.
- **Retention.** Policy table: accounting records seven years (or as required), audit logs seven years, KYC documents per provider and regulatory advice, tokens and sessions per expiry, backups thirty days rolling. Scheduled jobs enforce deletion.
- **Minimisation.** Collect only what the feature needs; optional fields are marked optional.
- **Processors.** A register of sub-processors (AWS, Paystack, Termii, SES, KYC provider, Sentry) with data categories and location, linked from the privacy policy.
- **Breach response.** Runbook for detection, containment, assessment and notification to the regulator and affected people within the legally required window (72 hours under the NDPA).
- **Data residency.** Primary region chosen after the residency question (PRD open question) is answered; the design works in any single AWS region and keeps backups in a second region within the same legal constraints.
- **DPIA.** A data protection impact assessment is completed before launch for KYC and funding-data sharing.

### 11.5 Application security controls

- Security headers: HSTS, CSP (no `unsafe-inline` in production), `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, frame protection.
- CORS locked to the known web and admin origins.
- Input limits: body size, array lengths, string lengths defined in Zod contracts.
- Output filtering: responses are built from explicit DTOs, never from raw database rows.
- Secrets scanning in CI (gitleaks) and pre-commit.
- Dependency updates weekly; critical advisories patched within 72 hours.
- Static analysis (CodeQL or Semgrep) on every pull request.
- Dynamic scan (OWASP ZAP baseline) against staging on each release.
- Third-party penetration test before public launch, with findings of high severity fixed before go-live.

### 11.6 Audit and monitoring of sensitive actions

The following always produce an audit entry and, where marked, an alert: login and failed login, 2FA changes, password change, role or permission change (alert), user invited or deactivated, period close or reopen (alert), manual journal above a threshold, payroll approval, bank detail change (alert), export of data, support access grant (alert), platform staff actions on tenants, plan price change, commission payout approval.

---

## 12. Infrastructure and deployment

### 12.1 Cloud layout (AWS)

```mermaid
flowchart TB
  user[Users] --> cf[CloudFront + WAF]
  cf --> alb[Application Load Balancer]
  cf --> s3static[(S3 static assets)]
  alb --> web[ECS Fargate: web]
  alb --> admin[ECS Fargate: admin]
  alb --> site[ECS Fargate: site]
  alb --> api[ECS Fargate: api]
  api --> rds[(RDS PostgreSQL Multi-AZ)]
  api --> redis[(ElastiCache Redis)]
  api --> s3files[(S3 private files)]
  worker[ECS Fargate: worker] --> rds
  worker --> redis
  worker --> s3files
  worker --> ext[SES / SMS / Payment / KYC]
  api --> ext
  kms[KMS] -.-> rds
  kms -.-> s3files
  sm[Secrets Manager] -.-> api
  sm -.-> worker
```

- **Region.** The recommended region is Africa (Cape Town, `af-south-1`) for latency and residency. Service availability and pricing in the region must be verified at the start of Milestone 3, because some managed services may not be offered there. The fallback is `eu-west-1` (Ireland) with Nigeria-focused CDN caching. This is recorded as ADR-002.
- **Network.** One VPC, three subnet tiers across two availability zones: public (load balancer, NAT), private application (ECS), and private data (RDS, Redis). Security groups allow only the paths shown.
- **Compute.** ECS Fargate services for `api`, `worker`, `web`, `admin`, `site`, each with a minimum of two tasks in production, autoscaling on CPU and request count.
- **Database.** RDS PostgreSQL, Multi-AZ in production, automated backups with 35-day retention, point-in-time recovery, Performance Insights, and a read replica added when reporting load requires it. RDS Proxy or PgBouncer manages connections.
- **Cache and queues.** ElastiCache Redis with replication, used for sessions metadata, rate limits, permission versions and BullMQ.
- **Storage.** Separate S3 buckets for private files, quarantine, exports (short lifecycle) and static assets.
- **Edge.** CloudFront in front of the site and static assets; AWS WAF with managed rule sets and rate rules.
- **DNS and certificates.** Route 53 and ACM. Hosts: `barakahsuite.com` (site), `app.` (product), `admin.` (staff), `api.` and `admin-api.`, `status.` (status page).
- **Email.** SES with verified domain, dedicated sending identity, bounce and complaint handling to SNS then the worker.

### 12.2 Environments

| Environment | Purpose | Data | Deployment |
|---|---|---|---|
| Local | Developer machine | Seed data, Docker Compose (PostgreSQL, Redis, MinIO, MailHog) | Manual |
| Preview | One per pull request (P1) | Seed data | Automatic |
| Staging | Client review and UAT, release rehearsal | Anonymised or synthetic | On merge to `main` |
| Production | Live | Real | Manual approval after staging checks |

Production data is never copied to non-production without anonymisation.

### 12.3 Infrastructure as code

Terraform modules for network, database, cache, storage, compute services, load balancer, WAF, DNS, monitoring and IAM. State is stored remotely in S3 with locking. Changes are applied through CI after plan review. Each environment is a workspace with its own variables.

### 12.4 CI/CD

```mermaid
flowchart LR
  pr[Pull request] --> lint[Lint + typecheck]
  lint --> unit[Unit + contract tests]
  unit --> integ[Integration tests<br/>Testcontainers]
  integ --> sec[Security scans]
  sec --> build[Build images]
  build --> merge{Merge to main}
  merge --> stg[Deploy staging]
  stg --> e2e[E2E + smoke]
  e2e --> approve{Manual approval}
  approve --> prod[Deploy production<br/>rolling]
  prod --> verify[Post-deploy checks]
```

- GitHub Actions with reusable workflows. Pull requests need one review and passing checks.
- Images are built once, tagged with the commit SHA, scanned, and promoted unchanged from staging to production.
- Deployments are rolling with health checks; a failed health check rolls back automatically.
- **Database migrations** follow expand and contract: add new columns and tables first (backwards compatible), deploy code that uses both, backfill, then remove the old structures in a later release. Migrations run as a separate step before the new tasks start and must be reversible or have a documented forward fix. Locks are kept short (`lock_timeout` set; indexes created `CONCURRENTLY`).
- Feature flags allow code to ship dark and be enabled per tenant.

### 12.5 Backup and disaster recovery

| Item | Target |
|---|---|
| Recovery point objective (RPO) | 15 minutes (point-in-time recovery) |
| Recovery time objective (RTO) | 4 hours |
| Backup retention | 35 days automated, monthly snapshots for 12 months |
| Cross-region copy | Daily snapshot copy and S3 replication |
| Restore test | Quarterly, documented, timed |
| Disaster runbook | Written in Milestone 6; includes DNS failover and the order of restoration |

### 12.6 Cost control

Tags on every resource, a monthly cost report, budget alerts, right-sizing review each quarter, S3 lifecycle rules, log retention limits, and Fargate Spot for non-critical workers. An indicative monthly infrastructure cost for the launch footprint is produced in Milestone 6 from actual usage and shared with the client for budgeting. Hosting costs are separate from the development fee.

---

## 13. Observability and operations

### 13.1 Logging

Structured JSON logs (pino) with request ID, tenant ID, user ID, route, status and duration. No secrets or personal identifiers beyond IDs. Shipped to CloudWatch Logs with 30-day hot retention and archive to S3. The request ID is returned in every response header and error body so support can find the trace.

### 13.2 Metrics and tracing

OpenTelemetry instrumentation for HTTP, database and queue calls, exported to a collector and then to CloudWatch or a managed backend. Key metrics:

| Area | Metrics |
|---|---|
| API | Request rate, error rate by status, latency percentiles per route |
| Database | CPU, connections, slow queries, replication lag, lock waits |
| Queues | Depth, age of oldest job, failures, retries |
| Business | Signups, activations, payment success rate, webhook lag, posting failures, trial conversion |
| Integrity | Trial balance difference (must be zero), stock reconciliation differences, orphaned payments |

### 13.3 Alerts and on-call

| Alert | Condition | Severity |
|---|---|---|
| API availability | Error rate above 2 percent for 5 minutes | High |
| Latency | p95 above 1.5 seconds for 10 minutes | Medium |
| Payment webhooks | No webhook processed in 30 minutes while payments are pending | High |
| Ledger integrity | Any unbalanced entry or trial balance difference | Critical |
| Queue backlog | Oldest job older than 10 minutes | Medium |
| Database | CPU above 80 percent for 15 minutes, storage below 20 percent free | High |
| Security | Spike in failed logins, WAF block surge, refresh token reuse | High |
| Certificate or domain | Expiry within 21 days | Medium |

Alerts go to a messaging channel and to a paging tool. A status page shows availability. During the support period after launch the on-call arrangement is agreed with the client.

### 13.4 Runbooks

Short, tested documents in `docs/runbooks`: deploy and rollback, restore the database, replay failed webhooks, fix a stuck job, reverse a wrong posting, rotate secrets, block an abusive tenant, respond to a data incident, and onboard a new platform staff member.

---

## 14. Performance and scalability

### 14.1 Targets

| Measure | Target at launch |
|---|---|
| Registered tenants supported | 5,000 without architecture change |
| Concurrent active users | 1,000 |
| API p95 latency (read) | Under 400 ms |
| API p95 latency (write) | Under 800 ms |
| Report on 12 months of data for a typical tenant (50,000 ledger lines) | Under 5 seconds |
| Payroll calculation | 500 employees in under 60 seconds |
| Invoice PDF generation | Under 5 seconds |
| Uptime | 99.5 percent monthly at launch, with 99.9 percent as the target after stabilisation |

### 14.2 How the design meets them

- Totals come from `period_balances`, not from scanning all lines.
- Lists use keyset pagination and indexes that match filters.
- Heavy work (exports, payroll, bulk imports, PDFs) is queued with per-tenant concurrency limits.
- The API is stateless and scales horizontally; the database scales vertically first, then with a read replica for reports.
- Redis caches permission sets, plan entitlements and exchange rates with explicit invalidation.
- N+1 queries are blocked by a test helper that counts queries per request in integration tests.

### 14.3 Growth path

When a limit is approached the order of measures is: tune queries and indexes, add the read replica for reports, partition `journal_lines` and `audit_log`, move heavy reporting to a warehouse copy, and only then consider splitting a module into its own service. The modular boundaries in section 2 make the last step possible without a rewrite.

### 14.4 Load testing

k6 scripts for sign in, dashboard, invoice creation, payment receipt, stock movement, report run and payroll calculation. Run against staging with generated data (10 tenants of increasing size, one with 1,000,000 ledger lines) before launch, with results attached to the release notes.

---

## 15. Testing strategy

### 15.1 Test pyramid

| Level | Scope | Tools | Run |
|---|---|---|---|
| Unit | Pure logic: posting rules, cost calculation, payroll, zakah, schedules, formula evaluator | Vitest | Every commit |
| Property-based | Invariants: entries always balance, stock value equals sum of movements, schedules sum to price | fast-check | Every commit |
| Contract | Zod schemas against OpenAPI; front end client against API | Vitest, generated types | Every commit |
| Integration | Services with a real PostgreSQL and Redis | Testcontainers, Vitest | Every pull request |
| Tenant isolation | Two tenants; every endpoint and table tried across the boundary | Custom harness | Every pull request |
| End to end | Key journeys through the browser | Playwright | On merge and nightly |
| Accessibility | Main pages and flows | axe in Playwright | On merge |
| Performance | Load and soak | k6 | Before release |
| Security | SAST, dependency, container, DAST baseline, penetration test | CodeQL or Semgrep, ZAP, external tester | CI, before launch |
| Migration | Dry-run of v1 import with reconciliation | Scripts | Milestone 6 |
| User acceptance | Client-led on staging | Test scripts | Milestone 6 |

### 15.2 Must-have automated tests

1. **Ledger.** Unbalanced posting is rejected; posted lines cannot be updated or deleted; closed period rejects postings; reversing twice fails; every document type produces the expected entries (table in section 7.1).
2. **Isolation.** For each tenant table, a query under tenant B's context returns zero rows of tenant A, and an insert with the wrong `tenant_id` fails. For each endpoint, a token of tenant B cannot read or change tenant A's IDs (expect `404`).
3. **RBAC.** Matrix test: every role against every permission-protected route returns the expected allow or deny; module gating returns `402`.
4. **Billing.** Valid webhook activates once; replay is ignored; bad signature rejected; wrong amount rejected; lost webhook recovered by reconciliation; expiry and grace transitions on the right dates.
5. **Inventory.** Concurrent issues cannot oversell when negative stock is blocked; weighted average matches a reference spreadsheet; transfers conserve value.
6. **Payroll.** Reference employees with known expected payslips for each tax band; rounding reconciles to the kobo; statutory schedules equal payslip totals.
7. **Zakah.** Table of cases around the nisab boundary, both nisab bases, both year bases, with and without liabilities, matching reference calculations approved by the client's scholar.
8. **Funds.** Restricted fund cannot be overspent or used for the wrong purpose; fund balance equals the ledger.
9. **Workflow.** Illegal transitions rejected; creator cannot approve their own record; delegation works and is audited.
10. **Idempotency.** Repeating a money-affecting POST with the same key returns the same result without a second effect.

### 15.3 Test data

A seed command creates demo tenants of different plans and industries (a retail shop, a services firm, a mosque-run foundation) with realistic data. Demo tenants power sales demos, UAT and screenshots. Test data uses clearly fictional names.

### 15.4 Quality gates

A release candidate must have: all automated tests green, no open critical or high defects, coverage on the domain layer at or above 85 percent (lower on UI glue), the isolation suite green, load test within targets, security scan clean of high findings, and the sign-off checklist in Appendix F completed.

---

## 16. Migration from Barakah Suite v1

### 16.1 Approach

Because v2 is a rebuild, existing customers are moved with a controlled migration rather than a live schema upgrade. The principle is: **migrate opening positions and open items, not every historical transaction**, and keep v1 available read-only for an agreed period for history.

### 16.2 Steps

1. **Inventory v1 data.** Obtain a read-only database copy or export from v1 (access to be arranged with the client). Profile it: row counts, nulls, duplicates, orphaned records.
2. **Map.** Create a field-level mapping from v1 tables to v2 tables, reviewed with the client.
3. **Cleanse.** Standardise phone numbers (as text, E.164), emails, duplicate contacts, currencies and units. Rejects are written to a report for the client to resolve.
4. **Load into staging** with a repeatable script (idempotent, keyed by v1 IDs stored in `legacy_id` columns).
5. **Opening balances.** For each tenant, create opening journal entries as of the cut-over date from the v1 trial balance, plus open receivables, open payables, stock quantities with costs, fixed asset register and employee master data.
6. **Reconcile.** The v2 trial balance must equal the v1 trial balance to the kobo. Receivable and payable subledgers must equal their control accounts. Stock value must equal the inventory account. Differences block cut-over for that tenant.
7. **Rehearse** the full migration on staging at least twice with timings recorded.
8. **Cut-over.** Freeze v1 for writes (announce in advance), run final migration, reconcile, enable v2 for the tenant, and keep v1 read-only for the agreed period.
9. **Support.** Extra support for migrated tenants during the first weeks.

### 16.3 What is and is not migrated

| Migrated | Not migrated (available in v1 read-only archive) |
|---|---|
| Users and roles (users reset passwords on first login) | Full transaction history older than the opening date |
| Business profile and settings | Old audit logs |
| Chart of accounts and opening balances | Notification history |
| Contacts, items, warehouses | Draft documents |
| Open invoices and bills | |
| Fixed assets with accumulated depreciation | |
| Employees and salary structures | |
| Active subscriptions and plan mapping | |

If the client wants full history migrated, it is scoped as a separate change request because it multiplies mapping and reconciliation effort.

### 16.4 Risks specific to migration

- v1 data quality is unknown until profiled; the profiling step happens in Milestone 1 to avoid surprises.
- Password hashes from v1 are not reused; users reset passwords (communicated in advance).
- Subscription and billing history may not map cleanly to the plan model; manual review for edge cases.

---

## 17. Delivery plan

### 17.1 Milestones and technical deliverables

The plan follows the six payment milestones in the commercial proposal.

| Milestone | Technical deliverables | Exit criteria |
|---|---|---|
| **M1 Discovery and documentation** | PRD and TRD signed off; ADRs for the major decisions; v1 data profile; backlog with estimates; repository, CI skeleton, environments plan | Both documents signed; open questions answered or assigned |
| **M2 UI/UX design** | Design system and tokens; high-fidelity screens for the user dashboard, admin console, onboarding, billing, accounting and Islamic finance; clickable prototype; accessibility notes | Client approves designs; component list agreed |
| **M3 Core platform** | Monorepo, CI/CD, staging; authentication, tenancy, RLS, RBAC, workflow, audit, notifications; billing with Paystack, plans and gating; tenant provisioning; the public site shell | Isolation suite green; a tenant can sign up, subscribe and invite users on staging |
| **M4 Business modules** | Posting engine, accounting, invoicing, payments, banking, inventory, HR, payroll, CRM, assets, projects (core), reports | End-to-end accounting scenarios pass; reports reconcile |
| **M5 Islamic finance and admin console** | Zakah, funds, donations, beneficiaries, waqf, qard hasan; readiness score; funding applications and investments (core); full admin console; agents and commissions; KYC | Zakah reference cases approved; admin can operate a tenant lifecycle end to end |
| **M6 Testing, launch and handover** | Full regression, load and security testing; penetration test fixes; migration rehearsals and cut-over; production launch; runbooks; training; documentation; 30-day support | UAT sign-off; production live; handover accepted |

### 17.2 Phases of work inside a milestone

Each build milestone runs in short cycles of one to two weeks: plan, build, review on staging, adjust. The client sees working software on staging at the end of every cycle. Scope changes go through the change process in the PRD appendix.

### 17.3 Team and roles

The proposal is delivered by the engineering lead (architecture, backend, review) with design support in Milestone 2 and QA support in Milestone 6. Roles to confirm with the client: product owner (decisions and priorities), a scholar or Shariah advisor (zakah and contracts review), a finance reviewer (accounting and payroll rules), and a UAT coordinator.

### 17.4 Scope realism

The P0 scope in the PRD is substantial. The commercial budget for the six milestones is the figure agreed in the payment proposal. To protect quality inside that budget, the following order of cut is proposed if time becomes the constraint, from the first thing to move to P1 downward:

1. Projects beyond basic tracking
2. Asset maintenance and advanced depreciation methods
3. Multi-currency revaluation
4. Appraisals and staff loans
5. Advanced bank reconciliation rules
6. Investment applications workflow
7. WhatsApp and advanced notification channels

Items in the PRD already marked P1 or P2 (budgeting, full documents, QHSE, Islamic contracts, takaful, virtual accounts, device integrations, partner portal) are outside the six milestones.

---

## 18. Risks, decisions and open technical questions

### 18.1 Architecture decision records

| ADR | Decision | Status | Rationale |
|---|---|---|---|
| ADR-001 | Modular monolith with a separate worker | Accepted | One team, one deployable, strong module boundaries, lowest operating cost, can split later |
| ADR-002 | AWS, region `af-south-1` subject to service check | Proposed | Latency and residency; fallback `eu-west-1` |
| ADR-003 | Shared database with row-level security for multi-tenancy | Accepted | Cost-effective for many small tenants, strong enforcement at the database |
| ADR-004 | Prisma for CRUD plus raw SQL for ledger, reports and migrations | Accepted | Productivity with control where correctness matters |
| ADR-005 | Money as integer minor units | Accepted | Avoids floating point error |
| ADR-006 | Append-only double-entry ledger with reversals | Accepted | Auditability and integrity |
| ADR-007 | httpOnly cookie sessions with CSRF protection, separate admin realm | Accepted | Avoids token theft by script; limits blast radius |
| ADR-008 | Paystack first behind a gateway port; Flutterwave as alternative | Accepted | Local coverage, replaceable |
| ADR-009 | Outbox pattern for events and background work | Accepted | Reliable side effects without distributed transactions |
| ADR-010 | Statutory tables and nisab values stored as data | Accepted | Law and prices change without redeploying |
| ADR-011 | Playwright for PDF generation | Accepted | Same rendering as the screen; one tool |
| ADR-012 | Rebuild with opening-balance migration instead of in-place upgrade | Proposed | Clean model; history stays in v1 archive |

Each accepted ADR is written as a short file in `docs/adr` with context, decision, alternatives and consequences.

### 18.2 Technical risks

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| T1 | RLS misconfiguration leaks data | Low | Critical | Forced RLS, CI policy check, isolation suite, separate roles |
| T2 | Ledger and subledger drift | Medium | High | Single posting path, DB triggers, nightly integrity jobs, alerts |
| T3 | Payment webhook failures or fraud | Medium | High | Signature, verify call, idempotency, reconciliation job |
| T4 | Payroll tax rules wrong or outdated | Medium | High | Rules as data, finance reviewer sign-off, reference test cases |
| T5 | Zakah method disputes | Medium | Medium | Explicit settings, scholar review, disclaimer, stored inputs |
| T6 | v1 data quality poor | High | Medium | Early profiling, cleansing report, rehearsals |
| T7 | Region lacks needed managed services | Medium | Medium | Verify early; fallback region |
| T8 | KYC provider integration delays | Medium | Medium | Adapter, mock mode, early contract |
| T9 | Scope exceeds budget | High | High | Cut order (17.4), change control, internal estimate review |
| T10 | Performance of reports on large tenants | Medium | Medium | Period balances, replica, load tests, partition plan |
| T11 | Key-person dependency | High | High | Documentation, runbooks, ADRs, handover training |
| T12 | Unreliable connectivity for users | High | Medium | Light pages, retries, draft preservation |

### 18.3 Open technical questions

| ID | Question | Needed by |
|---|---|---|
| TQ1 | Can the v1 database be accessed read-only, and who owns the hosting account today? | M1 |
| TQ2 | Does the client already hold AWS, Paystack, Flutterwave and SES accounts, or should they be created under the client's name? | M1 |
| TQ3 | Which KYC provider will be used, and are sandbox credentials available? | M3 |
| TQ4 | Is there a data residency requirement from any institutional customer? | M1 |
| TQ5 | Which bank payment file formats are needed for payroll? | M4 |
| TQ6 | Who validates payroll tax tables and who validates the zakah methodology? | M4 and M5 |
| TQ7 | Who owns the domain and DNS, and can mail records be added? | M3 |
| TQ8 | Expected number of tenants and users in the first twelve months, for sizing? | M3 |
| TQ9 | Is a third-party penetration test budgeted, or is it done by a nominated partner? | M6 |
| TQ10 | Hosting and third-party service costs: who pays and where are the billing accounts held? | M1 |

---

## 19. Appendices

### Appendix A. Environment variables (representative)

| Variable | Purpose | Secret |
|---|---|---|
| `NODE_ENV`, `APP_ENV` | Runtime mode and environment name | No |
| `DATABASE_URL` | App role connection (RLS enforced) | Yes |
| `DATABASE_PLATFORM_URL` | Platform read role connection | Yes |
| `REDIS_URL` | Redis connection | Yes |
| `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` | Product token signing | Yes |
| `ADMIN_JWT_PRIVATE_KEY`, `ADMIN_JWT_PUBLIC_KEY` | Admin token signing | Yes |
| `COOKIE_DOMAIN`, `APP_URL`, `ADMIN_URL`, `SITE_URL` | Hosts | No |
| `KMS_KEY_ID` | Field encryption master key | No |
| `S3_BUCKET_FILES`, `S3_BUCKET_QUARANTINE`, `S3_BUCKET_EXPORTS` | Buckets | No |
| `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY` | Payments | Yes |
| `FLUTTERWAVE_SECRET_KEY`, `FLUTTERWAVE_WEBHOOK_HASH` | Alternative gateway | Yes |
| `SES_REGION`, `MAIL_FROM` | Email | No |
| `TERMII_API_KEY`, `SMS_SENDER_ID` | SMS | Yes |
| `KYC_PROVIDER`, `KYC_API_KEY` | Identity checks | Yes |
| `SENTRY_DSN` | Error tracking | Yes |
| `TRIAL_DAYS`, `GRACE_DAYS` | Billing defaults | No |

Configuration is validated at start-up with a Zod schema; the service refuses to start if a required value is missing.

### Appendix B. Error code catalogue (extract)

| Code | Status | Meaning |
|---|---|---|
| `UNAUTHENTICATED` | 401 | Missing or invalid session |
| `FORBIDDEN` | 403 | Permission missing |
| `MODULE_NOT_IN_PLAN` | 402 | Plan does not include the module |
| `SUBSCRIPTION_READ_ONLY` | 402 | Subscription expired; writes blocked |
| `VALIDATION_FAILED` | 422 | Field errors included |
| `NOT_FOUND` | 404 | Not found in this tenant |
| `VERSION_CONFLICT` | 412 | Record changed by someone else |
| `INVALID_TRANSITION` | 409 | Workflow does not allow the action |
| `PERIOD_CLOSED` | 409 | Posting date is in a closed period |
| `ENTRY_UNBALANCED` | 422 | Debits do not equal credits |
| `INSUFFICIENT_STOCK` | 409 | Not enough stock |
| `FUND_RESTRICTION` | 409 | Fund balance or purpose rule violated |
| `DUPLICATE_REQUEST` | 409 | Idempotency key reused with different content |
| `PAYMENT_MISMATCH` | 409 | Provider amount or currency differs from invoice |
| `RATE_LIMITED` | 429 | Too many requests |

### Appendix C. Domain events (extract)

| Event | Raised by | Consumed by |
|---|---|---|
| `TenantCreated` | Provisioning | Notifications, admin metrics, referral attribution |
| `SubscriptionActivated`, `SubscriptionRenewed`, `SubscriptionExpired` | Billing | Notifications, commissions, settlements, gating cache |
| `JournalPosted` | Posting engine | Reports cache, readiness |
| `InvoiceSubmitted`, `InvoicePaid`, `InvoiceOverdue` | Accounting | Notifications, readiness, workflow |
| `PayrollApproved`, `PayrollPaid` | Payroll | Posting, notifications |
| `StockBelowReorder` | Inventory | Notifications |
| `ZakahAssessmentFinalised`, `ZakahDue` | Zakah | Notifications |
| `DonationReceived`, `DisbursementApproved` | Funds | Posting, notifications |
| `KycSubmitted`, `KycDecided` | KYC | Notifications, tenant status |
| `ApplicationSubmitted`, `ApplicationStatusChanged` | Funding | Notifications, admin queue |
| `CommissionCreated`, `PayoutPaid` | Agents | Notifications |
| `RoleChanged` | RBAC | Permission cache invalidation, audit alert |

### Appendix D. Sample payloads

Create a sales invoice:

```json
POST /api/v1/accounting/invoices
Idempotency-Key: 5f1c2f0e-7d5a-4a61-9b5b-1d7b9c6a2c10

{
  "kind": "sales",
  "contactId": "0194f1a2-6b3c-7d21-8a5e-3c9d2e7f1a40",
  "issueDate": "2026-11-05",
  "dueDate": "2026-11-19",
  "currency": "NGN",
  "lines": [
    {
      "itemId": "0194f1a2-7c11-72aa-9d3e-5f0e2b6c8a11",
      "description": "Premium rice 50kg",
      "quantity": "10",
      "unitPrice": { "amount": "7500000", "currency": "NGN" },
      "taxRateId": "0194f1a2-81b0-7a4f-bb12-9c0f3e5d7a22"
    }
  ],
  "notes": "Thank you for your business."
}
```

Response (abridged):

```json
{
  "id": "0194f1a3-02de-7c90-a1b3-6e4f8d2c9b50",
  "number": "INV-000124",
  "status": "draft",
  "subtotal": { "amount": "75000000", "currency": "NGN" },
  "taxTotal": { "amount": "5625000", "currency": "NGN" },
  "total": { "amount": "80625000", "currency": "NGN" },
  "version": 1
}
```

Zakah preview:

```json
GET /api/v1/islamic/zakah/preview?asOf=2026-11-05&nisabBasis=silver&yearBasis=hijri

{
  "asOf": "2026-11-05",
  "hijriDate": "1448-05-01",
  "nisab": { "basis": "silver", "grams": "595", "pricePerGram": "...", "value": "..." },
  "components": [
    { "category": "cash_and_bank", "amount": "..." },
    { "category": "receivables", "amount": "..." },
    { "category": "inventory", "amount": "..." }
  ],
  "deductions": [{ "category": "short_term_liabilities", "amount": "..." }],
  "netWealth": "...",
  "rate": "0.025",
  "zakahDue": "...",
  "meetsNisab": true
}
```

Values shown as `"..."` are illustrative placeholders; the live response always returns exact integer minor units.

### Appendix E. Coding standards

- TypeScript strict mode; no `any` without a comment; ESLint and Prettier enforced in CI.
- Domain code is pure where possible (no database or network calls in calculation functions).
- One module never imports another module's internals, only its public interface (enforced by an import-boundary lint rule).
- Every public service method has a test; every bug fix adds a regression test.
- Conventional commits; pull requests are small and reviewed; migrations are reviewed by a second person.
- Logging, errors and money handling use the shared utilities only.
- Comments explain why, not what.

### Appendix F. Definition of done and release checklist

A feature is done when:

1. Acceptance criteria in the PRD are met and demonstrated on staging.
2. Unit, integration and, where relevant, isolation and end-to-end tests are written and green.
3. Permissions, module gating and audit entries are in place.
4. Empty, loading, error and permission-denied states exist in the interface.
5. Accessibility checks pass on the new screens.
6. API contract and documentation are updated.
7. Migrations are reversible or have a documented fix, and were tried on a copy of staging data.
8. Logging, metrics and alerts exist for new critical paths.
9. The change is reviewed and merged with a clean pipeline.

A release is ready when, in addition: the quality gates in 15.4 pass, the rollback plan is written, the runbooks are current, the status page and support team are informed, and the product owner has approved.

### Appendix G. Glossary (technical)

| Term | Meaning |
|---|---|
| ADR | Architecture decision record |
| Outbox pattern | Writing an event to a table in the same transaction as the change, then publishing it afterwards, so a change and its side effects never disagree |
| Idempotent | Safe to repeat: doing it twice has the same effect as once |
| RLS | Row-level security in PostgreSQL |
| Expand and contract | A migration style that adds new structures first and removes old ones later so deployments never break |
| RPO / RTO | Maximum acceptable data loss / time to restore |
| Kobo | One hundredth of a naira, the unit in which money is stored |
| Nisab | Minimum wealth at which zakah becomes due |
| Hawl | The lunar year over which wealth must be held before zakah is due |

---

## 20. Document control

| Version | Date | Author | Changes |
|---|---|---|---|
| 1.0 | 2026-11-05 | Yusuf Abdullahi Temidayo | First full draft for review |
| 1.1 | 2026-11-07 | Yusuf Abdullahi Temidayo | Aligned with the Milestone Plan and PRD 1.1: Flutterwave is P1 in the provider catalogue; plan changes use full-period rules in P0 (BILL-010, BILL-010a); internal effort estimate (former 17.5) removed from the client copy |

**Approval**

| Role | Name | Signature | Date |
|---|---|---|---|
| Engineering lead | Yusuf Abdullahi Temidayo | | |
| Client technical representative | | | |
| Client product owner (MTECH Noble Hub International Ltd) | | | |

