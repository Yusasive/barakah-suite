# Barakah Suite: Product Requirements Document (PRD)

| Field | Value |
|---|---|
| Product | Barakah Suite |
| Document | Product Requirements Document |
| Version | 1.1 (draft for review) |
| Date | 5 November 2026 |
| Author | Yusuf Abdullahi Temidayo |
| Client | MTECH Noble Hub International Ltd. |
| Status | Draft, pending answers to the open questions in section 16 |
| Companion document | Barakah Suite TRD (Technical Requirements Document) |

---

## Table of contents

1. Executive summary
2. Background and problem statement
3. Vision, goals, non-goals and success metrics
4. Assumptions and constraints
5. Users and personas
6. Product scope and release plan
7. Functional requirements: platform foundation
8. Functional requirements: business operations modules
9. Functional requirements: Islamic finance layer
10. Functional requirements: finance readiness, funding and investments
11. Functional requirements: payments and banking
12. Functional requirements: admin console
13. Functional requirements: public website, agents and support
14. Non-functional requirements
15. Compliance, privacy and Shariah governance
16. Open questions
17. Risks and mitigations
18. Lessons from the current product (what to fix)
19. Appendices

---

## 1. Executive summary

Barakah Suite is a multi-tenant business and finance management platform for Nigerian micro, small and medium businesses (MSMEs), with an Islamic finance layer built into the core product. A business uses it to run its day-to-day operations (accounts, staff, payroll, stock, customers, projects), to keep clean financial records as a by-product of that work, and then to use those records to apply for ethical finance through participating institutions.

The product has three layers:

1. **Operations ERP.** Accounting, inventory, HR, payroll, CRM, fixed assets, projects, budgeting, documents, QHSE and reports.
2. **Islamic finance layer.** Zakah, waqf, sadaqah, qard hasan, takaful, Shariah-compliant contracts, donations, funding applications and investments.
3. **Platform operations.** A separate admin console for the platform owner: tenants, subscription plans, KYC review, agents, settlement with a distribution partner, support and broadcasts.

A live version of the product already exists. This PRD describes a rebuild (referred to as **v2**) that keeps what works, fixes what does not, and is delivered in six milestones. Section 18 lists the specific problems found in the live product so that v2 does not repeat them.

### 1.1 The product in one paragraph

> Run your business. Build financial credibility. Access ethical finance.

A shop owner in Kano records a sale. The sale posts to the ledger, reduces stock, updates receivables and feeds the monthly report. Six months later, the same owner presses one button to share a verified financial profile with a participating finance provider and applies for murabaha stock financing. At year end, the same data produces the owner's zakah assessment. Nothing is typed twice.

### 1.2 How to read this document

- Requirements have IDs such as `ACC-014`. IDs never change once issued, so they can be referenced in tickets, tests and contracts.
- Each requirement has a priority: **P0** (must ship in the six milestones), **P1** (should ship soon after launch), **P2** (later).
- Section 6 shows which milestone each module belongs to.
- The TRD describes how each requirement is built.

---

## 2. Background and problem statement

### 2.1 The market

Most Nigerian MSMEs run on notebooks, WhatsApp, bank alerts and spreadsheets. This causes four recurring problems:

| Problem | What it looks like in practice | Consequence |
|---|---|---|
| Scattered records | Sales in a notebook, expenses in WhatsApp, stock in someone's head | The owner cannot say whether the business made a profit |
| No financial history | No invoices, ledgers or payroll records | Banks and funds will not lend because they cannot verify anything |
| Manual compliance | Zakah, tax and staff records done by hand, if at all | Mistakes, late payments, personal stress |
| Limited ethical finance access | Interest-based loans are the default offer | Observant Muslim business owners stay out of formal finance |

### 2.2 The opportunity

A single platform can solve the first three problems as a by-product of daily use, and solve the fourth by connecting good records to Shariah-compliant financing providers. The platform earns from subscriptions, and over time from partner and referral arrangements.

### 2.3 Why a rebuild

The live product proves demand: more than 360 companies have registered, with a growing set of paying customers. It also shows structural weaknesses that are hard to patch in place:

- Roles and approval workflows exist in the interface but are empty, so access control is effectively on or off.
- Stock can go negative, payroll runs can be created for duplicate or future periods, and project statuses in the data do not match the interface.
- The audit log captures very little.
- Several advertised features (virtual accounts, POS and attendance device integration, takaful, investments) are not working end to end.
- Admin sessions expire without warning and some pages fail with raw API errors.
- Cross-tenant admin pages load every tenant into one dropdown, which will not scale.

v2 is a clean build on a modern stack with the lessons above designed in from the start.

---

## 3. Vision, goals, non-goals and success metrics

### 3.1 Vision

Every Nigerian MSME can run its business on honest, auditable records and reach fair, Shariah-compliant finance when it is ready.

### 3.2 Product goals

| ID | Goal | How we will know |
|---|---|---|
| G1 | A new business can be set up and issue its first invoice in under 15 minutes | Median time from sign-up to first invoice |
| G2 | Records are trustworthy: every transaction posts to a balanced double-entry ledger | Trial balance always balances; zero orphaned postings |
| G3 | One platform covers daily operations so users stop keeping parallel spreadsheets | Weekly active tenants using three or more modules |
| G4 | Islamic finance is part of normal bookkeeping, not an extra | Share of tenants with a zakah assessment or Islamic contract recorded |
| G5 | Good records turn into funding opportunities | Number of funding applications submitted and approved through the platform |
| G6 | The platform owner can run the business without engineering help | Plans, KYC, agents, settlement and support all handled from the admin console |
| G7 | Customer data is safe and access is controlled | Zero cross-tenant data exposure incidents; complete audit trail on sensitive actions |

### 3.3 Non-goals for v2

- Not a consumer banking app and not a licensed financial institution. Regulated services (payments, lending, takaful underwriting, pensions) are provided by licensed partners.
- Not a full manufacturing/MRP system, a retail chain POS replacement, or a multi-country tax engine. Nigeria first.
- No native mobile apps in the six milestones. The web app is fully responsive. Native apps are a later phase.
- No marketplace for buying and selling goods between tenants.
- No automated Shariah rulings. The platform applies rules configured by a Shariah advisory board; it does not issue fatwas.

### 3.4 Success metrics

| Metric | Target at 6 months after launch |
|---|---|
| Registered businesses migrated from v1 | 100 percent of active paying tenants |
| Trial to paid conversion | At least 20 percent |
| Monthly logo churn on paid plans | Below 4 percent |
| Median page load for core screens | Under 2 seconds on a typical 4G connection |
| Support tickets per 100 active tenants per month | Fewer than 10 |
| Ledger integrity checks passing | 100 percent, run nightly |
| KYC review turnaround | Under 2 working days |

---

## 4. Assumptions and constraints

### 4.1 Assumptions

These are working assumptions. Each is listed again in section 16 for confirmation.

| ID | Assumption |
|---|---|
| A1 | v2 is a rebuild of the live Barakah Suite with feature parity for the P0 scope, not a brand-new product. |
| A2 | MTECH Noble Hub International Ltd. owns the product and is the client. A distribution partner (Proxynet) continues to receive a fixed share of each subscription, and settlement reporting stays in scope. |
| A3 | Existing tenants will be migrated to v2. Their data (accounts, customers, items, staff, invoices) is exportable from v1. |
| A4 | Nigeria is the launch market, Naira (NGN) is the base currency, and multi-currency support is a paid-tier feature. |
| A5 | Licensed third parties provide payments, virtual accounts, identity verification (BVN/NIN) and bank data. The platform integrates with them but does not hold customer funds. |
| A6 | A Shariah advisory contact is available to approve the Islamic rules, contract templates and nisab configuration. |
| A7 | The delivery team is one lead engineer, working in six milestones. Scope is therefore split into P0 (inside the milestones) and P1/P2 (after launch). |

### 4.2 Constraints

- **Budget and time.** The six-milestone delivery plan covers P0 only. Everything else is a backlog.
- **Connectivity.** Many users are on mobile data with variable quality. Screens must be light and tolerate slow networks.
- **Devices.** Entry-level Android phones and mid-range laptops are the norm.
- **Regulation.** Data protection law (NDPA 2023), tax rules, and the rules of the licensed payment and finance partners all apply.
- **Language.** English at launch. The interface must be built so that Hausa and Arabic (including right-to-left layout) can be added later without rework.

---

## 5. Users and personas

### 5.1 Tenant-side personas

| Persona | Description | Main jobs | Primary modules |
|---|---|---|---|
| **Business Owner** (Owner) | Founder or manager of the MSME, often not an accountant | See how the business is doing, approve spending, handle KYC, choose a plan, apply for funding | Dashboard, Reports, Billing, Funding, Zakah |
| **Accountant / Finance Officer** | Keeps the books | Invoices, bills, payments, journals, bank reconciliation, tax, statements | Accounting, Reports, Budgeting |
| **HR and Payroll Officer** | Looks after staff | Employee records, leave, attendance, payroll runs, payslips | HR, Payroll |
| **Store / Inventory Officer** | Controls stock | Items, warehouses, stock entries, waybills, stock counts | Inventory |
| **Sales Staff** | Deals with customers | Quick sales, invoices, contacts, leads | CRM, Accounting (sales) |
| **Read-only User** (for example a bursar or auditor) | Needs to see, not change | View records and reports | All modules, read only |
| **Foundation Administrator** | Runs a zakah, waqf or charity body | Donor and beneficiary records, fund allocation, disbursement approval, board reporting | Halal Finance, Accounting, Reports |
| **Project Manager** | Leads projects and contracts | Budgets, costs, timelines | Projects, Budgeting |
| **QHSE Officer** | Safety and quality | Incidents, audits, inspections, training | QHSE |

### 5.2 Platform-side personas

| Persona | Description | Main jobs |
|---|---|---|
| **Super Admin** | Platform owner's top-level operator | Everything on the admin console, including plans and pricing, and managing other admins |
| **Platform Admin** | Day-to-day operator | Companies, KYC review, broadcasts, vendors, settlement |
| **Support Agent** | Handles tickets | Triage, assign, resolve tickets, view (not edit) tenant information with logged access |
| **Finance Reviewer** | Reviews funding applications on behalf of the platform or a partner | Review documents, approve or reject, leave notes |
| **Referral Agent** | Brings in new businesses | Share a referral code, track sign-ups, see commissions, request payouts |
| **Partner Institution User** | A bank, fund or takaful provider (P1) | See the applications routed to them, request more documents, decide |

### 5.3 Key user journeys

**Journey A: onboarding to first invoice**

1. Visit the marketing site, choose a plan, create an account (or start a 14-day trial).
2. Verify email, enter business details, choose currency and fiscal year start.
3. The default chart of accounts (including Islamic accounts) is created automatically.
4. Add one customer and one item, issue an invoice, record a payment.
5. See the invoice on the dashboard and in the receivables report.

**Journey B: month-end**

1. Accountant reviews unreconciled bank lines and posts journals.
2. HR officer runs payroll for the month, a second user approves it, payslips are generated.
3. Accountant locks the period.
4. Owner opens the profit and loss, balance sheet and cash flow, and downloads PDFs.

**Journey C: zakah year**

1. System detects the business's zakah date (hawl anniversary).
2. Owner opens Halal Finance, reviews the draft zakah assessment built from the ledger.
3. Owner adjusts items if needed, approves, and records payment to a chosen beneficiary or foundation.
4. The payment posts to Zakah Payable and Cash. The history is kept for the next year.

**Journey D: funding**

1. Owner opens Funding, sees a readiness score and what is missing.
2. Owner chooses a need (for example, purchase of stock), fills in the application, attaches documents.
3. The platform reviewer checks the application and forwards it to a participating institution.
4. The owner follows the status and replies to requests for documents.

**Journey E: platform operator day**

1. Check the dashboard: new sign-ups, trials expiring, subscription revenue.
2. Review pending KYC submissions and approve or reject with a reason.
3. Triage support tickets and assign them.
4. Review the month's settlement and export it for the distribution partner.

---

## 6. Product scope and release plan

### 6.1 Scope summary

The six delivery milestones are the P0 scope. A module marked P1 or P2 is designed for (data model, permissions, navigation placeholder), but is not built inside the six milestones.

| # | Module | Milestone | Priority |
|---|---|---|---|
| 1 | Discovery, PRD, TRD, database design | M1 | P0 |
| 2 | UI/UX design system and key screens | M2 | P0 |
| 3 | Identity, onboarding, multi-tenancy | M3 | P0 |
| 4 | Roles, permissions, approval workflows | M3 | P0 |
| 5 | Plans, subscriptions, billing | M3 | P0 |
| 6 | Accounting and financial reports | M3 | P0 |
| 7 | Inventory | M4 | P0 |
| 8 | HR | M4 | P0 |
| 9 | Payroll | M4 | P0 |
| 10 | CRM | M4 | P0 |
| 11 | Fixed assets | M4 | P0 |
| 12 | Projects | M4 | P0 |
| 13 | Halal finance: zakah, waqf, sadaqah, qard hasan, donations | M5 | P0 |
| 14 | Funding applications and investments | M5 | P0 |
| 15 | Admin console: companies, KYC, plans, agents, settlement, support, broadcasts | M5 | P0 |
| 16 | Testing, hardening, data migration, deployment, handover | M6 | P0 |
| 17 | Budgeting | After launch | P1 |
| 18 | Documents (full document management) | After launch | P1 |
| 19 | QHSE | After launch | P1 |
| 20 | Islamic contracts (murabaha, ijarah and others) and takaful | After launch | P1 |
| 21 | Virtual accounts and business wallets | After launch | P1 |
| 22 | POS device and attendance device integrations | After launch | P1 |
| 23 | Partner institution portal | After launch | P1 |
| 24 | Recruitment and ATS | After launch | P2 |
| 25 | Public API access and webhooks for tenants | After launch | P2 |
| 26 | Native mobile apps, Hausa and Arabic localisation | Later | P2 |

> Note on Documents: P0 includes a simple attachment capability (upload a file to an invoice, employee, project or funding application). The standalone Documents module with folders, versions and sharing is P1.

### 6.2 Milestone to deliverable map

| Milestone | Theme | What the client can do at the end |
|---|---|---|
| M1 | Discovery and documentation | Review and sign off the PRD, TRD, module list, database design and build plan |
| M2 | UI/UX design | Click through the design system and the key screens of the business dashboard and admin console |
| M3 | Core platform | Register a business, log in, invite users with roles, subscribe to a plan, keep accounts and run financial reports |
| M4 | Business modules | Manage stock, staff, payroll, customers, fixed assets and projects, all posting to the ledger |
| M5 | Islamic finance and admin console | Calculate and pay zakah, track funds, apply for funding, and run the whole platform from the admin console |
| M6 | Testing, launch and handover | Live on production with migrated tenants, 30 days of post-launch fixes, handover documents |

### 6.3 Out of scope for the six milestones (explicit)

- Anything marked P1 or P2 above.
- Custom report builder (a fixed catalogue of reports is P0; a drag-and-drop builder is P2).
- Third-party accounting integrations (for example, importing from other accounting software), except CSV import.
- White-labelling for institutional clients (P2).
- Offline mode.

Any request outside the P0 list is handled as a change request and priced separately.

---

## 7. Functional requirements: platform foundation

### 7.1 Identity, onboarding and tenancy (AUTH)

A **tenant** is one registered business or organisation. Every record in the system belongs to exactly one tenant. A **user** can belong to more than one tenant (for example, an accountant serving several clients) and picks which one to work in after login.

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| AUTH-001 | Sign up with business name, owner name, email, phone and password | P0 | Account is created, a verification email is sent, owner cannot use the product until email is verified |
| AUTH-002 | Sign up through a plan link or referral link keeps the chosen plan and referral code | P0 | Chosen plan and referral code appear on the new tenant record |
| AUTH-003 | Every new tenant gets a free trial of 14 days with access to the modules of the chosen plan | P0 | Trial start and end dates shown in billing; access ends on expiry unless a payment is made |
| AUTH-004 | Login with email and password | P0 | Wrong credentials return a generic message; five failed attempts lock the account for 15 minutes |
| AUTH-005 | Password rules: minimum 10 characters, checked against a list of common passwords | P0 | Weak passwords are rejected with a clear reason |
| AUTH-006 | Password reset by email link that expires in 30 minutes and works once | P0 | Reused or expired links show a friendly error |
| AUTH-007 | Optional two-factor authentication with an authenticator app (TOTP) for tenant users, mandatory for platform admins | P0 | Admin accounts cannot reach the console without a second factor |
| AUTH-008 | Sessions: short-lived access with silent renewal while the user is active; idle timeout of 30 minutes on tenant app and 15 minutes on admin console, with a visible warning before sign-out | P0 | A user working on a long form is never signed out silently; unsaved changes trigger a warning |
| AUTH-009 | Users can see and end their active sessions | P1 | Session list shows device, location (approximate) and last active time |
| AUTH-010 | A user belonging to several tenants can switch tenant without logging out | P0 | Switching reloads data and shows the new tenant name in the header |
| AUTH-011 | Owner can invite users by email, assigning a role and optionally a branch | P0 | Invitee receives an email, sets a password, and lands in the right tenant with the right role |
| AUTH-012 | Owner can deactivate and reactivate a user without deleting history | P0 | A deactivated user cannot log in; their past actions remain in the audit log |
| AUTH-013 | Company profile: name, logo, category, address, state, country, phone, email, currency, financial year start, invoice note | P0 | Changes appear on documents such as invoices and payslips |
| AUTH-014 | Branches: a tenant can create branches; transactions carry a branch; users can be limited to branches | P0 | A branch-limited user only sees that branch's records and reports |
| AUTH-015 | Company bank accounts (name, bank, account number) stored per tenant | P0 | Used as payment methods on invoices and as ledger accounts |
| AUTH-016 | KYC submission: registration number, TIN, director BVN, certificate of incorporation, utility bill (not older than three months), proof of identity | P0 | Submission moves status to Submitted; sensitive numbers are encrypted at rest |
| AUTH-017 | KYC status shown to the tenant (Not submitted, Pending, Under review, Verified, Rejected with reason) | P0 | Rejection reasons are visible and the tenant can resubmit |
| AUTH-018 | Tenant data export: owner can request a full export of their data in CSV and a ZIP of attachments | P1 | Export completes asynchronously and the owner is emailed a time-limited download link |
| AUTH-019 | Tenant closure: owner can close the account; data is retained for the legal retention period and then deleted | P1 | Closure is confirmed twice; deletion job runs after the retention period |

### 7.2 Roles, permissions and approval workflows (RBAC)

v1 shows roles with zero permissions and workflows with zero states. v2 treats access control as a core feature.

**Permission model.** A permission is written as `module:resource:action`, for example `accounting:invoice:create` or `payroll:run:approve`. A **role** is a named set of permissions. The system ships with default roles that the owner can copy and adjust.

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| RBAC-001 | A catalogue of permissions covering every module and action (view, create, edit, delete, approve, export) | P0 | Catalogue is generated from code so it can never drift from what the API enforces |
| RBAC-002 | Default roles: Owner, Admin, Accountant, HR Officer, Payroll Officer, Store Officer, Sales, Project Manager, Foundation Admin, Read-only | P0 | Each default role has a documented permission set (Appendix 19.2) |
| RBAC-003 | Owners can create custom roles by picking permissions, and edit or delete them | P0 | A role in use cannot be deleted until users are reassigned |
| RBAC-004 | Every API request is checked against the user's permissions; the interface hides what the user cannot do | P0 | Calling a forbidden endpoint directly returns 403 even if the button is hidden |
| RBAC-005 | Plan-based module gating: a module not in the tenant's plan is not available, even to the Owner | P0 | A tenant on Starter Basic gets a clear "upgrade to use this module" screen for CRM, with a link to billing |
| RBAC-006 | Branch scoping: permissions can be limited to one or more branches | P0 | Reports and lists respect branch scope |
| RBAC-007 | Separation of duties: the person who creates a payroll run, payment or journal cannot be the one who approves it (configurable per workflow) | P0 | Approve button is disabled for the creator with an explanation |
| RBAC-008 | Platform admin roles are separate from tenant roles: Super Admin, Platform Admin, Support Agent, Finance Reviewer | P0 | A platform admin account can never be used to log in to a tenant app, and the reverse |
| RBAC-009 | Support agents can view a tenant only after a time-limited access grant, and every view is logged | P0 | Access grant records who, why, when and until when |

**Approval workflows.**

A workflow is a small state machine attached to a document type (for example, requisition, payment, payroll run, journal, funding application).

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| WF-001 | Built-in workflows for: requisition, expense payment, payroll run, leave request, funding application, KYC | P0 | Each has default states and transitions that work without any setup |
| WF-002 | Owners can change the approver role, the amount threshold and the number of approval steps for requisitions, payments and payroll | P0 | A payment above the threshold waits for the second approver |
| WF-003 | A user sees their pending approvals in one place and in a notification | P0 | Approval inbox lists items with amount, requester and age |
| WF-004 | Every transition records who, when and an optional comment | P0 | Visible in the document history |
| WF-005 | Rejected items return to the requester with the reviewer's comment | P0 | Requester can edit and resubmit |
| WF-006 | Fully custom workflows with arbitrary states for any document type | P2 | Not in the six milestones |

### 7.3 Plans, subscriptions and billing (BILL)

v1 has ten plans in three tiers (Starter, Growth, Enterprise) plus a Zakah and Waqf Foundation plan, priced monthly and yearly. Each plan has a price for the platform owner and a lower partner price used in settlement.

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| BILL-001 | Plans are data, not code: name, tier, description, user limit, module list, monthly price, yearly price, partner monthly price, partner yearly price, active flag | P0 | Super Admin can create, edit and retire a plan without a deployment |
| BILL-002 | Entitlements are derived from the plan: user limit, enabled modules, feature flags (multi-currency, API access) | P0 | Adding a user over the limit shows an upgrade prompt |
| BILL-003 | A plan matrix is shown on the public pricing page and in the app, generated from the same data | P0 | Changing a price in the admin console updates the pricing page |
| BILL-004 | Choose monthly or yearly billing; yearly has a defined discount that is stored on the plan | P0 | The amount charged for a year equals the plan's yearly price exactly (v1 settlement showed amounts that did not match the yearly price list) |
| BILL-005 | Online payment of subscriptions through Paystack, using hosted checkout. The payment sits behind a provider interface so Flutterwave can be added later (P1) | P0 | Card and bank transfer supported; webhook confirms payment before access is extended |
| BILL-006 | Payments are idempotent: the same webhook delivered twice never extends a subscription twice | P0 | Test with replayed webhooks passes |
| BILL-007 | Subscription states: Trialing, Active, Past due, Expired, Cancelled, No plan | P0 | State is shown in the tenant billing page and the admin Companies list |
| BILL-008 | Reminders before expiry (14, 7, 3 and 1 day) and after expiry, by email and in-app | P0 | Reminder jobs run daily and never send the same reminder twice |
| BILL-009 | Grace period of a configurable number of days after expiry (read-only access) before data access is blocked | P0 | During grace, users can view and export but not create |
| BILL-010 | Upgrade and downgrade; an upgrade takes effect immediately and charges the price difference for the current period using full-period rules, a downgrade takes effect at the next renewal and is blocked if the tenant is over the new plan's limits | P0 | The amount to pay is shown before payment |
| BILL-010a | Day-by-day proration of upgrades and downgrades | P1 | Prorated amount is shown before payment |
| BILL-011 | Billing invoices (the platform's invoices to tenants) are generated automatically and are downloadable as PDF; status Open, Paid, Void | P0 | A paid subscription never shows an Open invoice (v1 shows open invoices on active plans) |
| BILL-012 | Manual payment recording by a platform admin (bank transfer), with proof upload and audit entry | P0 | Used when a tenant pays outside the gateway |
| BILL-013 | Discount codes and agent referral attribution | P1 | Code reduces the first invoice; attribution recorded for commissions |
| BILL-014 | Tax on subscriptions (VAT) shown on billing invoices where applicable | P1 | Configurable rate and registration number |

**Proposed module gating by plan** (to be confirmed against v1 plan configuration in M1):

| Module | Starter Basic | Starter Standard | Starter Premium | Growth Basic | Growth Standard | Growth Premium | Enterprise Basic | Enterprise Standard | Enterprise Premium | Zakah and Waqf Foundation |
|---|---|---|---|---|---|---|---|---|---|---|
| Dashboard, Reports | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Accounting | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| HR and Payroll | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Inventory | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| CRM | No | Yes | Yes | No | Yes | Yes | Yes | Yes | Yes | Yes |
| Fixed assets | No | No | No | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Projects | No | No | No | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Documents | No | No | No | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Halal finance (zakah, funds) | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Funding and investments | No | No | No | No | Yes | Yes | Yes | Yes | Yes | Yes |
| Budgeting | No | No | No | No | No | No | Yes | Yes | Yes | No |
| QHSE | No | No | No | No | No | No | Yes | Yes | Yes | No |
| Multi-currency | No | No | Yes | No | No | Yes | No | Yes | Yes | No |
| API access | No | No | No | No | Yes | Yes | No | Yes | Yes | No |
| Users | 1 | 10 | Unlimited | 2 | 10 | Unlimited | 5 | 10 | Unlimited | 10 |

> Planned modules. Documents, Budgeting and QHSE are P1 and are not built in the six milestones. The rows are kept so the plan structure is agreed once. In v2 launch these modules are hidden and nothing is gated for them. Their rows take effect when each module ships.

> Note. The live system shows module counts per plan (6 to 14 of 16) that do not match the plan descriptions exactly, and a support ticket asked for Islamic accounting to be included in all plans. This matrix makes Islamic features available on every plan. It must be confirmed with the client in M1.

### 7.4 Audit log (AUD)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| AUD-001 | Every create, update, delete, approval, login, failed login, permission change, export and support access is recorded | P0 | The log has more than one entry per user action (v1 showed a single entry for the whole tenant) |
| AUD-002 | Each entry records time, user, role, tenant, branch, module, action, record type, record ID, a before and after summary of changed fields, IP address and source (web, API, system) | P0 | Entries can be filtered by all of these |
| AUD-003 | The log is append-only: nobody, including admins, can edit or delete entries through the application | P0 | No API or screen offers edit or delete; database role prevents updates |
| AUD-004 | Sensitive values (passwords, tokens, full bank numbers, BVN) are never written to the log | P0 | Automated test scans log samples for patterns |
| AUD-005 | Export of the log as CSV for a date range | P0 | Owner and platform admins only |
| AUD-006 | Retention of at least 7 years for financial records and 2 years for access logs | P0 | Documented in section 15 |

### 7.5 Notifications and messaging (NOTIF)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| NOTIF-001 | In-app notification centre with unread count | P0 | Marks read, links to the item |
| NOTIF-002 | Transactional email for verification, invitations, resets, invoices, payment receipts, approvals, reminders | P0 | Delivery status stored; bounces flagged |
| NOTIF-003 | User preferences for which notifications go by email | P0 | Security emails cannot be turned off |
| NOTIF-004 | SMS for critical events (payment received, OTP if introduced) through a Nigerian SMS provider | P1 | Cost per tenant tracked |
| NOTIF-005 | Platform broadcasts: title, body, type (Information, Billing, Maintenance, Warning), audience (all tenants, a plan, a tenant list), optional expiry | P0 | Shown as a banner and in the notification centre |
| NOTIF-006 | WhatsApp delivery of invoices and reminders | P2 | Behind a provider integration |

---

## 8. Functional requirements: business operations modules

All operational modules post to one double-entry ledger. A user never edits the ledger directly except through journal entries.

### 8.1 Accounting and bookkeeping (ACC)

**Core rules**

- Every financial event creates a journal entry whose debits equal its credits. The system refuses to save an unbalanced entry.
- Posted entries are never edited or deleted. A mistake is fixed with a reversing entry.
- Closed periods cannot receive new entries.
- All amounts are stored in the smallest currency unit (kobo) to avoid rounding errors.

#### 8.1.1 Chart of accounts and fiscal years

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ACC-001 | A default chart of accounts is created for every new tenant, with a clean, consistent numbering scheme | P0 | Codes follow one pattern (1xxx assets, 2xxx liabilities, 3xxx equity, 4xxx income, 5xxx expenses); no unrelated codes mixed in (v1 had odd codes such as 9098 for transport) |
| ACC-002 | The default chart includes Islamic accounts: Murabaha Receivables, Ijarah Receivables, Zakah Payable, Waqf Fund, Sadaqah Fund, Qard Hasan Fund, Musharakah Income, Mudarabah Income, Takaful Contributions, Non-Sharia-Compliant Income, Purification Account, Zakah Distribution, Charity Distribution | P0 | Accounts exist and are flagged as system accounts that cannot be deleted |
| ACC-003 | Users can add, rename, deactivate and group accounts (parent and child) | P0 | An account with postings cannot be deleted, only deactivated |
| ACC-004 | Account types: Asset, Liability, Equity, Income, Expense, with sub-types (current asset, fixed asset, bank, cash, receivable, payable, tax, and so on) | P0 | Sub-types drive the balance sheet and cash flow layout |
| ACC-005 | Fiscal years and periods (monthly): create, open, close, reopen with permission | P0 | Posting to a closed period is blocked with a clear message |
| ACC-006 | Opening balances can be entered through a guided screen and CSV import | P0 | Opening balance entry must balance |
| ACC-007 | Chart of accounts import and export (CSV) | P0 | Round trip produces identical data |
| ACC-008 | Multi-currency accounts and exchange rates (daily rate table, manual entry) | P1 | Gain and loss on exchange posted to a dedicated account |

#### 8.1.2 Customers and suppliers

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ACC-020 | Customer records: name, contact person, email, phone, address, tax ID, credit limit, payment terms, opening balance | P0 | Appears in CRM contacts; one record, not two |
| ACC-021 | Supplier (vendor) records with the same fields plus bank details | P0 | Bank details are encrypted at rest |
| ACC-022 | Customer and supplier statements (all transactions and running balance) | P0 | Printable PDF |
| ACC-023 | Ageing reports for receivables and payables (current, 30, 60, 90, over 90 days) | P0 | Totals agree to the control accounts |
| ACC-024 | Duplicate detection when creating contacts with the same name, phone or email | P0 | User is warned and can proceed or open the existing record (v1 data had duplicates such as repeated customers) |
| ACC-025 | Supplier approval status for platform-visible vendors | P1 | Used only for the admin vendor registry |

#### 8.1.3 Sales

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ACC-040 | Sales invoice with lines (item or free text), quantity, price, discount, tax, due date, notes, branch | P0 | Totals, tax and rounding match the printed PDF |
| ACC-041 | Invoice numbering with a configurable prefix and a gap-free sequence per tenant | P0 | Two users saving at the same time never get the same number |
| ACC-042 | Invoice statuses: Draft, Submitted, Partially paid, Paid, Overdue, Cancelled | P0 | Status changes are automatic where possible (payment, due date) |
| ACC-043 | Posting: debit Accounts Receivable, credit Sales Revenue and Output VAT; if stock items are sold, debit Cost of Goods Sold and credit Inventory | P0 | Verified by an automated test for each combination |
| ACC-044 | Quick sale (point-of-sale style screen): choose items, take payment, print receipt, in under five taps | P0 | Posts revenue, cash or bank, and stock in one step |
| ACC-045 | Credit notes against invoices, fully or partly | P0 | Reduces receivable and reverses stock if goods are returned |
| ACC-046 | Quotations and proforma invoices, convertible to invoices | P1 | Conversion keeps all lines |
| ACC-047 | Recurring invoices | P1 | Schedule, next run date, pause |
| ACC-048 | Invoice PDF with company logo, bank details and invoice note; shareable by email and link | P0 | Link opens a read-only invoice page |
| ACC-049 | Waybills (delivery notes) linked to invoices or stand-alone, with delivered quantity and receiver details | P0 | Printable; can be partly delivered |
| ACC-050 | Online payment link on an invoice (card or transfer) | P1 | Payment auto-records and closes the invoice |
| ACC-051 | POS transactions imported from a connected POS device | P1 | Depends on the POS integration (section 11) |

#### 8.1.4 Purchases and expenses

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ACC-060 | Purchase invoice (bill) with lines, tax, due date and attachment | P0 | Posts debit expense or inventory, debit input VAT, credit Accounts Payable |
| ACC-061 | Purchase orders and goods received notes | P1 | Bill can be created from a received order |
| ACC-062 | Expense claims with receipt photo upload | P0 | Goes through the requisition and approval workflow |
| ACC-063 | Requisitions: a staff member requests money for a stated purpose; statuses Draft, Submitted, Pending approval, Approved, Rejected, Paid | P0 | Approved requisition can be turned into a payment in one click |
| ACC-064 | Supplier credit notes | P0 | Reduces payable |
| ACC-065 | Supplier bank list used when paying (Suppliers Bank) | P0 | Account number is masked in the interface |

#### 8.1.5 Payments, banking and reconciliation

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ACC-080 | Record receipts against invoices and payments against bills, full or partial, with method (cash, bank transfer, cheque, card, POS, mobile money) | P0 | Payment posts to the right cash or bank account |
| ACC-081 | Overpayment and unallocated payments held as customer or supplier credit | P0 | Credit can be applied to later invoices |
| ACC-082 | Bank statement import (CSV, and later through an open banking provider) and matching to ledger entries | P0 | Suggested matches by amount and date; user confirms |
| ACC-083 | Bank reconciliation screen showing statement balance, ledger balance and unreconciled items | P0 | Reconciliation can be saved, finished and reopened |
| ACC-084 | Cash book and bank book reports | P0 | Match the ledger |
| ACC-085 | Transfers between own bank and cash accounts | P0 | Posts one balanced entry |
| ACC-086 | Cheque register (issued and received, cleared status) | P1 | Reminder for post-dated cheques |

#### 8.1.6 Journals, tax and statements

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ACC-100 | Manual journal entries with lines, narration and attachment, subject to approval workflow | P0 | Cannot be saved unbalanced |
| ACC-101 | Reversing entries and recurring journals | P0 for reversing, P1 for recurring | Reversal links to the original |
| ACC-102 | Tax rates configured per tenant (VAT default 7.5 percent, withholding tax and other rates editable) | P0 | Rates have effective dates; old invoices keep their old rate |
| ACC-103 | VAT summary report (output VAT, input VAT, net payable) for a date range | P0 | Agrees to the VAT control accounts |
| ACC-104 | Withholding tax recorded on payments and shown in a report | P1 | Credit note data exportable |
| ACC-105 | Financial statements: trial balance, profit and loss, balance sheet, cash flow (indirect method), general ledger, with comparison to a previous period | P0 | Balance sheet always balances; each figure drills down to its transactions |
| ACC-106 | Statement export to PDF and Excel | P0 | Same numbers as on screen |
| ACC-107 | Period close checklist (unposted drafts, unreconciled bank lines, unapproved payroll) | P0 | Warns before closing |

### 8.2 Inventory (INV)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| INV-001 | Items with code, name, description, group, unit of measure, sales price, purchase price, reorder level, tax category, active flag, optional image | P0 | Codes are unique per tenant |
| INV-002 | Item types: stock item, non-stock item (service), consumable | P0 | Only stock items affect inventory |
| INV-003 | Item groups and units of measure (with conversion, for example carton to piece) | P0 | Conversions are applied on sales and purchases |
| INV-004 | Warehouses (and bins as an option) per tenant and per branch | P0 | Stock is held per item and per warehouse |
| INV-005 | Stock entries: receipt, issue, transfer between warehouses, adjustment, opening stock | P0 | Each posts to the ledger where value changes |
| INV-006 | Valuation by weighted average cost | P0 | Cost on sale equals the average at that time |
| INV-007 | **Negative stock policy**: a tenant setting that defaults to "block". When blocked, a sale or issue that would take stock below zero is refused | P0 | Fixes the v1 problem of large negative balances. An owner may switch to "allow" and the choice is audited |
| INV-008 | Stock balance report by item and warehouse, with value | P0 | Value agrees to the Inventory control account |
| INV-009 | Stock ledger (every movement of an item) | P0 | Opening, in, out, closing columns balance |
| INV-010 | Stock count (stocktake) sheets and posting of differences | P1 | Variance posted as an adjustment |
| INV-011 | Low stock alerts | P0 | Notification when quantity falls under the reorder level |
| INV-012 | Batch and expiry tracking | P2 | Required for food and pharmacy tenants |
| INV-013 | Barcode scanning with a phone camera | P2 | Used in quick sale |
| INV-014 | CSV import of items and opening quantities with a preview and error report | P0 | Rows with errors are reported, valid rows can still be imported |

### 8.3 Human resources (HR)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| HR-001 | Employee records: staff number, name, photo, gender, date of birth, phone, email, address, next of kin, department, designation, employment type (full time, part time, contract), status, hire date, branch, manager | P0 | Staff number is unique per tenant |
| HR-002 | Optional link between an employee and a login user | P0 | A user sees only their own record unless given HR permission |
| HR-003 | Departments and designations | P0 | Used in payroll and reports |
| HR-004 | Employment documents (contract, ID, certificates) attached to the employee | P0 | Visible only to HR permission holders |
| HR-005 | Leave types (name, days per year, paid or unpaid, carry-over rule) | P0 | Balance is calculated per employee |
| HR-006 | Leave requests with approval workflow, balance check and calendar view | P0 | Overlapping approved leave is highlighted |
| HR-007 | Attendance: manual entry and bulk upload; clock-in and clock-out from the web app | P0 | Late, absent and overtime computed from a shift definition |
| HR-008 | Attendance from biometric or RFID devices | P1 | Section 11 |
| HR-009 | Appraisals: cycles, goals, ratings, comments, sign-off | P1 | Cycle has start, end and participants |
| HR-010 | Staff loans and salary advances with repayment schedule deducted through payroll | P1 | Balance visible to employee and HR |
| HR-011 | Employee exit: resignation or termination, final pay, clearance checklist | P1 | Status changes to Exited; historical data retained |
| HR-012 | Recruitment and ATS: vacancies, applicants, stages, interview notes | P2 | Not in the six milestones |
| HR-013 | Export and CSV import of employees | P0 | Import has validation and a preview |
| HR-014 | Employee self-service: view payslips, request leave, update contact details | P1 | Employee login with a limited role |

### 8.4 Payroll (PAY)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| PAY-001 | Salary components: earnings (basic, housing, transport, allowances, bonus, overtime) and deductions (PAYE, pension, loan, absence, other), each fixed amount, percentage or formula | P0 | Formulas use a safe expression language with named variables (for example `basic * 0.10`) |
| PAY-002 | Salary structures (groups of components) and assignment to employees with effective dates | P0 | Changing a structure does not alter finished payroll runs |
| PAY-003 | Statutory deductions configured as tables that an accountant can update: PAYE bands and reliefs, employee and employer pension, National Housing Fund, and others | P0 | Rates are data with effective dates. Defaults are labelled "to be confirmed by your tax adviser" until verified in M1 |
| PAY-004 | Payroll run: choose period, branch or department, and employees; system calculates gross, deductions and net per employee | P0 | A run for a period that already has an active run is refused (v1 showed duplicate and future-dated runs) |
| PAY-005 | Period rules: payroll cannot be run for a future month, and only one non-cancelled run per period, branch and group | P0 | Clear error message |
| PAY-006 | Run statuses: Draft, Calculated, Pending approval, Approved, Paid, Cancelled | P0 | Draft runs can be recalculated; approved runs are locked |
| PAY-007 | Approval by someone other than the preparer | P0 | Linked to RBAC-007 |
| PAY-008 | Adjustments per employee before approval (one-off bonus, deduction, unpaid leave) | P0 | Adjustment shows on the payslip |
| PAY-009 | Payslips as PDF, viewable by the employee, emailable | P0 | One payslip per employee per run |
| PAY-010 | Bank payment file export (CSV in the format of the main Nigerian banks) | P0 | Totals match the run |
| PAY-011 | Ledger posting on approval: debit Salaries and Wages and employer contributions, credit Salaries Payable, PAYE Payable, Pension Payable; on payment: debit Salaries Payable, credit Bank | P0 | Verified by test |
| PAY-012 | Payroll reports: register, department summary, statutory remittance schedules (PAYE, pension), year-to-date | P0 | Totals agree to the ledger |
| PAY-013 | Payment of salaries through a bank or wallet provider API | P2 | Not in scope |
| PAY-014 | Thirteenth month and bonus runs | P1 | Separate run type |

### 8.5 CRM (CRM)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| CRM-001 | Contacts: person or company, with tags, notes, owner, and a link to a customer or supplier record | P0 | One contact can be both customer and supplier |
| CRM-002 | Lead sources (referral, social media, walk-in, website, agent) | P0 | Used in lead reports |
| CRM-003 | Leads with stage (New, Contacted, Qualified, Proposal, Won, Lost), expected value, expected close date, owner | P0 | Kanban and list views |
| CRM-004 | Convert a won lead to a customer and a draft invoice or quotation | P0 | Details carry over |
| CRM-005 | Activities: calls, meetings, tasks with due dates and reminders | P1 | Overdue tasks shown on the dashboard |
| CRM-006 | Import and export of contacts and leads (CSV) | P0 | Validation with preview |
| CRM-007 | Phone number normalisation to the international format | P0 | Avoids values such as `7.04E+13` seen in v1 spreadsheet-style data |
| CRM-008 | Sales pipeline and conversion reports | P1 | By owner and by source |

### 8.6 Fixed assets (FA)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FA-001 | Asset register: code, name, category, purchase date, cost, supplier, location, custodian, serial number, status (Active, Under maintenance, Disposed, Written off), photo | P0 | Code unique per tenant |
| FA-002 | Asset categories with default useful life, residual value percentage, depreciation method and linked ledger accounts | P0 | Assets inherit defaults and can override |
| FA-003 | Depreciation methods: straight line and reducing balance | P0 | Method documented on the asset |
| FA-004 | Monthly depreciation run that posts to Depreciation Expense and Accumulated Depreciation | P0 | Run is idempotent per period |
| FA-005 | Asset purchase through a purchase invoice or manual capitalisation | P0 | Posts to the fixed asset account |
| FA-006 | Disposal and sale with gain or loss calculation | P0 | Posts all related entries |
| FA-007 | Maintenance log and scheduled maintenance reminders | P1 | Cost can be capitalised or expensed |
| FA-008 | Asset summaries by status and category with cost, accumulated depreciation and net book value | P0 | Agree to the ledger |
| FA-009 | Asset transfer between branches and custodians with history | P1 | Visible on the asset record |

### 8.7 Projects (PRJ)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| PRJ-001 | Projects with code, name, client, manager, start and end dates, budget, status (Planning, Active, On hold, Completed, Cancelled) | P0 | Status list is the same in the form, the filter and the data (v1 had Draft and Submitted values outside the filter list) |
| PRJ-002 | Link invoices, bills, expenses, timesheets and payroll costs to a project | P0 | Project cost and revenue are computed from linked records |
| PRJ-003 | Budget versus actual by cost category | P0 | Over-budget is highlighted |
| PRJ-004 | Tasks and milestones with owners and due dates | P1 | Progress percentage computed |
| PRJ-005 | Timesheets | P1 | Hours can feed project cost |
| PRJ-006 | Project profitability report | P0 | Revenue minus cost, margin percentage |
| PRJ-007 | Project budget must be positive and not more than a configurable ceiling | P0 | Stops obvious entry errors (v1 held a budget of 100 billion naira on a test project) |

### 8.8 Budgeting (BUD) (P1)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| BUD-001 | Budget periods (monthly, quarterly, yearly) | P1 | Periods cannot overlap for the same budget |
| BUD-002 | Budgets by account, department, branch or project | P1 | Totals roll up |
| BUD-003 | Actual versus budget with variance in value and percentage | P1 | Reads directly from the ledger |
| BUD-004 | Budget approval workflow and revision history | P1 | Previous versions are kept |
| BUD-005 | Alerts when spending passes a threshold of the budget | P1 | Notification to budget owner |

### 8.9 Documents (DOC)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| DOC-001 | Attach files (PDF, images, Office files) to invoices, bills, employees, projects, assets, funding applications | P0 | Maximum size 10 MB; allowed types checked by content, not only by file name |
| DOC-002 | Files are scanned for malware before they become available | P0 | Infected files are quarantined and the user is told |
| DOC-003 | Standalone document library with folders, tags, search, versions and sharing links | P1 | Version history keeps previous files |
| DOC-004 | Document templates (offer letter, contract, quotation) with merge fields | P2 | Generates PDF |
| DOC-005 | Storage quota per plan | P1 | Warning at 80 percent |

### 8.10 QHSE (P1)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| QHSE-001 | Incident reporting with type, severity (Low, Medium, High, Critical), location, people involved, photos, root cause and corrective action | P1 | Workflow: Reported, Investigating, Action in progress, Closed |
| QHSE-002 | Audits: schedule, checklist, findings, status (Planned, In progress, Completed) | P1 | Findings create corrective actions |
| QHSE-003 | Inspections with reusable checklists | P1 | Pass or fail per item |
| QHSE-004 | Training records and certificate expiry reminders | P1 | Reminder 30 days before expiry |
| QHSE-005 | Compliance register (requirements, owner, due date, status) | P1 | Overdue items on the dashboard |
| QHSE-006 | QHSE dashboard: incidents by severity, audits by status, compliance by status | P1 | Matches the v1 dashboard |

### 8.11 Reports and analytics (RPT)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| RPT-001 | A catalogue of standard reports grouped by module (Appendix 19.3) | P0 | Each report has date range and branch filters where relevant |
| RPT-002 | Every report can be exported to PDF and to Excel or CSV | P0 | Large exports run in the background and email a link |
| RPT-003 | Every total on a report can be opened to see the transactions behind it | P0 | Drill-down lands on filtered lists |
| RPT-004 | Dashboard with period switch (This month, Quarter, This year): receivables, payables, revenue, expenses, net cash flow, recent invoices, active staff, module usage, compliance status | P0 | Numbers match the matching reports |
| RPT-005 | Saved report filters and scheduled email of a report | P1 | Daily, weekly or monthly |
| RPT-006 | Custom report builder | P2 | Out of scope |
| RPT-007 | Report generation never blocks the interface; long reports show progress | P0 | A report over 50,000 rows still returns without a timeout |

---

## 9. Functional requirements: Islamic finance layer

This layer turns Islamic obligations into ordinary bookkeeping. It uses the same ledger as the rest of the product and adds fund accounting, assessments and Shariah-aware controls.

> **Governance note.** Scholars differ on parts of business zakah and on some contract structures. Every calculation method, nisab standard and contract template in this layer is a configuration that the client's Shariah advisor approves. The platform does not issue rulings. The method used is always shown to the user next to the result.

### 9.1 Zakah (ZAK)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ZAK-001 | Nisab value table maintained by platform admins: standard (gold or silver), weight, price per gram, currency, effective date, source note | P0 | Latest effective value is used; history is kept |
| ZAK-002 | Tenant zakah settings: calculation method (default: net zakatable assets), zakah date (hawl anniversary, in the Hijri calendar), rate (default 2.5 percent), default beneficiary or foundation | P0 | Settings changes are audited |
| ZAK-003 | Hijri calendar support: show and store Hijri dates for zakah, and convert in both directions | P0 | Year length handled correctly (354 or 355 days) |
| ZAK-004 | Zakah calculator for a business: reads cash, bank balances, trade receivables expected to be paid, trading stock at cost or market, and short-term investments held for trade, then subtracts short-term liabilities and shows the total, nisab comparison and zakah due | P0 | Every line shows its source account and can be overridden with a reason |
| ZAK-005 | The calculator can use a manual mode (user types the figures) for tenants who do not keep full books | P0 | Manual mode is labelled and recorded |
| ZAK-006 | Zakah assessment record: date, Hijri year, assets, liabilities, zakatable base, nisab used, rate, amount due, status (Draft, Approved, Partly paid, Paid) | P0 | Approved assessments are locked; changes require a new version |
| ZAK-007 | Zakah due and payment history views, with outstanding total on the Halal Finance home | P0 | Matches the Zakah Payable account |
| ZAK-008 | Record payment of zakah to a beneficiary, a foundation, or in kind, with method, date, receipt upload and notes | P0 | Posts debit Zakah Payable, credit Cash or Bank |
| ZAK-009 | Accrual option: post zakah expense and Zakah Payable when the assessment is approved | P0 | Setting per tenant, default on |
| ZAK-010 | Zakah reminders before the zakah date and when an assessment is unpaid | P0 | Reminders at 30 and 7 days before and on the date |
| ZAK-011 | Zakah remittance to a registered foundation: payment is sent to a foundation on the platform, which sees it in its own records and confirms receipt | P1 | Two-sided confirmation; mismatches flagged |
| ZAK-012 | Zakah certificate (PDF) for a paid assessment | P0 | Contains no more data than needed |
| ZAK-013 | Personal zakah calculator for the owner, separate from the business | P2 | Not in scope |

### 9.2 Waqf, sadaqah, qard hasan and donations (FUND)

These are **restricted funds**. Money in a fund may only be spent for its stated purpose, and the system enforces that.

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FUND-001 | Fund records: name, type (Waqf, Sadaqah, Zakah, Qard Hasan, General donation, Grant), purpose, restriction (restricted or unrestricted), opening balance, currency | P0 | Each fund has its own ledger account or sub-account |
| FUND-002 | Donor records: individual or organisation, contact, anonymity preference, giving history | P0 | Anonymous donors are hidden in lists for users without the right permission |
| FUND-003 | Donation recording: donor, fund, amount, method, date, campaign, receipt number, gift aid style notes | P0 | Posts debit Cash or Bank, credit the fund account |
| FUND-004 | Digital receipts (PDF and email) for each donation | P0 | Receipt numbers follow a gap-free sequence |
| FUND-005 | Beneficiary records with eligibility category, household information, documents, status | P0 | Sensitive fields restricted to permission holders |
| FUND-006 | Fund allocation and disbursement: choose beneficiary, fund and amount; approval workflow; payment record | P0 | A disbursement larger than the fund balance is refused; a restricted fund can only pay for its purpose |
| FUND-007 | Campaigns and programmes with target, dates, funds linked and progress | P0 | Progress computed from donations |
| FUND-008 | Waqf asset register: land, buildings, equipment held as waqf, with income and expenses per asset | P0 | Capital is preserved; income can be distributed |
| FUND-009 | Qard hasan lending: loan to a beneficiary, repayment schedule, repayments, outstanding balance, with no profit charged | P0 | System blocks interest or fee fields on this loan type |
| FUND-010 | Restricted and unrestricted fund report, and fund movement report (opening, in, out, closing) | P0 | Opening plus movements equals closing |
| FUND-011 | Board and trustee reports: income, disbursements, beneficiary counts, impact summary | P0 | PDF export |
| FUND-012 | Impact dashboard: beneficiaries helped, funds disbursed by category, campaign progress | P1 | Based on recorded data |
| FUND-013 | Purification: income flagged as non-Shariah-compliant is tracked in the Purification Account and can only be disbursed to charity | P0 | Report of purification balance and disbursements |

### 9.3 Islamic contracts (ISL) (P1)

Contract support is designed in the data model during the six milestones, and built right after launch.

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ISL-001 | Murabaha: cost disclosed, markup agreed, selling price fixed at signing, instalment schedule | P1 | No change of price after signing; late fees are not income, they go to the purification account |
| ISL-002 | Ijarah: asset, rental amount, term, rental schedule, end-of-term option | P1 | Rentals recognised over time |
| ISL-003 | Musharakah and diminishing musharakah: capital contributions, profit-sharing ratios, buy-out schedule | P1 | Loss shared according to capital |
| ISL-004 | Mudarabah: capital provider and entrepreneur, profit ratio, loss borne by the capital provider | P1 | Profit distribution calculated from reported profit |
| ISL-005 | Salam and Istisna': advance payment and delivery schedules for agricultural or manufactured goods | P1 | Delivery milestones tracked |
| ISL-006 | Contract templates approved by the Shariah advisor and generated as PDF | P1 | Template version stored on each contract |
| ISL-007 | Contract documents are signed with an electronic acceptance record (name, time, IP) | P1 | Signed copy stored |
| ISL-008 | Contract ledger postings (receivables, income, deferred income) | P1 | Verified by test |

### 9.4 Takaful (TKF) (P1)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| TKF-001 | Register of takaful providers (managed by platform admins) | P1 | Name, licence number, contact, products |
| TKF-002 | Takaful policies recorded by the tenant: provider, policy type, insured item, contribution, term, renewal date | P1 | Contributions post to Takaful Contributions expense |
| TKF-003 | Renewal reminders and claims log | P1 | Reminder 30 days before renewal |
| TKF-004 | Takaful enquiry: tenant asks for a quote and the request is routed to a provider | P1 | Status tracked; no underwriting inside the platform |

### 9.5 Shariah compliance dashboard (SHA)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| SHA-001 | Compliance dashboard on the Halal Finance home: zakah status, purification balance, non-compliant income, open items | P0 | Each item links to its detail |
| SHA-002 | Non-compliant income flag on income accounts and invoice lines (for example interest received) | P0 | Flagged amounts accumulate in the Purification Account |
| SHA-003 | Shariah advisor role (platform side) that can review and approve templates, nisab values and rules | P1 | Approvals recorded with date and reference |
| SHA-004 | Ledger-wide check for interest-bearing accounts or terms entered by mistake | P2 | Warns, never blocks |

---

## 10. Functional requirements: finance readiness, funding and investments

### 10.1 Finance readiness (FIN)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FIN-001 | A finance readiness score from 0 to 100, computed from the quality of the tenant's records. Inputs include months of continuous records, share of invoices with matching payments, bank reconciliation currency, payroll regularity, inventory accuracy, KYC status, tax records, and outstanding receivables | P0 | The score has a visible breakdown and the formula version is stored |
| FIN-002 | The score never uses data that was not recorded; missing data lowers the score and says what to fix | P0 | Each gap has a "fix this" link |
| FIN-003 | A financial profile summary (PDF) the owner can download or share with a chosen institution: revenue, expenses, profit trend, cash flow, receivables, payables, staff count, assets | P0 | Generated from the ledger; shows the date generated |
| FIN-004 | Sharing is by explicit consent: the owner chooses what to share, with whom, and for how long; consent can be withdrawn | P0 | Every share is recorded; withdrawn shares become unreachable |
| FIN-005 | Readiness guidance: a short list of actions that would raise the score | P1 | Updated weekly |

### 10.2 Funding applications (FAP)

The application types match v1: Loan, Business financing, Grant, Donation request.

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| FAP-001 | Funding needs catalogue: working capital, inventory and stock, equipment and assets, purchase order, contract execution, invoices and receivables, local trade, import and export, agriculture and agribusiness, business expansion, projects, growth capital, social and concessionary finance | P0 | Each need shows which documents are usually required |
| FAP-002 | Application form: type, need, title, amount, purpose, repayment preference, preferred structure (for example murabaha, ijarah, musharakah, qard hasan), contact | P0 | Draft can be saved and finished later |
| FAP-003 | Document checklist per application, with upload and status per document | P0 | Application cannot be submitted with mandatory documents missing |
| FAP-004 | Statuses: Draft, Submitted, Under review, More information needed, Approved, Rejected, Withdrawn | P0 | Transitions through the funding workflow |
| FAP-005 | Reviewer actions: review, request documents, approve, reject, with comment | P0 | Comment visible to the applicant |
| FAP-006 | Applicant sees status, reviewer notes and can respond to requests | P0 | Notification on every change |
| FAP-007 | Applications are routed to a participating institution by rules (type, amount, sector, region) or chosen manually by the platform reviewer | P1 | Routing rule set is editable |
| FAP-008 | The institution receives only the data the applicant consented to share | P1 | Enforced at API level |
| FAP-009 | Disbursement tracking: amount, date, schedule, repayment status as reported by the institution | P1 | Visible to the applicant |
| FAP-010 | The platform clearly states that it does not guarantee financing | P0 | Disclosure displayed on the funding screens and in emails |

### 10.3 Investments (INVST)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| INVST-001 | Investment listings created by platform admins: title, description, type (for example equity, sukuk, fund, partnership), issuer, sector, geography, minimum, target, expected return, risk level, currency, start and end date, status (Draft, Open, Closed, Fully subscribed, Cancelled) | P0 | Only Open listings are visible to tenants |
| INVST-002 | Listing documents (prospectus, term sheet) | P0 | Downloadable by eligible tenants |
| INVST-003 | Tenant investor application: listing, amount, status, reviewer notes | P0 | "My Applications" shows the full history |
| INVST-004 | Admin review: approve, reject, request information; track amount subscribed against target | P0 | Cannot oversubscribe unless allowed |
| INVST-005 | Eligibility rules per listing (minimum readiness score, KYC verified, region) | P1 | Ineligible tenants see why |
| INVST-006 | Clear risk warnings and disclosures on every listing | P0 | Shown before an application is submitted |
| INVST-007 | Regulatory check: listings offered to the public must be confirmed as compliant with the securities regulator's rules before being published | P0 | Compliance sign-off field is mandatory on each listing |
| INVST-008 | Portfolio view of a tenant's investments and returns | P2 | Not in scope |

---

## 11. Functional requirements: payments and banking

The platform never holds customer funds. All money movement happens through licensed partners.

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| PAYM-001 | Subscription payments through Paystack (Flutterwave is P1, behind the same interface) | P0 | See BILL-005 and BILL-006 |
| PAYM-002 | Payment links on invoices | P1 | See ACC-050 |
| PAYM-003 | Identity verification of directors and owners (BVN, NIN) through a licensed verification provider | P0 | Result stored as verified or failed; raw numbers encrypted |
| PAYM-004 | Bank account verification (account name lookup) when a bank account is added | P0 | Name mismatch warns the user |
| PAYM-005 | Bank account linking and statement feed through an open banking provider | P1 | Consent screen, token stored encrypted, revoke option |
| PAYM-006 | Virtual accounts for collecting customer payments, with automatic reconciliation to invoices | P1 | Incoming transfer matches by reference and amount |
| PAYM-007 | Business wallet for collections and disbursements | P1 | Ledger-backed, partner-held |
| PAYM-008 | POS device integration that posts sales automatically | P1 | Adapter model so more devices can be added |
| PAYM-009 | Attendance device integration (biometric or RFID) | P1 | Device pushes events; HR sees them in attendance |
| PAYM-010 | Settlement and fee reporting for each payment provider | P0 | Provider fees posted as expenses |
| PAYM-011 | Provider failure handling: failed webhooks are retried and visible to admins; a payment is never marked successful without confirmation from the provider | P0 | Reconciliation job compares provider records with the platform daily |

---

## 12. Functional requirements: admin console

The admin console is a separate application, on its own address, with its own login, roles and audit trail. It is used only by platform staff.

### 12.1 Dashboard (ADM-DASH)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ADM-001 | KPIs: total tenants, active, trialing, expired, no plan, total users, subscription revenue (period), net profit after partner cost, total employees, inventory items and assets across tenants | P0 | Counts agree with the Companies list (v1 showed 365 on the dashboard and 367 on the list) |
| ADM-002 | Charts: tenant status, most used plans, plan tiers, new tenants over time, revenue over time | P0 | Date range filter |
| ADM-003 | Alerts: trials expiring this week, failed payments, KYC waiting more than two working days, tickets unassigned, webhook failures | P0 | Each links to its list |

### 12.2 Companies (ADM-CO)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ADM-010 | Companies list with search, filters (category, status, plan, KYC, bank link, state, agent, date joined), sorting and pagination | P0 | Search is server-side; the page works with tens of thousands of tenants |
| ADM-011 | Company detail: profile, owner, plan and subscription history, billing invoices, KYC, users, usage statistics, notes, support tickets, audit trail | P0 | Support access is logged (RBAC-009) |
| ADM-012 | Add a company manually (for assisted onboarding) | P0 | Sends an invitation to the owner |
| ADM-013 | Change plan, extend trial, suspend and reactivate a tenant, with reason | P0 | Every change audited and notified to the tenant |
| ADM-014 | Impersonation (log in as a tenant user) | P2 | Disabled; support uses read-only access grants instead |
| ADM-015 | Export of the list to CSV | P0 | Filtered results |

### 12.3 KYC review (ADM-KYC)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ADM-020 | Queue with counts by status and filters (Pending, Submitted, Under review, Verified, Rejected) | P0 | Oldest first by default |
| ADM-021 | Review screen showing submitted numbers, documents (viewer with watermark), provider verification results and history | P0 | Documents are served through short-lived links |
| ADM-022 | Actions: mark under review, approve, reject with reason from a list plus free text | P0 | Decline on an already verified record needs a second confirmation and a reason (v1 offers Decline on verified rows without warning) |
| ADM-023 | Tenant is notified of every decision | P0 | Email and in-app |
| ADM-024 | Reviewer assignment and workload view | P1 | Prevents two reviewers working the same item |

### 12.4 Plans and pricing (ADM-PLAN)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ADM-030 | Plan list with number of subscribers, tier, prices (monthly, yearly, partner monthly, partner yearly), user limit, module count | P0 | Matches BILL-001 |
| ADM-031 | Plan editor with module checklist and feature flags | P0 | Changing a plan affects existing subscribers only at their next renewal unless an override is chosen |
| ADM-032 | Plan versioning: old price and entitlement versions are kept | P0 | Historic invoices show the price that applied |
| ADM-033 | Discount codes and promotions | P1 | Limits, expiry, applicable plans |

### 12.5 Agents (ADM-AG)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ADM-040 | Agent records: name, email, phone, state, referral code (auto-generated), commission rate, status | P0 | Code is unique and cannot be changed after the first referral |
| ADM-041 | Commission rules: rate, applies to first payment only or to every renewal, period, minimum payout | P0 | Rule snapshot stored on each commission so later changes do not rewrite history |
| ADM-042 | Commissions list: per referred tenant and payment, status (Accrued, Approved, Paid, Reversed) | P0 | Reversed if the payment is refunded |
| ADM-043 | Payout requests from agents with admin approval, payment reference and proof | P0 | Cannot exceed the approved balance |
| ADM-044 | Leaderboard by referrals and by revenue for a period | P0 | Date filter |
| ADM-045 | Agent self-service portal (own link, referrals, commissions, payout requests) | P1 | Separate login, limited data |

### 12.6 Settlement with the distribution partner (ADM-SET)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ADM-050 | Monthly settlement view: for each paid company, plan, price charged, partner price, margin, payment status, start and expiry | P0 | Totals shown for revenue, partner cost, margin, amount paid, number of paid companies |
| ADM-051 | Breakdown by plan with company counts | P0 | Sums agree to the table |
| ADM-052 | Price integrity: charged amount must equal the plan price for the term, or an approved discount, and exceptions are flagged | P0 | Annual terms charged at about 90 percent of one month in v1 are caught |
| ADM-053 | Export for the partner (CSV and PDF) and a settlement approval step | P0 | Approved settlements are locked |
| ADM-054 | Settlement history for earlier months | P0 | Year and month filters |

### 12.7 Cross-tenant finance views (ADM-FIN)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ADM-060 | Financials: search for a company (type-ahead, not a dropdown of every tenant), then view its sales and purchase invoices, revenue, receivables, expenses and payables with period and status filters | P0 | Read only; access is logged |
| ADM-061 | Linked bank accounts per company with status of link | P0 | Account numbers masked |
| ADM-062 | Vendor registry across tenants with approval status (Pending, Approved, Declined) and category | P0 | Approving a vendor makes it visible for platform features as defined by the client |
| ADM-063 | Customer registry across tenants | P0 | Same privacy rules as vendors |
| ADM-064 | Export of cross-tenant lists is limited to roles with the export permission and is logged | P0 | Reason required |

### 12.8 Halal finance administration (ADM-HF)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ADM-070 | Finance applications queue (Pending, Submitted, Under review, Approved, Rejected) with company, type, title, amount, submitted date, documents count and actions | P0 | Actions follow FAP workflow |
| ADM-071 | Donors list across foundations | P0 | Anonymous donors hidden unless permitted |
| ADM-072 | Zakah foundations registry: registration, verification, status | P0 | Only verified foundations can receive remittances |
| ADM-073 | Nisab value management | P0 | See ZAK-001 |
| ADM-074 | Takaful providers and takaful policies overview | P1 | See section 9.4 |
| ADM-075 | Donations overview and totals | P0 | Date filters |
| ADM-076 | Zakah remittance approvals: assessment number, company, foundation, amount, zakah due, method, payment date, Hijri year, recorded by, status (Pending, Paid awaiting approval, Approved) | P0 | Approval posts confirmation to both sides |

### 12.9 Investments administration (ADM-INV)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ADM-080 | Listings: create, edit, publish, close, cancel; KPIs (total listings, total target, average expected return, types) | P0 | Matches INVST requirements |
| ADM-081 | Applications review queue with filters | P0 | Approve, reject, request information |
| ADM-082 | Compliance sign-off per listing | P0 | See INVST-007 |

### 12.10 Messages, support and settings (ADM-OPS)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| ADM-090 | Broadcast composer and history: title, message, type, audience, schedule, sender | P0 | See NOTIF-005; test messages can be sent to the admin only |
| ADM-091 | Support tickets across tenants: ticket number, subject, company, category, priority, assignee, status, created time | P0 | New tickets are auto-assigned or flagged unassigned; unassigned tickets over four hours old alert the team (all v1 tickets were unassigned) |
| ADM-092 | Ticket detail with conversation, internal notes, attachments, status changes, canned replies | P0 | Tenant is emailed on each public reply |
| ADM-093 | SLA targets by priority (first response, resolution) and a breach report | P1 | Visible on the ticket |
| ADM-094 | Platform settings: company details, email templates, payment provider keys (masked), default trial length, grace period, VAT on subscriptions, security settings | P0 | Secrets are never shown in full after saving |
| ADM-095 | Admin user management: invite, role, deactivate, reset two-factor | P0 | Only Super Admin |
| ADM-096 | Admin audit log with the same rules as AUD requirements | P0 | Separate from tenant logs |

---

## 13. Functional requirements: public website, agents and support

### 13.1 Public website (WEB)

Pages in the live site: Home, About, Pricing, Contact, Collaborate, Functions, Resources, Ethical Finance, Institutions (financial institutions, government programmes, development organisations), Cooperatives, Zakah and Waqf, Partners, Request a Demo, Terms of Use, Privacy Policy, Sign In, Get Started.

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| WEB-001 | All live site pages rebuilt in the new design system, with content managed by an admin (headings, copy, images, FAQs) without a deployment | P0 | Marketing content is editable from the admin console or a connected headless content tool |
| WEB-002 | Pricing page generated from plan data | P0 | Fixes the placeholder price shown for the Growth plan in v1 |
| WEB-003 | Solutions pages with working in-page anchors | P0 | No broken links (v1 had `#undefined` anchors for Budgeting and Tax) |
| WEB-004 | Request a Demo form that creates a lead in the platform and emails the sales team | P0 | Spam protection (rate limit and challenge) |
| WEB-005 | Contact form and partner enquiry form | P0 | Stored and visible in the admin console |
| WEB-006 | Clear financing disclosure on every page that mentions funding | P0 | Same wording as FAP-010 |
| WEB-007 | Search engine basics: titles, descriptions, structured data, sitemap, fast loading | P0 | Passes a standard Lighthouse check at 90 or above for performance, accessibility and SEO |
| WEB-008 | Resources section (articles, guides) | P1 | Simple content type with categories |
| WEB-009 | Cookie notice and analytics consent | P0 | Analytics only after consent |

### 13.2 Support (SUP)

| ID | Requirement | Priority | Acceptance criteria |
|---|---|---|---|
| SUP-001 | Tenant creates a ticket with subject, category (Technical, General, Billing, Feature Request), priority and attachments | P0 | Ticket number is generated and emailed |
| SUP-002 | Tenant sees ticket history and can reply, reopen or close | P0 | Statuses: Open, In progress, Waiting on customer, Resolved, Closed |
| SUP-003 | Help centre with searchable articles inside the app | P1 | Suggests articles while typing a ticket subject |
| SUP-004 | In-app guided tour for first-time users and a checklist for setup | P0 | Completion rate tracked |
| SUP-005 | Live chat | P2 | Not in scope |

---

## 14. Non-functional requirements

| ID | Area | Requirement | Target |
|---|---|---|---|
| NFR-001 | Performance | Page load for core screens (dashboard, invoice list, new invoice) on a mid-range phone over 4G | Under 2.5 seconds for the main content; under 4 seconds worst case |
| NFR-002 | Performance | API response time for standard reads and writes | 95th percentile under 400 ms; 99th under 1 second |
| NFR-003 | Performance | Report generation | Standard reports under 5 seconds for a tenant with 100,000 ledger lines; larger jobs run in the background |
| NFR-004 | Scalability | Tenants and data | Designed for 5,000 tenants and 50 million ledger lines in the first two years without a redesign |
| NFR-005 | Scalability | Concurrency | 500 concurrent users with no degradation; load test at 2 times expected peak |
| NFR-006 | Availability | Uptime for the tenant app and API | 99.5 percent monthly at launch, 99.9 percent as a later target |
| NFR-007 | Availability | Planned maintenance | Announced 48 hours ahead through broadcast; outside 8am to 8pm West Africa Time on weekdays |
| NFR-008 | Reliability | Data backup | Automatic daily backups plus continuous point-in-time recovery for the database; backups tested by restoring every month |
| NFR-009 | Reliability | Disaster recovery | Recovery point objective 15 minutes; recovery time objective 4 hours |
| NFR-010 | Integrity | Ledger | Debits equal credits for every entry and for every tenant, checked nightly; any failure alerts the engineer on duty |
| NFR-011 | Integrity | Concurrency safety | Invoice numbers, stock quantities and payroll runs are safe under simultaneous use; covered by tests |
| NFR-012 | Security | Authentication and session | As in AUTH-004 to AUTH-008 and the TRD security section |
| NFR-013 | Security | Tenant isolation | A user can never read or write another tenant's data; enforced in the application and again in the database; verified by automated tests on every release |
| NFR-014 | Security | Encryption | TLS 1.2 or higher in transit; encryption at rest for databases, files and backups; extra field-level encryption for BVN, TIN, bank account numbers and tokens |
| NFR-015 | Security | Testing | Dependency scanning on every build; an external penetration test before launch with all high findings fixed |
| NFR-016 | Privacy | Compliance with the Nigeria Data Protection Act 2023 | See section 15 |
| NFR-017 | Accessibility | Standard | WCAG 2.1 AA for the tenant app and the public site |
| NFR-018 | Usability | Mobile first | Every P0 screen is usable at 360 px width; tables turn into cards on small screens |
| NFR-019 | Usability | Data entry | Keyboard-friendly forms, autosave of drafts, no loss of work on a dropped connection |
| NFR-020 | Compatibility | Browsers | Latest two versions of Chrome, Edge, Safari and Firefox; Chrome and Safari on mobile |
| NFR-021 | Localisation | Language and format | English now; text kept out of code so Hausa and Arabic can be added; layout supports right-to-left; Naira formatting and West Africa Time; Hijri dates where relevant |
| NFR-022 | Observability | Monitoring | Errors, slow queries, queue backlogs, failed webhooks and ledger checks are monitored with alerts to the engineer on duty |
| NFR-023 | Maintainability | Code quality | Automated tests for business rules; linting and type checking on every commit; documented module boundaries |
| NFR-024 | Maintainability | Configuration | Prices, plans, tax rates, nisab values and statutory tables are data, not code |
| NFR-025 | Portability | Hosting | Runs in containers; no dependence on a single vendor's proprietary database or queue |
| NFR-026 | Data retention | Records | Financial records kept at least seven years; access logs two years; deleted on schedule after tenant closure |
| NFR-027 | Cost | Infrastructure | Monthly infrastructure cost at launch kept within the budget agreed in the TRD |

---

## 15. Compliance, privacy and Shariah governance

> This section states the obligations the product has to respect and how it responds. It is a planning document, not legal advice. Each item should be confirmed with a Nigerian lawyer or compliance officer before launch (open question Q9).

### 15.1 Data protection

| Obligation | How the product responds |
|---|---|
| **Nigeria Data Protection Act 2023** applies to the personal data of staff, customers, donors and beneficiaries held by tenants and by the platform | The platform acts as a **processor** for tenant data and as a **controller** for its own users and tenants. A data processing agreement is part of the terms of use |
| Lawful basis and purpose | Each category of data has a stated purpose in the privacy policy; funding-related sharing is based on explicit consent |
| Data subject rights (access, correction, deletion, portability, objection) | Export and deletion tools (AUTH-018, AUTH-019); a documented process for requests |
| Data protection officer and registration | Client to appoint a data protection officer and confirm registration status with the regulator |
| Data protection impact assessment | Completed before launch because of financial, identity and beneficiary data |
| Breach notification | Incident response runbook with notification to the regulator and affected parties within 72 hours where required |
| Cross-border transfer | Hosting region and sub-processors are listed; transfers rely on a lawful mechanism. Prefer an African region for primary storage |
| Children and vulnerable beneficiaries | Beneficiary data in foundation records is access-restricted and minimised |
| Retention | Section NFR-026; deletion jobs run after retention ends |

### 15.2 Financial and regulatory

| Area | Obligation | Product response |
|---|---|---|
| KYC and anti-money laundering | Verify identity of owners and directors; keep records | BVN and NIN verification through a licensed provider; KYC review; audit trail |
| Payments | Holding or moving customer funds is regulated | Done only through licensed payment partners; the platform does not hold funds |
| Lending and financing | Offering loans is regulated | The platform introduces businesses to licensed institutions and does not lend |
| Securities and investment offers | Public investment offers can be regulated by the securities regulator | Mandatory compliance sign-off on each listing (INVST-007); clear risk disclosure |
| Takaful and pension | Regulated by the insurance and pension regulators | Facilitation only, through licensed providers |
| Tax | VAT, withholding tax, PAYE and company income tax | Configurable rates with effective dates; reports to support filing; the product does not file taxes. The platform states that users remain responsible for their own compliance |
| Company records | Businesses must keep accounting records for a statutory period | Seven-year retention by default |
| Consumer protection and electronic transactions | Clear terms, fair pricing, transparent subscriptions | Pricing shown before payment; cancellation terms; receipts |

### 15.3 Shariah governance

| Item | Approach |
|---|---|
| Advisory | The client names a Shariah advisor or board. They approve the nisab standard, the zakah method, contract templates and the list of default Islamic accounts |
| Configuration over code | Methods and rates are configuration with version history, so a change of opinion does not need a code change |
| Transparency | Each calculation shows the method and the source of figures |
| Purification | Non-compliant income is tracked and kept separate (FUND-013, SHA-002) |
| Disclaimer | The platform supports compliance but does not certify a business as Shariah-compliant unless the client has a formal certification process |

---

## 16. Open questions

These need answers from the client. Until they are answered, the assumptions in section 4 stand.

| # | Question | Why it matters | Default if unanswered |
|---|---|---|---|
| Q1 | Is the project a full rebuild (v2) or additions to the existing code base? | Changes the whole delivery plan and the data migration | Rebuild with data migration (A1) |
| Q2 | What is the commercial arrangement with the distribution partner (Proxynet), and must settlement stay in the product? | Defines BILL, ADM-SET and agent rules | Settlement stays; partner price is stored on each plan |
| Q3 | Which parts are in scope for launch: ERP, Islamic layer, finance marketplace, admin console? | Decides what is P0 | As in section 6 |
| Q4 | Which institutions participate in funding and investments, and how do they want to receive applications (email, portal, API)? | Defines FAP-007 and partner portal | Platform reviewer receives and forwards manually |
| Q5 | What exactly does "payments" mean at launch: collecting subscriptions only, or also virtual accounts and wallets? | Large cost and licensing impact | Subscriptions only; virtual accounts and wallets are P1 |
| Q6 | What permission model do the client and customers expect? | Roles in v1 are empty | Default roles in Appendix 19.2 with custom roles |
| Q7 | How should annual billing, discounts, trials, renewals and expiry work? | Price integrity in v1 is unclear | As in BILL requirements; yearly price stored on the plan |
| Q8 | Are the 16 modules fixed, and how should plans gate them? | Entitlement design | Matrix in section 7.3 |
| Q9 | Which compliance reviews are already done (NDPA registration, SEC, CBN, PenCom, NAICOM, tax adviser)? | Launch readiness | Treated as not done; listed as launch tasks |
| Q10 | Should agents get a self-service portal at launch? | Scope | Admin-managed at launch (ADM-045 is P1) |
| Q11 | Which payment provider should be primary, Paystack or Flutterwave? | Integration order and fees | Paystack first, Flutterwave behind the same adapter |
| Q12 | Who is the Shariah advisor and what is their review process? | Governance and sign-off dates. The M5 zakah acceptance depends on this person | Client names the advisor and agrees a review date at M1 sign-off, not later than the start of M5 |
| Q13 | Can the platform team export v1 data (database export or API), and when? | Migration timeline | Database export provided before M4 |
| Q14 | Which domains, brand assets and hosting accounts will the client provide? | Setup in M1 and M6 | Client provides; the developer does not buy accounts on the client's behalf |
| Q15 | Is the Naira the only currency at launch? | Multi-currency complexity | Yes; multi-currency is a flag on higher plans but ships after launch |
| Q16 | Is there an existing statutory table for payroll the client's customers rely on, and who validates it? | Accuracy of PAY-003 | Accountant reviews before M4 sign-off |
| Q17 | Language: is Hausa required at launch? | Localisation | English only |

---

## 17. Risks and mitigations

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | The scope of v1 is large relative to six milestones | High | High | Strict P0 versus P1 split; change requests priced separately; weekly demo of working software |
| R2 | Payment, KYC or open banking partners change terms, go down or delay approval | Medium | High | Adapter pattern; two providers where possible; start partner onboarding in M1 |
| R3 | Data migration from v1 is messy (duplicates, negative stock, unbalanced history) | High | Medium | Migration scripts with validation reports; migrate tenant by tenant; allow a clean-up window; keep v1 read-only for 30 days |
| R4 | Regulatory issues around investments, financing introductions or data protection | Medium | High | Compliance sign-offs before enabling each feature; feature flags to switch off |
| R5 | Shariah opinions differ between advisors or customers | Medium | Medium | Configuration with version history; show method with each result |
| R6 | Security incident or cross-tenant leak | Low | Very high | Row-level security, automated isolation tests, penetration test, audit log, incident runbook |
| R7 | Ledger bugs damage trust in the numbers | Medium | Very high | Posting engine with property-based tests, nightly integrity checks, immutable entries, reversal-only corrections |
| R8 | Single engineer is a bottleneck or becomes unavailable | Medium | High | Documentation as code, automated tests, simple architecture (modular monolith), handover document in M6 |
| R9 | Low adoption because the product is too heavy for small traders | Medium | High | Quick sale screen, guided setup, sensible defaults, mobile-first design, in-app tour |
| R10 | Performance on low-end phones and slow networks | Medium | Medium | Light pages, server rendering for public pages, pagination, caching, performance budget in CI |
| R11 | Statutory payroll tables are wrong or out of date | Medium | High | Tables are data with effective dates; defaults flagged until reviewed by an accountant |
| R12 | Hosting and third-party costs grow faster than subscription revenue | Medium | Medium | Cost tracking per tenant; storage quotas; background job limits |
| R13 | Trust in the platform's financing role is misunderstood | Medium | Medium | Clear disclosures (FAP-010), no promises of approval |

---

## 18. Lessons from the current product (what v2 must fix)

These come from a read-only walkthrough of the live user and admin dashboards on 31 October 2026.

| # | What was observed in v1 | v2 requirement |
|---|---|---|
| L1 | Roles show 0 permissions; workflows show 0 states and 0 transitions | RBAC-001 to RBAC-007, WF-001 to WF-005 |
| L2 | Stock quantities go negative (including large negative values) | INV-007 blocks negative stock by default |
| L3 | Payroll has duplicate and future-dated runs, most stuck in Draft | PAY-004, PAY-005 |
| L4 | Project statuses in data (Draft, Submitted) do not match the filter list | PRJ-001 one status list |
| L5 | A test project holds a budget of 100 billion naira | PRJ-007 sanity limits |
| L6 | The audit log held a single entry for a whole tenant | AUD-001 to AUD-004 |
| L7 | Integrations (attendance device, POS, virtual bank account) all show Disconnected although advertised | Section 11 with honest P1 labelling; marketing only advertises what is live |
| L8 | Halal Finance tabs (Contracts, Takaful, Funding) show the same default screen | Section 9 defines each tab's content; P1 tabs are hidden until built, not shown empty |
| L9 | Documents page returned nothing; Budgeting is empty | DOC-001 attachments first; Budgeting P1 and hidden until built |
| L10 | Three billing invoices remain Open on an Active plan | BILL-011 |
| L11 | Dashboard says 365 companies, Companies list says 367 | ADM-001 single source of truth |
| L12 | Annual subscribers appear to pay about 90 percent of one month in settlement | BILL-004, ADM-052 |
| L13 | The public Pricing page shows a price of zero for the Growth plan and odd tier labels | BILL-003, WEB-002 |
| L14 | Broken in-page links (Budgeting and Tax anchors) on the website | WEB-003 |
| L15 | Admin sessions expire without warning; some pages then show "API Error: Not authenticated" | AUTH-008 with warning and clean redirect |
| L16 | All support tickets are unassigned | ADM-091 auto-assignment and alerting |
| L17 | KYC Decline is available on already verified rows | ADM-022 |
| L18 | Financials, Linked Accounts and Vendors pages load every tenant into one dropdown | ADM-010, ADM-060 type-ahead search |
| L19 | Chart of accounts uses unrelated codes (for example 9098 for transport, 0020 for a bank) | ACC-001 consistent numbering |
| L20 | Duplicate customers and phone numbers stored as scientific notation | ACC-024, CRM-007 |
| L21 | Admin console has cross-tenant customer and vendor data with no visible access controls | ADM-064, RBAC-009 |
| L22 | A customer asked for Islamic accounting to be in all plans | Matrix in section 7.3 includes it on every plan |

---

## 19. Appendices

### 19.1 Glossary

| Term | Meaning |
|---|---|
| Tenant | One registered business or organisation using the platform |
| MSME | Micro, small and medium enterprise |
| Ledger | The double-entry record of all financial transactions |
| Journal entry | A balanced set of debits and credits |
| Control account | A ledger account that summarises a sub-ledger (for example Accounts Receivable) |
| Hawl | The lunar year that must pass before zakah is due |
| Nisab | The minimum wealth threshold above which zakah is due |
| Zakah | Obligatory almsgiving, normally 2.5 percent of qualifying wealth |
| Waqf | An endowment: capital is preserved and its benefit is given to a stated cause |
| Sadaqah | Voluntary charity |
| Qard hasan | A benevolent loan repaid without any profit |
| Murabaha | A sale at cost plus a disclosed markup |
| Ijarah | A lease |
| Musharakah | A partnership with shared capital, profit and loss |
| Mudarabah | A partnership where one side provides capital and the other provides work |
| Salam | An advance-payment sale for later delivery of a described commodity |
| Istisna' | A contract to manufacture or build to specification |
| Takaful | Cooperative, Shariah-compliant insurance |
| Purification | Giving away income that is not Shariah-compliant, without expecting reward |
| KYC | Know your customer: verification of identity and business |
| BVN / NIN | Bank Verification Number / National Identification Number |
| RBAC | Role-based access control |
| NDPA | Nigeria Data Protection Act 2023 |

### 19.2 Default role permission matrix

Legend: **V** view, **C** create and edit, **A** approve, **X** export, **D** delete (only where the record has no postings). "None" means no access.

| Area | Owner | Admin | Accountant | HR Officer | Payroll Officer | Store Officer | Sales | Project Manager | Foundation Admin | Read-only |
|---|---|---|---|---|---|---|---|---|---|---|
| Dashboard | V | V | V | V | V | V | V | V | V | V |
| Accounting: sales | VCAXD | VCAX | VCAX | None | None | V | VC | V | V | V |
| Accounting: purchases and payments | VCAXD | VCAX | VCAX | None | None | V | None | VC | V | V |
| Journals and period close | VCAX | VC | VCAX | None | None | None | None | None | None | V |
| Inventory | VCAXD | VCAX | VX | None | None | VCAX | V | V | None | V |
| HR | VCAXD | VCAX | None | VCAX | V | None | None | None | None | V |
| Payroll | VCAX | VCX | V | V | VCAX | None | None | None | None | V |
| CRM | VCAXD | VCAX | V | None | None | None | VCX | V | None | V |
| Fixed assets | VCAXD | VCAX | VCAX | None | None | V | None | V | None | V |
| Projects | VCAXD | VCAX | V | None | None | None | None | VCAX | None | V |
| Halal finance | VCAX | VCX | VCX | None | None | None | None | None | VCAXD | V |
| Funding and investments | VCAX | VCX | VC | None | None | None | None | None | VC | V |
| Reports | VX | VX | VX | VX | VX | VX | VX | VX | VX | VX |
| Settings and branches | VC | VC | None | None | None | None | None | None | None | None |
| Users and roles | VCAD | VC | None | None | None | None | None | None | None | None |
| Billing | VCA | V | None | None | None | None | None | None | None | None |
| Audit log | VX | VX | None | None | None | None | None | None | None | None |

### 19.3 Standard report catalogue (P0 unless stated)

| Module | Reports |
|---|---|
| Accounting | Trial balance; profit and loss; balance sheet; cash flow; general ledger; day book; cash book; bank book; bank reconciliation; receivables ageing; payables ageing; customer statement; supplier statement; VAT summary; sales by customer; sales by item; purchases by supplier; expenses by category |
| Inventory | Stock balance; stock ledger; stock movement; stock valuation; low stock; item profitability |
| HR | Headcount by department; leave balances; leave taken; attendance summary; appraisal summary (P1 turnover) |
| Payroll | Payroll register; payslip batch; department cost; PAYE schedule; pension schedule; year-to-date earnings |
| CRM | Leads by stage; leads by source; conversion rate (P1); contact list |
| Fixed assets | Asset register; depreciation schedule; net book value; disposals |
| Projects | Project profitability; budget versus actual; cost by category |
| Halal finance | Zakah assessment; zakah history; fund movement; restricted versus unrestricted funds; donors; beneficiaries; disbursements; purification balance; waqf asset income |
| Funding | Application status; readiness score history |
| Platform (admin) | Subscriptions and revenue; settlement; agent commissions; KYC turnaround; tickets by status and age; tenant growth |

### 19.4 Status values (single source of truth)

| Record | Statuses |
|---|---|
| Sales invoice | Draft, Submitted, Partially paid, Paid, Overdue, Cancelled |
| Purchase invoice | Draft, Submitted, Partially paid, Paid, Overdue, Cancelled |
| Requisition | Draft, Submitted, Pending approval, Approved, Rejected, Paid |
| Payroll run | Draft, Calculated, Pending approval, Approved, Paid, Cancelled |
| Leave request | Draft, Pending, Approved, Rejected, Cancelled |
| Project | Planning, Active, On hold, Completed, Cancelled |
| Asset | Active, Under maintenance, Disposed, Written off |
| KYC | Not submitted, Pending, Under review, Verified, Rejected |
| Subscription | Trialing, Active, Past due, Expired, Cancelled, No plan |
| Billing invoice | Open, Paid, Void |
| Funding application | Draft, Submitted, Under review, More information needed, Approved, Rejected, Withdrawn |
| Investment listing | Draft, Open, Closed, Fully subscribed, Cancelled |
| Investment application | Submitted, Under review, Approved, Rejected, Withdrawn |
| Support ticket | Open, In progress, Waiting on customer, Resolved, Closed |
| Zakah assessment | Draft, Approved, Partly paid, Paid |
| Zakah remittance | Pending, Paid awaiting approval, Approved |
| Commission | Accrued, Approved, Paid, Reversed |
| Payout request | Requested, Approved, Paid, Rejected |
| Vendor visibility | Pending, Approved, Declined |

### 19.5 Sign-off

| Role | Name | Decision | Date |
|---|---|---|---|
| Client representative | | | |
| Shariah advisor | | | |
| Developer | Yusuf Abdullahi Temidayo | | |

### 19.6 Change log

| Version | Date | Change |
|---|---|---|
| 1.0 | 5 November 2026 | First full draft for review |
| 1.1 | 7 November 2026 | Aligned with the Milestone Plan: appraisals (HR-009) moved to P1; low stock alerts (INV-011) to P0; Paystack is the only launch provider, Flutterwave P1 (BILL-005, PAYM-001); upgrade and downgrade use full-period rules, day-by-day proration added as P1 (BILL-010, BILL-010a); note added that Documents, Budgeting and QHSE plan rows take effect when those modules ship; Q12 sign-off timing clarified |

