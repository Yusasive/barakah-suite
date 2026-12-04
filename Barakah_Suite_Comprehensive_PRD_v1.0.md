# Barakah Suite

## Comprehensive Product Requirements Document (PRD)

### User Business Dashboard and Mtech Platform Administration Dashboard

**Document type:** Product Requirements Document  
**Version:** 1.0  
**Prepared:** 4 December 2026  
**Product:** Barakah Suite  
**Companion administration portal:** Mtech Admin (`mtech.casdnet.com`)  
**Status:** Build specification based on observed product behaviour, with explicitly labelled assumptions and implementation recommendations.

---

# 1. Purpose and use of this document

This PRD defines the functional, data, workflow, interface, security, and operational requirements for rebuilding Barakah Suite as a close functional replication of the observed platform. It covers both:

1. **Tenant-facing business application** — the application used by a company to run its accounting, HR, payroll, inventory, procurement, CRM, projects, documents, budgeting, QHSE, Halal Finance, investments, reporting, settings, billing, and support operations.
2. **Mtech platform administration application** — the internal administration portal used to manage tenant companies, agents, subscriptions, KYC, platform financials, settlements, linked accounts, vendors, customers, Halal Finance, Zakah remittances, investments, support, broadcast messages, roles, permissions, and administrator profiles.

The goal is not merely to reproduce page layouts. The implementation should reproduce the observable information architecture, navigation, major records, table structures, filters, status models, actions, and cross-module relationships while providing reliable, secure and testable underlying behaviour.

## 1.1 Evidence labels

To avoid treating an inference as an observed fact, requirements use these labels:

- **[OBSERVED]** — directly visible during read-only inspection of the live application.
- **[INFERRED]** — strongly implied by visible navigation, fields, statuses or related pages, but the complete workflow was not confirmed.
- **[PROPOSED]** — recommended behaviour needed to make the replica complete, safe, maintainable or production-ready.
- **[VERIFY]** — requires further inspection or confirmation from the product owner before implementation is considered an exact match.

The user-facing app was inspected at `https://barakahsuite.com/dashboard`. The administration portal was inspected at `https://mtech.casdnet.com/dashboard`. The Mtech portal inspection was read-only. No production records or settings were changed.

## 1.2 Important implementation principle

Build the product as a **multi-tenant SaaS platform with a separate platform-administration surface**. Tenant users must only access the data and features belonging to their own company, subject to tenant roles and permissions. Mtech administrators must have platform-level permissions that are distinct from tenant permissions.

Do not use a single unrestricted administrator role as a shortcut. Do not expose cross-tenant records through tenant APIs, search, exports, background jobs, or direct object identifiers.

---

# 2. Product overview

## 2.1 Product vision

Barakah Suite provides an integrated operational and financial management environment for organisations. It combines business administration and enterprise workflows in one tenant workspace, while Mtech provides central oversight of the SaaS platform and its tenant ecosystem.

## 2.2 Product objectives

1. Provide a single business workspace for core operational functions.
2. Reduce duplicate data entry through shared customers, suppliers, employees, items, accounts, projects and documents.
3. Support accounting and financial visibility across sales, purchases, payments, journals, budgets and reports.
4. Support employee lifecycle, attendance, leave, recruitment and payroll processes.
5. Support inventory, procurement, waybills and fixed-asset management.
6. Provide dedicated workflows for QHSE and Halal Finance.
7. Support subscription-based access and platform billing.
8. Provide Mtech with centralised tenant, plan, KYC, settlement, support, agent and permission management.
9. Maintain traceable approvals, audit logs and reliable status transitions.
10. Provide secure tenant isolation and role-based access across both applications.

## 2.3 Product surfaces

| Surface                          | Primary users                                                                      | Purpose                                                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Barakah Suite tenant application | Company owners, finance, HR, operations, procurement, project and compliance staff | Run a company's business operations                                                                     |
| Mtech admin portal               | Mtech super administrators and operational teams                                   | Operate and govern the SaaS platform                                                                    |
| Shared platform services         | Both surfaces                                                                      | Authentication, tenant registry, subscription entitlement, notifications, files, audit and integrations |

## 2.4 Key terms

- **Tenant/company:** An organisation registered on Barakah Suite.
- **Tenant user:** A user who belongs to one tenant company.
- **Platform administrator:** An Mtech staff member with platform-level access.
- **Plan/tier:** A subscription package that determines tenant entitlement, limits and pricing.
- **Entitlement:** A permission or quota granted by the tenant's current subscription.
- **KYC:** Know Your Customer / company verification process.
- **ProxyPay/ProxyNet:** Payment or service-cost references visible in the Mtech settlement area. Exact provider and integration behaviour must be confirmed.
- **Halal Finance:** Tenant and platform functions related to finance applications, Zakah, Takaful, donations and investment-related services.
- **Waybill:** A document/record associated with movement or delivery of goods; exact tenant workflow requires further verification.

---

# 3. Users, roles and permissions

## 3.1 Tenant personas

| Persona                      | Main needs                                                                              | Typical access                                       |
| ---------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Company owner / director     | Company overview, financial performance, staff, subscriptions, approvals                | Dashboard, reports, settings and authorised modules  |
| Finance manager / accountant | Chart of accounts, invoices, payments, journals, tax, statements, budgets               | Accounting, Budgeting, Reports, selected procurement |
| HR manager                   | Employee records, departments, designations, leave, attendance, recruitment, appraisals | HR                                                   |
| Payroll officer              | Salary structures, payroll preparation and payroll records                              | Payroll, limited HR and accounting                   |
| Inventory/warehouse officer  | Items, stock, warehouses, stock entries, balances, waybills                             | Inventory, procurement and relevant accounting       |
| Procurement officer          | Requisitions, RFQs, purchase orders, receipts, contracts, evaluations and bidding       | Procurement                                          |
| Sales/CRM officer            | Leads, customers, sales invoices and follow-up activity                                 | CRM, Accounting and relevant reports                 |
| Project manager              | Project records, tasks, documents, budgets and project progress                         | Projects, Documents, Budgeting                       |
| QHSE/compliance officer      | Incidents, audits, compliance actions and evidence                                      | QHSE, Documents                                      |
| Halal Finance officer        | Zakah, Takaful, donations, funding and compliance records                               | Halal Finance                                        |
| Read-only/auditor            | Review business records without changing them                                           | Explicitly granted read permissions                  |

## 3.2 Mtech personas

The observed role list on the Mtech Permissions page includes:

- Super admin
- Accountant
- Admin
- Implementation Officer
- Customer Service
- Finance Specialist
- Marketing Manager
- Affiliate Manager

The portal showed active and inactive states for several roles. **[OBSERVED]**

| Persona                | Responsibilities                                        |
| ---------------------- | ------------------------------------------------------- |
| Super admin            | Full platform governance, role and permission oversight |
| Admin                  | General platform operations within assigned permissions |
| Accountant             | Platform financial reporting and reconciliation         |
| Finance Specialist     | Settlement, payment and finance operations              |
| Implementation Officer | Tenant onboarding and implementation support            |
| Customer Service       | Support-ticket and customer assistance                  |
| Marketing Manager      | Broadcasts, plans and marketing-related activity        |
| Affiliate Manager      | Agent, commission and payout operations                 |

## 3.3 Permission model

### Tenant permission model [PROPOSED]

Implement tenant roles and granular permissions. At minimum support:

- Module-level view/create/update/delete permissions.
- Record-level ownership or department restrictions where appropriate.
- Approval permissions separated from create/edit permissions.
- Export and download permissions.
- Settings and user-administration permissions.
- Read-only access.
- Optional data-scope constraints, such as own records, department records or all company records.

### Mtech permission model [OBSERVED + PROPOSED]

The Mtech portal exposes permission keys including:

`updatePlans`, `viewPlans`, `createCompany`, `viewCompany`, `viewKyc`, `viewMessage`, `updateTicket`, `viewTicket`, `viewFinancials`, `viewSettlement`, `viewLinkedAccounts`, `createVendors`, `viewVendors`, `createCustomers`, `viewCustomers`, `viewAccount`, `updateFinance`, `viewFinance`, `createInvestments`, `viewInvestments`, `canManageAgent`, `viewAgent`, `createAdmin`, `createPermission`, and `viewPermission`.

Implement a permission registry rather than hard-coding access checks in page components. Each action must be checked on the server, not only hidden in the interface.

### Permission rules

1. Deny access by default.
2. A user can only exercise a permission assigned to their role or directly granted by an authorised administrator.
3. Super Admin protection must prevent accidental removal or deletion of the final super administrator.
4. Permission changes must be audited.
5. API endpoints, exports, background jobs and file downloads must enforce the same policy as the UI.
6. Mtech permissions and tenant permissions must be separate namespaces.
7. Do not rely on obscured navigation as a security boundary.

---

# 4. Information architecture and navigation

## 4.1 Tenant application navigation

The following tenant modules and menu areas were observed:

1. Dashboard
2. Accounting
3. HR
4. Payroll
5. Inventory
6. CRM
7. Fixed Asset
8. Projects
9. Documents
10. Budgeting
11. QHSE
12. Halal Finance
13. Investments
14. Reports
15. Settings
16. Billing
17. Support
18. Procurement group:

- Requisitions
- RFQs
- Purchase Orders
- Goods Receipts
- Contracts
- Evaluations
- Bidding

The precise menu nesting and whether Procurement is a top-level group or surfaced under Accounting should be confirmed against the live navigation. The above is the functional module inventory.

## 4.2 Mtech administration navigation

Observed navigation groups:

**Overview**

- Dashboard — `/dashboard`
- Agents — `/agents`
- Companies — `/companies`
- KYC — `/kyc`
- Plans — `/plans`
- Messages — `/message`
- Support Tickets — `/tickets/`

**Accounting**

- Financials — `/sales`
- Settlement — `/proxypay`
- Linked Accounts — `/linked-accounts`
- Vendors — `/vendors`
- Customers — `/customers`

**Funding**

- Halal Finance — `/halal-finance`
- Zakah Remittances — `/zakah-remittances`
- Investments — `/investments`

**System**

- Permissions — `/permissions`
- Profile — `/profile`
- Settings — observed navigation group, but `/settings` returned 404 during inspection.
- Logout — `/logout`

---

# 5. Shared platform architecture requirements

## 5.1 Recommended high-level architecture

Use a modular monolith or a clearly bounded service architecture initially. Avoid premature microservice complexity. Keep business domains separated in code and database schemas/modules so they can be extracted later if scale requires it.

Core logical components:

1. Identity and authentication
2. Tenant registry and tenant membership
3. Subscription plans and entitlements
4. Accounting and financial ledger
5. HR and payroll
6. Inventory and procurement
7. CRM and customer/supplier directory
8. Projects and documents
9. Budgeting and reporting
10. QHSE
11. Halal Finance and investments
12. Notifications and messaging
13. Support
14. Platform administration
15. Audit and compliance
16. File/document storage
17. Integration adapters

## 5.2 Multi-tenancy

**[PROPOSED — critical]**

- Every tenant-owned record must include a `tenant_id`.
- Every tenant API request must derive tenant context from the authenticated session and authorised membership, not trust a tenant ID supplied by the client.
- Queries must apply tenant scoping at repository/service level.
- Unique constraints must include tenant scope where values are only unique inside a company.
- File storage paths and signed download URLs must enforce tenant ownership.
- Search indexes, caches, exports, scheduled reports and background jobs must be tenant-aware.
- Platform administrators may access cross-tenant data only when the relevant Mtech permission allows it, and such access must be audited.
- Tenant data must never be exposed to another tenant through predictable IDs or unscoped joins.

## 5.3 Authentication and sessions

**[PROPOSED]**

- Secure login with email/username and password.
- Password hashing using a modern password hashing algorithm.
- Optional multi-factor authentication, mandatory for privileged Mtech accounts.
- Password reset using short-lived, single-use tokens.
- Session expiry, refresh and revocation.
- Logout from current session and option to revoke other sessions.
- Rate limiting and temporary lockout or challenge after repeated failed login attempts.
- Email verification where required.
- Secure cookie settings: HttpOnly, Secure, appropriate SameSite policy.
- Protect against CSRF, XSS, SQL injection, session fixation and brute-force attempts.
- Record authentication events and suspicious activity.

## 5.4 Subscription entitlements

- A tenant's plan determines module access, user limits and other quotas.
- Entitlements must be evaluated server-side for every protected operation.
- Plan changes must not silently delete tenant data.
- Expired or unpaid subscriptions must follow a configurable grace-period and read-only/blocked-access policy.
- Mtech must be able to view tenant plan, status, renewal/expiry information and permitted plan details.
- Tenant Billing must show its current plan and billing history.
- Plan pricing must support separate Mtech and provider/service-cost fields because these were visible in the Plans and Settlement pages.
- Exact billing gateway, proration and renewal rules are **[VERIFY]**.

## 5.5 Shared UI conventions

**[PROPOSED]**

- Consistent page header with title, description and primary action.
- Breadcrumbs for nested pages.
- Responsive sidebar navigation.
- Search, filters, sorting and pagination on record lists.
- Clear loading, empty, error and permission-denied states.
- Confirm destructive or irreversible actions.
- Toast or inline feedback after successful/failed actions.
- Accessible labels, keyboard navigation, focus states and contrast.
- Date, currency and number formatting must be consistent.
- Default currency appears to be Nigerian naira in inspected dashboard data; support currency configuration rather than hard-coding NGN globally.
- Use timezone-aware timestamps and store canonical timestamps in UTC.

---

# 6. Tenant application — functional requirements

## 6.1 Dashboard

**Observed elements [OBSERVED]:**

- Financial KPIs.
- Period filters.
- Recent sales invoices.
- Compliance status.
- HR/payroll summaries.
- Module activity.
- Quick actions.
- Recent activity.
- Global search.
- Notifications.

**Quick actions observed:**

- New Waybill
- Record Payment
- Stock Entries
- Purchase Orders
- Requisitions
- New Employee
- Sales Invoices

### Requirements

| ID           | Requirement                                                                          | Priority |
| ------------ | ------------------------------------------------------------------------------------ | -------- |
| TEN-DASH-001 | Show an overview dashboard after successful tenant login.                            | Must     |
| TEN-DASH-002 | Display financial summary cards based on authorised tenant data.                     | Must     |
| TEN-DASH-003 | Provide a period/date filter and refresh dashboard metrics when changed.             | Must     |
| TEN-DASH-004 | Show recent sales invoices with useful status and amount details.                    | Should   |
| TEN-DASH-005 | Show HR/payroll and compliance summaries when enabled by plan and permission.        | Should   |
| TEN-DASH-006 | Show recent module activity and recent activity feed.                                | Should   |
| TEN-DASH-007 | Provide global search over permitted tenant records.                                 | Should   |
| TEN-DASH-008 | Show notification count and notification list.                                       | Should   |
| TEN-DASH-009 | Provide quick actions for the observed actions, subject to permission.               | Must     |
| TEN-DASH-010 | Each KPI must navigate to its underlying list/report when clicked, where applicable. | Should   |

**[VERIFY]** Exact KPI names, formulae, default date range, dashboard personalisation and refresh behaviour.

## 6.2 Accounting

**Observed tabs [OBSERVED]:**

1. Chart of Accounts
2. Fiscal Years
3. Customers
4. Suppliers
5. Sales Invoices
6. Quick Sales
7. POS Transactions
8. Purchase Invoices
9. Payments
10. Requisitions
11. Journal Entries
12. Tax
13. Financial Statements
14. Suppliers Bank
15. Waybills

### 6.2.1 Chart of Accounts

Observed as a major inspected page.

**Requirements**

- List accounts in a searchable, sortable hierarchy or table.
- Support account code, account name, account type/category, parent account, opening balance and status as applicable.
- Create and edit accounts subject to permissions.
- Prevent deletion of accounts referenced by posted transactions; allow deactivation where safe.
- Support parent-child account hierarchy.
- Validate unique account code within tenant.
- Maintain audit history for account changes.
- Ensure account types support financial statement classification.

**[VERIFY]** Exact visible columns, account type values, account numbering rules, opening-balance workflow and whether system accounts are protected.

### 6.2.2 Fiscal years

- List financial years and their start/end dates.
- Support opening and closing fiscal years.
- Prevent overlapping fiscal years unless explicitly supported.
- Prevent posting into a closed period except via authorised adjustment workflow.
- Show open/closed status and audit closing events.

### 6.2.3 Customers and suppliers

- Shared tenant directory of customers and suppliers.
- Store legal/display name, contact details, address, category, tax identifiers and status.
- Link customer/supplier to invoices, payments, procurement and CRM.
- Support search, filters, pagination, export where authorised.
- Support active/inactive state.
- Avoid duplicate records using tenant-scoped validation and possible duplicate warnings.

### 6.2.4 Sales invoices

- Create draft sales invoices for a customer.
- Include invoice number, issue date, due date, currency, line items, quantities, unit prices, tax, discounts, subtotal, total, amount paid and balance.
- Support draft, submitted/issued, partially paid, paid, overdue and cancelled states where appropriate.
- Allow invoice preview, print and PDF export.
- Record payments against invoices.
- Prevent overpayment unless configured as customer credit.
- Calculate overdue status from due date and outstanding balance.
- Link invoices to accounting ledger entries.

### 6.2.5 Quick Sales and POS transactions

- Provide a streamlined sales entry flow.
- Select customer or walk-in customer where permitted.
- Add items, quantities, discounts, tax and payment method.
- Update inventory when the sale is confirmed, subject to stock policy.
- Record transaction and receipt.
- POS transaction list must support filtering and detail view.
- **[VERIFY]** Offline POS, receipt printer, cash drawer, multiple tender types and refund workflows.

### 6.2.6 Purchase invoices

- Record supplier invoices and invoice lines.
- Link to purchase orders and goods receipts when available.
- Track issue date, due date, taxes, totals, paid amount and outstanding amount.
- Support draft, submitted, partially paid, paid, overdue and cancelled states.
- Link payments and ledger postings.

### 6.2.7 Payments

- Record incoming and outgoing payments.
- Capture payment date, amount, currency, method, reference, account, counterparty and allocations.
- Support allocation to one or more invoices where allowed.
- Maintain payment receipt/voucher.
- Prevent duplicate references where reference uniqueness is required.
- Support reversal through controlled reversal entries rather than destructive deletion of posted payments.

### 6.2.8 Journal entries

- Create balanced journal entries with debit and credit lines.
- Require total debits to equal total credits before posting.
- Include date, reference, narration, accounts and attachments.
- Support draft, submitted, approved/posted and reversed states if approval is enabled.
- Closed fiscal periods must block posting.
- Posted journals must be immutable except through reversal/correction workflows.

### 6.2.9 Tax

- Maintain tax rates and tax types.
- Apply tax to invoice lines or invoices according to configuration.
- Provide tax summaries and reportable periods.
- **[VERIFY]** Nigerian tax rules, withholding tax, VAT handling, filing integrations and exact tax configuration.

### 6.2.10 Financial statements

- Generate trial balance, profit and loss/income statement, balance sheet and cash flow statement as applicable.
- Allow date/period selection.
- Provide drill-down from report lines to ledger entries.
- Support export/print.
- Ensure reports reconcile to posted ledger data.

### 6.2.11 Suppliers Bank

- Store supplier bank details with strict permission restrictions.
- Mask account numbers in ordinary list views.
- Record bank name, account name, account number, verification state and preferred account where applicable.
- Audit access and changes to bank details.
- Encrypt sensitive fields at rest where feasible.

### 6.2.12 Waybills

- Create and manage waybill records for goods movement.
- Link waybill to customer/order/invoice or stock transfer where relevant.
- Capture reference, origin, destination, carrier/driver, dispatch date, expected/actual delivery and status.
- Attach supporting documents.
- **[VERIFY]** Exact waybill fields, statuses, transport and delivery confirmation workflow.

## 6.3 HR

**Observed tabs [OBSERVED]:**

- Employees
- Departments
- Designations
- Leave Types
- Leave Requests
- Appraisals
- Attendance
- Recruitment & ATS

### Requirements

**Employees**

- Employee directory with search, filters, pagination and detail view.
- Capture employee number, full name, contact information, department, designation, employment type, employment status, joining date and relevant HR profile data.
- Support employee onboarding, editing, status changes and document attachments.
- Restrict sensitive employee data to authorised roles.
- Link employee records to payroll, attendance, leave, appraisals and recruitment conversion.

**Departments**

- Create and manage departments.
- Support department name, code, description, manager and status.
- Prevent deletion when employees or other records depend on a department; allow archive/deactivation.

**Designations**

- Manage job titles/designations and descriptions.
- Link employees and optionally departments to designations.

**Leave Types**

- Configure leave type name, description, entitlement/days, paid/unpaid status and eligibility as applicable.
- Validate leave policy values.
- **[VERIFY]** Carry-over, accrual, probation and country-specific policy rules.

**Leave Requests**

- Employee or HR submits a leave request with type, start/end dates, reason and supporting file.
- Calculate requested working days according to company calendar and leave rules.
- Support pending, approved, rejected and cancelled states **[INFERRED]**.
- Notify approver and requester.
- Prevent overlapping approved leave requests.
- Record approver, decision date and comments.

**Appraisals**

- Maintain appraisal cycles and employee appraisal records.
- Capture reviewer, review period, goals/criteria, ratings, comments and outcome.
- Restrict visibility to authorised roles.
- **[VERIFY]** Exact appraisal template and scoring model.

**Attendance**

- Record attendance events or daily attendance.
- Capture employee, date, check-in, check-out, status and source.
- Support attendance summary and filtering by employee, department and date.
- **[VERIFY]** Biometric, geolocation, shift and timesheet integrations.

**Recruitment & ATS**

- Manage vacancies, candidates, applications, interview stages and hiring decisions.
- Candidate statuses should be configurable.
- Support CV/document attachments and conversion to employee record.
- **[VERIFY]** Exact observed tabs and recruitment pipeline.

## 6.4 Payroll

**Observed:** Salary Structures was confirmed. Other payroll tabs/workflows were not fully verified.

### Requirements [INFERRED/PROPOSED]

- Manage salary structures with name, components, frequency, effective dates and status.
- Support earnings and deductions as configurable components.
- Assign salary structure to employee.
- Generate payroll for a selected period.
- Calculate gross pay, deductions, net pay and employer contributions where configured.
- Support payroll review and approval before finalisation.
- Generate payslips and payroll summary.
- Record payroll payment and corresponding accounting entries.
- Prevent duplicate payroll runs for the same employee and period unless a controlled adjustment is created.
- Keep historical salary structures and effective dates.
- Restrict access to salary and bank information.
- Provide payroll run statuses such as Draft, Calculated, Pending Approval, Approved, Paid and Cancelled **[PROPOSED; VERIFY]**.

**[VERIFY]** Exact payroll tabs, tax/pension rules, payment integrations, payroll calendar and approval roles.

## 6.5 Inventory

**Observed tabs [OBSERVED]:**

- Item Groups
- Units of Measure
- Warehouses
- Stock Entries
- Stock Balance
- Waybills

### Requirements

**Items and item groups**

- Maintain item/product/service catalogue.
- Capture item code/SKU, name, group, description, unit, purchase price, selling price, tax and active state as applicable.
- Support item groups and nested categories where needed.
- Validate tenant-scoped unique SKU.

**Units of Measure**

- Maintain unit names, symbols and conversion factors where supported.
- Prevent incompatible unit conversions.

**Warehouses**

- Create warehouse/location records with name, code, address and status.
- Support stock balances per warehouse.

**Stock Entries**

- Record stock receipt, issue, transfer, adjustment and opening stock where supported.
- Capture item, quantity, unit, source/destination warehouse, date, reference and reason.
- Require approval for adjustments where configured.
- Prevent negative stock unless tenant policy explicitly permits it.
- Update stock ledger and balances atomically.

**Stock Balance**

- Display available, reserved and on-hand quantities by item and warehouse.
- Provide date or warehouse filters where supported.
- Drill down to stock movement history.

**Waybills**

- Link stock dispatch/movement to waybill records.
- Keep inventory and logistics records consistent.

**[VERIFY]** Batch/serial tracking, expiry dates, reorder levels, valuation method (FIFO/weighted average), stock reservation and transfer approvals.

## 6.6 CRM

**Observed tabs [OBSERVED]:**

- Lead Sources
- Leads

### Requirements

- Maintain configurable lead sources.
- Create, assign and track leads.
- Capture lead name/company, contact details, source, owner, status, value and notes.
- Support lead conversion to customer/contact and optionally opportunity.
- Provide search, filters and activity history.
- **[VERIFY]** Pipeline stages, reminders, email/WhatsApp integrations and opportunity management.

## 6.7 Fixed Asset

**Observed tabs [OBSERVED]:**

- Categories
- Assets
- Depreciation

### Requirements

- Maintain asset categories and depreciation defaults.
- Create assets with asset code, name, category, acquisition date, cost, residual value, useful life, location, custodian and status.
- Support depreciation schedules and calculations.
- Prevent duplicate depreciation postings for a period.
- Record asset disposal, transfer and impairment where supported.
- Link asset acquisition to purchase invoice/accounting.
- Provide asset register and depreciation reports.

**[VERIFY]** Depreciation methods, approval workflows, asset tagging and disposal accounting.

## 6.8 Projects

**Observed:** Projects overview was visited, but detailed workflows and fields were not fully inspected.

### Requirements [INFERRED/PROPOSED]

- Create projects with project code, name, description, customer, manager, start/end dates, budget, status and team.
- Support project milestones and tasks.
- Track progress, deadlines, owners and dependencies.
- Link project expenses, budgets, documents and relevant invoices.
- Provide project overview, task list, status and progress reporting.
- Support project archive/closure.
- **[VERIFY]** Exact project tabs, task management, time tracking, billing and resource planning.

## 6.9 Documents

**Observed:** Documents overview was visited; detailed workflows were not fully inspected.

### Requirements [INFERRED/PROPOSED]

- Upload and organise documents in tenant-owned folders/categories.
- Capture title, file name, file type, size, owner, upload date, category, tags and related record.
- Support preview/download subject to permission.
- Support version history or replacement history.
- Link documents to employees, invoices, projects, assets, procurement, QHSE and finance applications.
- Enforce file size/type limits and malware scanning.
- Store files privately and issue short-lived signed access URLs.
- **[VERIFY]** Folder hierarchy, document approval, e-signature, versioning and retention policies.

## 6.10 Budgeting

**Observed tabs [OBSERVED]:**

- Summary
- Budgets
- Periods

Observed summary included a period filter, refresh action, Departmental Budget and Actual Expenditure.

### Requirements

- Create budget periods with start/end dates and status.
- Create budgets by department and account/category.
- Capture approved budget amount and optional revisions.
- Compare budget against actual expenditure.
- Display variance amount and percentage.
- Support filters by period and department.
- Restrict budget approval and revision to authorised roles.
- Preserve budget version history.
- Define actual expenditure consistently from posted accounting entries.
- **[VERIFY]** Budget workflow, approval stages, carry-forward and forecast functionality.

## 6.11 QHSE

**Observed tabs [OBSERVED]:**

- Incidents
- Audits

### Requirements [INFERRED/PROPOSED]

**Incidents**

- Record incident type, date/time, location, description, severity, reporter, people involved, attachments and status.
- Support investigation, corrective/preventive action, owner and due date.
- Track closure and evidence.
- Restrict sensitive incident details.

**Audits**

- Create audit plans and audit records.
- Capture audit scope, criteria, auditor, date, findings, non-conformities, actions and closure.
- Link evidence documents.
- Support status and overdue tracking.

**[VERIFY]** Exact QHSE standards, incident categories, audit templates, risk matrices and regulatory reporting.

## 6.12 Halal Finance

**Observed tenant tabs [OBSERVED]:**

- Compliance
- Zakah
- Contracts
- Takaful
- Donations
- Funding

Observed Zakah page included:

- Business Zakat
- Zakat Due
- Zakat Payment History
- Calculator
- Total Zakat Outstanding

### Requirements

**Compliance**

- Maintain relevant compliance records, evidence, review dates and status.
- Provide traceable compliance checks.
- **[VERIFY]** Exact compliance framework and reviewer roles.

**Zakah**

- Provide a Zakah calculator with configurable inputs and clearly stated calculation basis.
- Display business Zakah assessment, Zakah due, payment history and outstanding total.
- Store assessment period/Hijri year where relevant.
- Record payments and link remittances to Mtech/platform foundation records where applicable.
- Preserve calculation inputs, rates, calculation version and result for audit.
- Avoid representing a calculation as religious/legal advice; show the configured methodology.

**Contracts**

- Store Halal Finance contracts, parties, amount, dates, terms and supporting documents.
- Track review/approval status.

**Takaful**

- Maintain Takaful records/products or participation records as applicable.
- **[VERIFY]** Exact policy and provider workflows.

**Donations**

- Record donor, amount, date, fund/purpose, payment reference and receipt.
- Support donation summaries and donor history.
- Apply privacy controls to donor details.

**Funding**

- Support funding applications/records with purpose, amount, supporting documents, review and decision status.
- Link to Mtech Halal Finance applications where the business process requires central review.

## 6.13 Investments

**Observed:** Investments overview visited. Detailed tenant-side fields and workflows were not fully verified.

### Requirements [INFERRED/PROPOSED]

- Display investment opportunities or tenant investment records according to product scope.
- Capture title, description, type, issuer, sector, geography, minimum investment, target amount, expected return, risk, currency, dates and status where applicable.
- Support application/subscription records.
- Show terms and disclosure documents.
- Provide approval and audit history.
- Clearly distinguish indicative expected returns from guaranteed returns.
- **[VERIFY]** Whether tenant users create listings, apply to Mtech-managed listings, or both.

## 6.14 Reports

**Observed:** Reports overview visited; individual reports were not fully inspected.

### Requirements [INFERRED/PROPOSED]

- Provide a report catalogue organised by module.
- Include accounting, sales, purchases, payments, inventory, HR, payroll, fixed assets, budgets, projects and QHSE reports as enabled.
- Support date range, department, status and other relevant filters.
- Provide table and summary views.
- Allow drill-down to source records.
- Export PDF/CSV/XLSX where authorised.
- Apply tenant scoping and report permissions.
- Record export events for sensitive reports.
- **[VERIFY]** Exact report names, layouts, formulas and export formats.

## 6.15 Settings

**Observed tabs [OBSERVED]:**

- Users
- Roles
- Workflows
- Company

### Requirements

**Users**

- Invite/create tenant users.
- Assign roles and deactivate/reactivate accounts.
- Show user status and last activity where available.
- Enforce user-count entitlement from plan.
- Support invitation expiry and resend.

**Roles**

- Create and edit tenant roles.
- Assign module and action permissions.
- Prevent privilege escalation.
- Protect critical system roles.

**Workflows**

- Configure approval flows where supported.
- Define trigger, approver role/user, sequence, thresholds and fallback.
- Track workflow version and approval history.
- **[VERIFY]** Exact workflow builder behaviour and supported modules.

**Company**

- Maintain company profile and business settings.
- Capture legal name, display name, registration details, address, contacts, logo and financial defaults as applicable.
- Restrict changes to authorised roles.
- Audit changes to legal and financial settings.

## 6.16 Billing

**Observed [OBSERVED]:**

- Subscription plan information.
- Plan status.
- Billing cycle.
- Renewal date.
- Invoice list/download.
- Manage Plan action.

### Requirements

- Show current subscription and tier.
- Show subscription status, billing cycle, renewal/expiry date and included modules/limits.
- List platform invoices and allow authorised download.
- Provide Manage Plan action.
- Show payment status and relevant notices.
- Support upgrade/downgrade/cancellation requests subject to platform policy.
- Explain the effect of expired or unpaid subscription.
- **[VERIFY]** Payment provider, checkout, automatic renewal, proration, refunds and grace period.

## 6.17 Support

**Observed:** Support overview was visited; detailed tenant ticket workflow was not fully verified.

### Requirements [INFERRED/PROPOSED]

- Allow tenant users to create support tickets.
- Capture subject, description, category, priority, attachments and contact.
- Show ticket number, status, assigned team/person and timestamps.
- Allow replies and attachments.
- Notify users when status or assignment changes.
- Provide ticket history and closure/reopen rules.
- Integrate with Mtech Support Tickets.

---

# 7. Procurement — tenant functional requirements

Observed procurement-related sections:

- Requisitions
- RFQs
- Purchase Orders
- Goods Receipts
- Contracts
- Evaluations
- Bidding

Detailed forms and workflows were not fully verified; requirements below define a coherent baseline.

## 7.1 Requisitions

- Create purchase requisition with requester, department, items/services, quantities, need-by date, justification and attachments.
- Support draft, submitted, approved, rejected and converted states.
- Route for approval based on company workflow and amount/department.
- Track requester and approver comments.
- Convert approved requisition into RFQ or purchase order.

## 7.2 RFQs

- Create RFQ from requisition or independently.
- Select suppliers and issue request.
- Capture response deadline, line items, terms and attachments.
- Record supplier quotations and validity dates.
- Track invited, responded, evaluated, closed and cancelled states.

## 7.3 Purchase Orders

- Create PO from approved requisition/RFQ or directly if permitted.
- Capture supplier, items, quantities, prices, taxes, delivery address, delivery date and terms.
- Support draft, pending approval, approved, sent, partially received, completed and cancelled states.
- Prevent receiving quantities beyond ordered quantities unless authorised.

## 7.4 Goods Receipts

- Record received items against PO.
- Capture received quantity, accepted/rejected quantity, condition, date and warehouse.
- Update stock only for accepted quantities.
- Support partial receipts.
- Link supplier invoice and inventory entry.

## 7.5 Contracts

- Store procurement contracts with supplier, scope, value, start/end dates, renewal terms, owner and attachments.
- Track draft, review, active, expired and terminated states.

## 7.6 Evaluations

- Evaluate supplier bids/quotes using configurable criteria.
- Record scoring, evaluators, comments and recommendation.
- Preserve evaluation history and conflict-of-interest declarations where required.

## 7.7 Bidding

- Manage bidding events, invited suppliers, submissions, deadlines and bid status.
- Restrict access to confidential bids until opening/closing rules permit.
- Record bid opening and evaluation audit events.

**[VERIFY]** Whether procurement is enabled for every tenant plan, whether suppliers access a portal, and whether bidding is public or invitation-only.

---

# 8. Mtech admin portal — functional requirements

## 8.1 Admin dashboard

**Observed cards [OBSERVED]:**

- Total Companies
- Total Users
- Total Revenue
- Net Profit
- Total Employees
- Total Inventory Items
- Total Documents
- Total Assets

Observed sample snapshot on 4 December 2026:

- 399 companies
- 416 users
- ₦162.8M total revenue
- ₦162.8M net profit
- 57 employees
- 535 inventory items
- 3 documents
- 5 assets

Observed charts:

- Tenant Status (displayed as 100% active in the inspected snapshot)
- Most Used Plans
- Plan Tiers (Starter 86%, Enterprise 8%, Growth 6%)

### Requirements

| ID           | Requirement                                                              | Priority |
| ------------ | ------------------------------------------------------------------------ | -------- |
| ADM-DASH-001 | Show platform-wide KPIs to authorised administrators.                    | Must     |
| ADM-DASH-002 | Support a reporting period/date filter.                                  | Must     |
| ADM-DASH-003 | Show tenant status distribution.                                         | Should   |
| ADM-DASH-004 | Show subscription plan distribution and usage.                           | Should   |
| ADM-DASH-005 | Provide navigation to relevant management lists from KPI/chart elements. | Should   |
| ADM-DASH-006 | Calculate financial KPIs from a documented source of truth.              | Must     |
| ADM-DASH-007 | Restrict financial and personal data widgets by permission.              | Must     |

**Critical note:** The inspected dashboard displayed Total Revenue and Net Profit with the same value. This is an observed display, not proof that the two metrics should always be equal. Implement separate formulas and validate the source accounting logic.

## 8.2 Agents

**Observed page details [OBSERVED]:**

- Tabs: Agents, Commissions, Payout Requests, Leaderboard.
- Fields: agent name/email, referral code, phone, state, commission rate, total earnings, status, joined date.
- Filters: search by name/email; status All, Active, Inactive.
- Actions: More Details, Edit, Delete, Add Agent.
- Observed sample commission rate: 10%.
- 18 agents displayed in the inspected snapshot.

### Requirements

**Agent registry**

- Create agent with identity/contact details, referral code, location/state, commission rate and status.
- Ensure referral code uniqueness.
- Support active/inactive states.
- View agent profile, referred companies and performance.

**Commissions**

- Calculate commissions from eligible, successfully collected subscription revenue according to configurable rules.
- Record base transaction, commission rate, amount, status and agent.
- Prevent duplicate commission generation for the same eligible transaction.
- Support adjustments with reason and audit trail.

**Payout requests**

- Allow authorised finance staff to review payout requests.
- Show requested amount, agent, destination/payment details, eligibility and status.
- Support pending, approved, rejected, processing and paid states **[PROPOSED]**.
- Require payment reference for completed payout.
- Segregate request creation from payout approval/payment.

**Leaderboard**

- Rank agents using transparent configurable metrics and date range.
- Avoid exposing private information unnecessarily.

## 8.3 Companies

**Observed fields [OBSERVED]:**

- Company logo/name/email/phone
- Location
- Category
- Status
- Bank Status
- KYC
- Plan
- Users
- Date Joined
- Days Left

Observed category values included Retail, Wholesale, Manufacturing, Service, Technology, Healthcare, Finance, Education, Hospitality, Construction and Others.

Observed filters:

- Category
- Status: All, Active, Trialing, Expired, No Plan
- Sort: Recently Added, Oldest Added, Name A-Z, Name Z-A, Recently Updated
- Search

Observed actions: View, Add Company. The list showed 21 pages in the inspection snapshot.

### Requirements

- List tenant companies with search, filters, sorting and pagination.
- Create a tenant company through a validated onboarding flow.
- View company profile, plan, users, KYC, bank-link status, activity and subscription dates.
- Support status transitions with reason and audit log.
- Support tenant suspension/reactivation only with appropriate permission.
- Show days remaining derived from expiry date, not stored as an independently editable field.
- Provide tenant detail sections for company profile, users, subscriptions, KYC, financial activity and support history.
- Avoid displaying sensitive company contact details to roles that do not need them.

**Company status values [OBSERVED]:** No Plan, Trialing, Active, Expired. Additional states such as Suspended or Pending Setup may be required **[PROPOSED]**.

## 8.4 KYC submissions

**Observed fields [OBSERVED]:**

- Company
- Registration number
- TIN
- Status
- Submitted date
- Updated date
- Actions

Observed filters/statuses:

- Pending
- Submitted
- Under Review
- Verified
- Rejected

Observed actions: View, Under Review, Approve, Decline. The inspected list showed 30 submissions across 2 pages.

### Requirements

- Show KYC queue with search and status filters.
- Display company identity and submitted evidence.
- Allow authorised reviewer to open a submission and inspect documents.
- Support transition from Pending to Submitted to Under Review to Verified or Rejected.
- Require rejection reason.
- Record reviewer, decision timestamp and notes.
- Notify tenant of status changes and missing-document requests.
- Keep prior submissions and decision history.
- Restrict access to KYC documents and personal information.
- **[VERIFY]** Required documents, automated verification provider, resubmission flow and multi-reviewer approval.

## 8.5 Plans

**Observed fields [OBSERVED]:**

- Plan name and description
- Number of plan users
- Tier
- Monthly Mtech price
- Monthly Proxy price
- Yearly Mtech price
- Yearly Proxy price
- Maximum users
- Modules
- View action

Observed tiers: Starter, Growth and Enterprise. Ten plans were shown in the inspected snapshot.

### Requirements

- List plans with tier and pricing details.
- Create/edit plans subject to `updatePlans`.
- Configure monthly/yearly pricing, provider/service cost, maximum users and enabled modules.
- Define plan feature entitlements and quotas.
- Preview plan changes before publishing.
- Preserve existing tenant subscriptions when a plan is edited; apply changes according to an explicit effective-date policy.
- Support plan activation/deactivation or archive.
- Do not delete plans referenced by active or historical subscriptions.
- Audit pricing and entitlement changes.
- **[VERIFY]** Whether multiple variants exist under each tier and the exact meaning of Proxy price.

## 8.6 Broadcast messages

**Observed page [OBSERVED]:**

- Title
- Message
- Type
- Sent To
- Sent By
- Sent At
- Types: Information, Billing, Maintenance, Warning
- Compose action
- Nine messages in the inspected snapshot.

### Requirements

- Compose platform broadcast with title, body, message type and audience.
- Audience may be all tenants, selected tenants, plan tier or another permitted segment **[PROPOSED]**.
- Preview audience and message before sending.
- Support immediate or scheduled sending **[PROPOSED]**.
- Store sender, target audience, sent timestamp and delivery summary.
- Avoid exposing recipients' data to other tenants.
- Record failed/partial delivery and retry safely.
- **[VERIFY]** In-app-only versus email/SMS/push delivery.

## 8.7 Support tickets

**Observed fields [OBSERVED]:**

- Ticket number
- Subject
- Company
- Priority
- Assigned To
- Status
- Created date

Observed statuses: Open, In Progress, Resolved, Closed. Priorities: High, Medium, Low. Search field and status tabs were present. Twelve tickets were shown in the inspected snapshot.

### Requirements

- Provide all-ticket queue with status tabs and search.
- Open ticket detail with messages, attachments, company, assigned agent and history.
- Assign/reassign ticket to administrator/team.
- Change priority and status with audit trail.
- Reply to tenant and send notification.
- Resolve and close tickets; support reopen rules.
- Record first response time and resolution time for service reporting.
- Enforce permission checks for ticket content and attachments.

## 8.8 Financials

**Observed page [OBSERVED]:**

- Company dropdown (258 companies in the inspected list)
- Interval: All Time, Today, This Week, This Month, This Year
- Status: All Statuses, Draft, Submitted, Partially Paid, Paid, Overdue, Cancelled
- Summary cards: Sales Invoices, Purchase Invoices, Revenue (Receivables), Expenses (Payables)
- Sections: Sales Invoices and Purchase Invoices
- See more actions
- Invoice data required company selection to load.

### Requirements

- Select tenant company to inspect its financial summary.
- Filter by interval and invoice status.
- Display sales and purchase invoice summaries.
- Show invoice details only to administrators with financial permission.
- Keep platform financial data separate from tenant accounting ledger.
- Provide clear indication that the view is tenant financial data, not Mtech revenue.
- Log cross-tenant financial access.
- Support pagination and safe exports.
- **[VERIFY]** Whether Mtech financials are read-only mirrors, live tenant queries or aggregated platform reporting.

## 8.9 Settlement / ProxyPay

**Observed fields [OBSERVED]:**

- Company
- Plan
- Price (Mtech)
- Price (ProxyNet)
- Margin
- Paid
- Amount Paid
- Status
- Start Date
- Expiry date

Observed filters:

- Year
- Month
- Status tabs: All, Active, Expired
- Search

Summary metrics:

- Total Revenue (Mtech)
- Total Cost (ProxyNet)
- Total Margin
- Total Amount Paid
- Paid Companies count

### Requirements

- Show subscription settlement records by company and period.
- Calculate Mtech revenue, provider cost and margin using documented formulas.
- Track billed amount, amount paid, outstanding amount and payment state.
- Filter by month, year, status and company.
- Support reconciliation and transaction detail.
- Record payment/settlement reference and settlement date.
- Do not mark a record paid solely from a client-side action.
- Require authorised finance role for settlement state changes.
- Preserve settlement history and corrections.
- **[VERIFY]** Payment gateway, webhook events, settlement timing, fee calculation and dispute/refund workflow.

## 8.10 Linked bank accounts

**Observed [OBSERVED]:**

- Company selector.
- Prompt to select a company to view linked bank accounts.
- Expected table fields included bank, account number and status once a company is selected.

Earlier inspection also showed possible fields: account name, linked by, balance, status, linked on and actions. Some companies had no linked accounts.

### Requirements

- Select tenant company and list linked bank accounts.
- Display masked account number by default.
- Show bank, account name, linked-by user, balance if permitted, status and linked date.
- Support active/inactive filtering where applicable.
- Provide authorised unlink/revoke action with confirmation and audit log.
- Never expose full account numbers to users without explicit permission.
- **[VERIFY]** Provider, consent flow, balance refresh, account verification and account unlinking behaviour.

## 8.11 Vendors

**Observed fields [OBSERVED]:**

- Vendor ID
- Name
- Company
- Category
- Contact Person
- Phone
- Email
- Address
- Tax ID
- Bills
- Total Billed
- Outstanding
- Status
- Visibility
- Actions

Filters: Company, Category, Status (Active/Inactive), Search. Actions: Approve, Decline, Add Vendor, Export Excel. Twenty-seven vendors were shown in the inspected snapshot.

### Requirements

- List vendors across tenants with tenant context.
- Filter by company, category and status.
- View vendor profile and financial summary.
- Support approval/decline where vendor onboarding requires platform review.
- Require decline reason.
- Export only permitted fields and record export audit.
- Avoid exposing unnecessary contact or bank information to platform roles.
- Distinguish tenant-created vendor records from any central vendor registry **[VERIFY]**.

## 8.12 Customers

**Observed fields [OBSERVED]:**

- Customer ID
- Name
- Company
- Category
- Contact Person
- Phone
- Email
- Address
- Tax ID
- Credit Limit
- Invoices
- Total Invoiced
- Outstanding
- Status

Filters: Company, Category, Status (All, Active, Inactive), Search. Export Excel action observed.

### Requirements

- List customers across tenant companies with company context.
- Filter and search.
- View customer financial summary and associated invoices.
- Export authorised fields.
- Enforce tenant data access restrictions and platform permission.
- **[VERIFY]** Whether customer records are centrally managed or aggregated from tenant directories.

## 8.13 Halal Finance administration

**Observed sub-tabs [OBSERVED]:**

- Finance Applications
- Donors
- Zakah Foundation
- Nisab Value
- Takaful
- Donations
- Takaful Providers

Finance application fields:

- Application number
- Company
- Type
- Title
- Amount
- Status
- Submitted date
- Document count
- Actions

Observed statuses: Pending, Submitted, Under Review, Approved, Rejected and draft. Observed actions: View, Review, Approve, Reject. Seven applications were shown in the inspected snapshot.

### Requirements

**Finance applications**

- Central queue for tenant funding/finance applications.
- Filter by status and search.
- View application, documents, company and amount.
- Assign reviewer and record notes.
- Approve/reject with reason and decision record.
- Notify tenant of decision.
- Keep application lifecycle history.

**Donors**

- Maintain donor records and relevant giving history.
- Restrict personal information.
- **[VERIFY]** Donor onboarding and whether donor records are platform-wide or foundation-specific.

**Zakah Foundation**

- Maintain foundation identity, bank/payment details, eligibility and status as permitted.
- Link remittances to the relevant foundation.
- **[VERIFY]** Foundation onboarding and verification process.

**Nisab Value**

- Manage the configured Nisab value and effective date.
- Record source, currency, unit, effective period and approving administrator.
- Keep historical values; do not overwrite prior calculation basis.
- Require high-privilege approval for changes.
- **[VERIFY]** How values are sourced and whether gold/silver basis is configurable.

**Takaful**

- Manage Takaful programmes/records and their status.
- **[VERIFY]** Product/provider relationship and participant data model.

**Donations**

- View and manage donation records, campaign/fund, donor, amount, payment status and date.
- Support reconciliation and receipts.
- **[VERIFY]** Refund, anonymous donor and recurring donation handling.

**Takaful Providers**

- Manage provider profile, contact, status and associated offerings.
- **[VERIFY]** Provider onboarding and approval workflow.

## 8.14 Zakah Remittances

**Observed fields [OBSERVED]:**

- Assessment number
- Company
- Foundation
- Amount
- Zakah Due
- Method
- Payment Date
- Hijri Year
- Recorded By
- Status
- Action

Filters:

- Status: All, Pending, Paid — Awaiting Approval, Approved
- Method: All, Bank Transfer, Cash, Cheque
- Search

Summary cards:

- Total Records
- Total Amount
- Paid/Approved
- Pending

The inspected page showed an empty state with zero records.

### Requirements

- List Zakah remittance records.
- Filter by status and payment method.
- View assessment, company, foundation, amount due, amount remitted, payment date and Hijri year.
- Support pending, paid-awaiting-approval and approved states.
- Require evidence/reference for non-cash payment where applicable.
- Approve only after required verification.
- Record approver, timestamp and notes.
- Reconcile approved remittance with foundation records and tenant Zakah payment history.
- Do not create a second payment record when processing a retry or webhook.
- **[VERIFY]** Whether Mtech initiates payment or only records/reviews payment made externally.

## 8.15 Investments

**Observed tabs [OBSERVED]:**

- Listings
- Applications

Observed listing fields:

- Title
- Description
- Type
- Issuer
- Sector
- Geography
- Minimum investment
- Target amount
- Expected return %
- Risk
- Currency
- Start date
- End date
- Status
- Actions

Observed filters:

- Type (including Equity)
- Sector (including Telecommunications)
- Status: Draft, Open, Closed, Fully Subscribed, Cancelled
- Search

Observed actions: Edit, Delete, Add Investment.

Observed investment types included Equity, Royalty, Sukuk, Mutual Fund, Real Estate, Commodity, Crypto, Private Equity and Other. Risk values: Low, Medium, High. One listing was shown in the inspected snapshot.

### Requirements

- Create/edit investment listing with all observed fields.
- Support types and risk levels as configurable enumerations.
- Validate minimum investment, target amount, return percentage and date range.
- Support listing lifecycle: Draft, Open, Closed, Fully Subscribed, Cancelled.
- Provide application tab and application status management.
- Application statuses observed/previously identified: Pending, Approved, Rejected, Cancelled.
- Store terms document URL or securely uploaded terms document.
- Require disclosure of investment risks and avoid guaranteed-return language unless legally verified.
- Audit changes to terms, target amount, expected return and status.
- Do not hard-delete listings with applications or transactions; archive/cancel instead.
- **[VERIFY]** Subscription allocation, payment collection, investor eligibility, KYC checks, distributions and secondary transfers.

## 8.16 Permissions / Admin Roles

**Observed [OBSERVED]:**

- Roles include Super admin, Accountant, Admin, Implementation Officer, Customer Service, Finance Specialist, Marketing Manager and Affiliate Manager.
- Admin creation fields: Full Name, Email, Password (minimum 6 characters shown), Role.
- Permission checkboxes include the keys listed in section 3.3.
- Edit and Delete actions per role; Super Admin locked.
- Ten admins shown in the inspected snapshot.

### Requirements

- List platform roles and status.
- Create administrator with full name, email and role.
- Prefer invitation/password-set flow over administrator-entered permanent password **[PROPOSED]**.
- Assign permissions using permission registry.
- Edit role permission set.
- Prevent deletion/deactivation of final Super Admin.
- Require re-authentication for sensitive permission changes.
- Audit who granted/revoked each permission.
- Display active/inactive admin status.
- **[VERIFY]** Whether role definitions are editable or role names are fixed system roles.

## 8.17 Profile

**Observed fields [OBSERVED]:**

- Full Name
- Email
- Save Changes
- Change Password: Current Password, New Password, Confirm New Password
- Minimum 6 characters displayed for new password.

### Requirements

- View and update own profile.
- Validate email format and uniqueness.
- Require current password or MFA for sensitive account changes.
- Change password with confirmation and policy enforcement.
- Revoke other sessions after password change where configured.
- Record profile/security changes.
- Never reveal password values after submission.

## 8.18 Settings

**Inspection result [OBSERVED]:** `/settings` returned 404. A Settings navigation group was visible, but the destination could not be inspected.

### Requirements

Do not invent exact Settings features and present them as observed. Before implementation, determine whether:

- the route is broken or role-restricted;
- settings are nested under another route;
- the menu group is a placeholder;
- global configuration is managed elsewhere.

For a complete platform, proposed Mtech settings may include platform identity, notification providers, payment configuration, security policies, email templates, integration credentials, feature flags and audit retention. These are **[PROPOSED]**, not confirmed live features. Secrets must be encrypted and never returned in plaintext after save.

---

# 9. Cross-application workflows

## 9.1 Tenant onboarding

1. A company is created through the public registration or Mtech Add Company workflow.
2. Company profile and primary administrator are established.
3. A plan is assigned or trial status is created.
4. Tenant administrator signs in and completes company profile.
5. KYC documents are submitted if required.
6. Mtech reviews the KYC submission.
7. Tenant receives status notification.
8. Tenant access and modules are governed by plan entitlements and account status.

**[VERIFY]** Exact public registration flow, email verification, invitation process and whether KYC is mandatory before activation.

## 9.2 Subscription lifecycle

1. Tenant selects or is assigned a plan.
2. Subscription record stores plan, billing cycle, price, start date and renewal/expiry date.
3. Billing invoice/payment is created.
4. Settlement data is reconciled in Mtech.
5. Subscription status is updated from verified payment and subscription rules.
6. Tenant entitlements are recalculated.
7. Renewal, expiry or plan change is communicated to tenant.

## 9.3 Sales and accounting

1. Tenant creates sales invoice.
2. Invoice is saved as draft.
3. Authorised user submits/issues invoice.
4. Customer payment is recorded and allocated.
5. Accounting ledger is posted.
6. Invoice status updates to partially paid/paid/overdue as appropriate.
7. Reports and dashboard KPIs recalculate.

## 9.4 Procurement and inventory

1. Requester creates requisition.
2. Approver reviews and approves/rejects.
3. Procurement issues RFQ or purchase order.
4. Supplier delivers goods.
5. Warehouse records goods receipt.
6. Accepted stock is added to inventory.
7. Supplier invoice is recorded.
8. Payment is recorded and accounting updated.

## 9.5 Employee and payroll

1. HR creates employee record.
2. Employee is assigned department/designation and salary structure.
3. Attendance and leave records are captured.
4. Payroll run calculates pay and deductions.
5. Payroll is reviewed and approved.
6. Payslips are generated.
7. Payment and accounting entries are recorded.

## 9.6 Tenant Halal Finance and Mtech review

1. Tenant user creates finance/funding application or Zakah remittance record.
2. Required documents and details are submitted.
3. Mtech reviewer sees the application/remittance in the relevant platform queue.
4. Reviewer records decision or payment verification.
5. Status and comments are returned to tenant.
6. Both surfaces retain consistent reference IDs and audit history.

**[VERIFY]** Exact data synchronisation and which application owns each status.

## 9.7 Tenant support and Mtech support

1. Tenant submits support ticket.
2. Ticket appears in Mtech queue.
3. Mtech assigns staff and priority.
4. Staff replies or changes status.
5. Tenant receives update and can respond.
6. Ticket is resolved/closed with history preserved.

## 9.8 Agent referral and commission

1. Agent is created and assigned unique referral code.
2. Company registers using referral code.
3. Referral attribution is stored immutably.
4. Eligible subscription payment is received.
5. Commission is calculated according to plan and agent rules.
6. Commission appears in agent account.
7. Agent requests payout if allowed.
8. Finance reviews and processes payout.
9. Payout is reconciled and audited.

---

# 10. Data model — logical entities

This is a logical starting point, not a final physical schema. Exact fields should be refined during implementation and after further field-level inspection.

## 10.1 Platform identity and tenancy

- `PlatformAdmin`
- `PlatformRole`
- `PlatformPermission`
- `PlatformRolePermission`
- `Tenant`
- `TenantProfile`
- `TenantMembership`
- `TenantRole`
- `TenantPermission`
- `TenantRolePermission`
- `Invitation`
- `Session`
- `AuditEvent`

## 10.2 Subscription and billing

- `Plan`
- `PlanModule`
- `PlanEntitlement`
- `Subscription`
- `SubscriptionInvoice`
- `PaymentTransaction`
- `Settlement`
- `SettlementLine`
- `ProviderCost`
- `Agent`
- `AgentReferral`
- `Commission`
- `PayoutRequest`

## 10.3 Accounting

- `Account`
- `FiscalYear`
- `AccountingPeriod`
- `Customer`
- `Supplier`
- `SalesInvoice`
- `SalesInvoiceLine`
- `PurchaseInvoice`
- `PurchaseInvoiceLine`
- `Payment`
- `PaymentAllocation`
- `JournalEntry`
- `JournalLine`
- `TaxRate`
- `Waybill`

## 10.4 HR and payroll

- `Employee`
- `Department`
- `Designation`
- `LeaveType`
- `LeaveRequest`
- `AttendanceRecord`
- `Appraisal`
- `RecruitmentVacancy`
- `Candidate`
- `JobApplication`
- `SalaryStructure`
- `SalaryComponent`
- `EmployeeSalaryAssignment`
- `PayrollRun`
- `PayrollLine`
- `Payslip`

## 10.5 Inventory and procurement

- `Item`
- `ItemGroup`
- `UnitOfMeasure`
- `Warehouse`
- `StockEntry`
- `StockEntryLine`
- `StockBalance`
- `Requisition`
- `RequisitionLine`
- `RFQ`
- `RFQSupplier`
- `SupplierQuotation`
- `PurchaseOrder`
- `PurchaseOrderLine`
- `GoodsReceipt`
- `GoodsReceiptLine`
- `ProcurementContract`
- `Bid`
- `BidEvaluation`

## 10.6 CRM, projects and documents

- `LeadSource`
- `Lead`
- `Project`
- `ProjectMember`
- `ProjectMilestone`
- `ProjectTask`
- `Document`
- `DocumentVersion`
- `DocumentLink`

## 10.7 Budgeting, QHSE and finance

- `BudgetPeriod`
- `Budget`
- `BudgetLine`
- `Incident`
- `CorrectiveAction`
- `AuditPlan`
- `QHSEAudit`
- `AuditFinding`
- `HalalComplianceRecord`
- `ZakahAssessment`
- `ZakahPayment`
- `FinanceApplication`
- `HalalContract`
- `TakafulRecord`
- `Donation`
- `InvestmentListing`
- `InvestmentApplication`
- `InvestmentTransaction`
- `ZakahFoundation`
- `TakafulProvider`
- `NisabValue`

## 10.8 Support and messaging

- `SupportTicket`
- `SupportMessage`
- `TicketAssignment`
- `BroadcastMessage`
- `BroadcastRecipient`
- `Notification`
- `NotificationDelivery`

## 10.9 Data integrity rules

1. All tenant-owned entities include `tenant_id`.
2. All records include creation and update timestamps.
3. Important records include `created_by` and `updated_by`.
4. Status transitions are stored in history, not inferred only from the current status.
5. Financial transactions have immutable posted records and reversal entries.
6. External integration identifiers are stored separately from internal IDs.
7. Currency amounts use fixed-precision decimal types, never floating point.
8. Store currency code with every monetary amount.
9. Store dates/times with explicit timezone semantics.
10. Use soft deletion/archive only where business rules permit; financial/audit history must not be erased.

---

# 11. API and integration requirements

## 11.1 API conventions

**[PROPOSED]**

- Version APIs, e.g. `/api/v1`.
- Use consistent response envelopes and error codes.
- Validate all input server-side.
- Enforce authentication, tenant scope, permissions and subscription entitlement at the service layer.
- Use pagination for large lists.
- Support filtering and sorting through allowlisted fields.
- Use idempotency keys for payment, settlement, payroll posting and other retry-sensitive operations.
- Document APIs using OpenAPI.
- Do not expose database internals or sensitive fields.

## 11.2 Integration categories

Potential integrations to confirm:

- Payment gateway / ProxyPay / ProxyNet.
- Bank-account linking provider.
- Email delivery.
- SMS and/or WhatsApp notifications.
- File/object storage.
- PDF generation.
- Accounting or tax integrations.
- Identity verification/KYC provider.
- Biometric attendance hardware.
- Analytics/monitoring.
- Exchange-rate or commodity data source for Zakah/Nisab calculations.

All integration credentials must be stored in a secret manager or encrypted configuration store. Never commit secrets to source control.

## 11.3 Webhooks

- Verify webhook signatures.
- Store event IDs and enforce idempotency.
- Retry transient failures with backoff.
- Provide dead-letter/reconciliation process.
- Do not treat a browser redirect as proof of payment.
- Log event processing outcome without logging secrets or full payment credentials.

---

# 12. Non-functional requirements

## 12.1 Security

- OWASP-aligned secure development.
- Strong authentication and privileged-account MFA.
- Server-side role/permission enforcement.
- Tenant isolation at every data-access boundary.
- Encryption in transit and at rest.
- Sensitive-data masking.
- Secure file handling.
- Rate limiting and abuse monitoring.
- CSRF/XSS/SQL injection protections.
- Security event logging.
- Dependency and vulnerability scanning.
- Regular backup and restore testing.

## 12.2 Performance

Proposed initial targets:

- Common list and dashboard requests: p95 under 2.5 seconds under expected normal load.
- Standard API requests: p95 under 1 second excluding external providers and heavy reports.
- Search should be paginated and indexed.
- Large exports should run asynchronously.
- Dashboard KPIs should use efficient aggregate queries or cached materialised summaries with freshness indicators.

Targets must be validated with realistic tenant sizes and load tests.

## 12.3 Availability and resilience

- Define service availability target with product owner; suggested initial target 99.5% monthly.
- Backups must be automated and restore-tested.
- Use health checks and alerting.
- External integrations must fail gracefully.
- Queue/retry non-critical notifications and exports.
- Prevent duplicate financial processing during retries.

## 12.4 Accessibility and usability

- Responsive desktop, tablet and mobile layouts.
- Keyboard-operable forms, tables, menus and dialogs.
- Correct labels and validation messages.
- Visible focus state.
- Sufficient contrast.
- Avoid relying on colour alone for status.
- Provide understandable empty and error states.

## 12.5 Observability

- Structured application logs.
- Correlation/request IDs.
- Metrics for latency, error rate, queue depth and integration failures.
- Audit logs for sensitive business actions.
- Alerts for failed payments, settlement mismatches, payroll posting errors and suspicious authentication activity.

## 12.6 Backup, retention and disaster recovery

- Define RPO/RTO with business owner.
- Back up database and file storage.
- Encrypt backups.
- Test restoration periodically.
- Define retention schedules for financial, KYC, employee and support records.
- Honour applicable privacy and data-protection requirements.

---

# 13. Audit, approvals and notifications

## 13.1 Audit events

Audit at minimum:

- Login success/failure and session revocation.
- User invitation, role assignment and permission change.
- Company creation, suspension and reactivation.
- KYC review and decision.
- Plan, price and entitlement changes.
- Subscription and settlement status changes.
- Financial record posting, reversal and payment.
- Bank account link/unlink and sensitive bank-data access.
- Investment listing/application decision.
- Zakah assessment/remittance approval.
- Support assignment/status changes.
- Export/download of sensitive records.
- Settings and integration configuration changes.

Each audit event should record actor, action, entity type, entity ID, tenant/platform scope, timestamp, request/correlation ID and relevant before/after values where safe.

## 13.2 Notifications

Notification channels may include in-app and email; SMS/push are **[VERIFY]**.

Events:

- Invitation and account activation.
- Password reset/security events.
- Leave request submission/decision.
- Requisition, PO and invoice approval.
- Payment received/failed.
- Payroll approval/payment.
- KYC submission/decision.
- Subscription renewal/expiry/payment.
- Support ticket reply/status change.
- Finance application decision.
- Zakah remittance approval.
- Investment application decision.
- Broadcast messages.

Users should be able to view notification history. Notification delivery failures must not undo the underlying business transaction.

---

# 14. State and workflow standards

Use explicit state machines for important workflows. Validate transitions server-side.

## 14.1 Suggested state models

| Domain                 | States                                                                            |
| ---------------------- | --------------------------------------------------------------------------------- |
| Tenant subscription    | Trialing, Active, Past Due, Expired, Suspended, Cancelled                         |
| Company                | Pending Setup, Active, Suspended, Archived                                        |
| KYC                    | Pending, Submitted, Under Review, Verified, Rejected                              |
| Invoice                | Draft, Submitted, Partially Paid, Paid, Overdue, Cancelled                        |
| Purchase requisition   | Draft, Submitted, Approved, Rejected, Converted, Cancelled                        |
| Purchase order         | Draft, Pending Approval, Approved, Sent, Partially Received, Completed, Cancelled |
| Goods receipt          | Draft, Submitted, Accepted, Partially Accepted, Rejected                          |
| Support ticket         | Open, In Progress, Resolved, Closed                                               |
| Finance application    | Draft, Pending, Submitted, Under Review, Approved, Rejected, Cancelled            |
| Zakah remittance       | Pending, Paid — Awaiting Approval, Approved, Rejected                             |
| Investment listing     | Draft, Open, Closed, Fully Subscribed, Cancelled                                  |
| Investment application | Pending, Approved, Rejected, Cancelled                                            |
| Agent                  | Active, Inactive                                                                  |
| Vendor/customer        | Active, Inactive                                                                  |
| Settlement             | Pending, Paid, Partially Paid, Failed, Reconciled, Disputed [VERIFY]              |

These are recommended normalised models. Preserve exact labels and transitions where the live system differs.

## 14.2 Approval engine

- Configurable approval steps by module, amount, department and role.
- Support sequential and, if needed, parallel approvals.
- Record approval/rejection comments.
- Prevent users from approving their own requests where segregation of duties is required.
- Support delegation and escalation as future enhancements.
- Store workflow version used for each transaction so later changes do not rewrite old approval history.

---

# 15. Acceptance criteria

The product is not ready for release until the following baseline criteria pass.

## 15.1 Shared platform

- [ ] Tenant user can authenticate and access only their tenant.
- [ ] Mtech administrator can authenticate and access only modules allowed by platform permissions.
- [ ] Tenant and Mtech permissions are enforced by APIs.
- [ ] Plan entitlements control module and user access.
- [ ] Sensitive actions create audit events.
- [ ] Search, exports and file downloads respect access rules.
- [ ] Responsive layouts and accessible controls work on supported screen sizes.

## 15.2 Tenant application

- [ ] Sidebar contains the observed tenant modules and procurement sections.
- [ ] Dashboard shows authorised tenant KPIs, recent activity, notifications and quick actions.
- [ ] Accounting supports core account, invoice, payment and journal workflows.
- [ ] HR supports employee, department, designation, leave, appraisal, attendance and recruitment records.
- [ ] Payroll supports salary structures and a controlled payroll run lifecycle.
- [ ] Inventory supports items, units, warehouses, stock entries and balances.
- [ ] CRM supports lead sources and leads.
- [ ] Fixed Asset supports categories, assets and depreciation.
- [ ] Projects and Documents provide functional records and links.
- [ ] Budgeting compares budgets with actual expenditure.
- [ ] QHSE supports incidents and audits.
- [ ] Halal Finance supports compliance, Zakah, contracts, Takaful, donations and funding.
- [ ] Investments supports relevant listings/applications.
- [ ] Reports provide filtered, permission-aware outputs.
- [ ] Settings supports users, roles, workflows and company configuration.
- [ ] Billing displays plan, status, cycle, renewal and invoices.
- [ ] Support tickets can be created and tracked.
- [ ] Procurement supports requisition-to-receipt lifecycle.

## 15.3 Mtech administration

- [ ] Dashboard displays platform-wide KPIs and plan/tenant charts.
- [ ] Agents supports agent, commission, payout and leaderboard views.
- [ ] Companies supports company creation, search, filters and tenant detail.
- [ ] KYC supports review and decision workflow.
- [ ] Plans supports tier, pricing, modules and user limits.
- [ ] Messages supports broadcast composition and history.
- [ ] Support Tickets supports queue, assignment, priority, replies and status.
- [ ] Financials supports company selection, time interval and invoice status.
- [ ] Settlement supports period filters, revenue/cost/margin and payment tracking.
- [ ] Linked Accounts supports company selection and secure account display.
- [ ] Vendors and Customers support platform-level company-aware views.
- [ ] Halal Finance supports application, donor, foundation, Nisab, Takaful and donation administration.
- [ ] Zakah Remittances supports payment review and approval.
- [ ] Investments supports listing and application management.
- [ ] Permissions supports admin roles and granular permission assignment.
- [ ] Profile supports profile and password updates.
- [ ] Settings route is resolved or deliberately omitted with product-owner approval.

## 15.4 Financial integrity

- [ ] Debits equal credits for posted journals.
- [ ] Payment allocations cannot exceed payment amount unless configured.
- [ ] Invoice balances reconcile with payments and credits.
- [ ] Stock ledger movements reconcile with stock balances.
- [ ] Payroll totals reconcile with payroll lines and accounting entries.
- [ ] Settlement totals reconcile with transactions and provider costs.
- [ ] Repeated webhook delivery does not create duplicate payments or settlements.
- [ ] Posted financial records cannot be silently edited or deleted.

---

# 16. Recommended delivery roadmap

## Phase 0 — Product and technical validation

- Capture screenshots and exact field-level behaviour for all forms.
- Confirm user roles and plan entitlements.
- Resolve unverified Mtech Settings route.
- Confirm tenant registration and KYC workflow.
- Confirm payment/settlement provider and webhook contract.
- Confirm payroll, tax and Zakah calculation rules.
- Produce final data dictionary and workflow diagrams.

## Phase 1 — Platform foundation

- Authentication and session management.
- Tenant registry and membership.
- Mtech admin identity and permission framework.
- Plan and entitlement service.
- Audit log and notification foundation.
- File storage and upload service.
- Shared UI system and navigation.

## Phase 2 — Core tenant operations

- Dashboard.
- Accounting foundations: chart of accounts, fiscal years, customers, suppliers, invoices, payments and journals.
- HR employee directory and organisational structure.
- Inventory catalogue, warehouses, stock entries and balances.
- Tenant settings and user management.

## Phase 3 — Operational modules

- Payroll.
- Procurement.
- CRM.
- Fixed assets.
- Projects and Documents.
- Budgeting.
- QHSE.

## Phase 4 — Specialist modules

- Halal Finance.
- Zakah calculator and remittances.
- Takaful and donations.
- Investments.
- Reports.

## Phase 5 — Mtech operations

- Company management and KYC.
- Plans and entitlements.
- Agents, commissions and payouts.
- Financials and settlement.
- Linked accounts.
- Vendors and customers.
- Support and broadcast messages.
- Halal Finance and Zakah administration.
- Investments and admin permissions.

## Phase 6 — Integration, testing and launch

- Payment and bank integrations.
- Email/SMS notifications.
- Data import/migration.
- Security testing and tenant-isolation testing.
- Financial reconciliation tests.
- Performance and load testing.
- Backup/restore exercise.
- User acceptance testing and controlled rollout.

The phases may be reordered based on dependencies, but tenant isolation, identity, permissions, audit and financial integrity must be implemented before production data is introduced.

---

# 17. Testing strategy

## 17.1 Functional testing

- Unit tests for business rules and calculations.
- Integration tests for module interactions.
- End-to-end tests for high-value workflows.
- Regression tests for navigation, filters, forms and status transitions.

## 17.2 Security testing

- Cross-tenant access attempts using manipulated IDs.
- Role/permission bypass attempts.
- Direct API access to hidden UI actions.
- File URL and attachment access tests.
- Session expiry and revocation.
- Password reset and MFA flows.
- Rate-limit and brute-force tests.
- Sensitive-field masking and export controls.

## 17.3 Financial tests

- Journal balancing.
- Invoice/payment allocation.
- Partial payment and overpayment handling.
- Reversal and cancellation.
- Fiscal period closure.
- Stock valuation and movement consistency.
- Payroll calculation and posting.
- Settlement fee/margin calculation.
- Idempotent payment webhooks.

## 17.4 UAT scenarios

At minimum, conduct end-to-end UAT for:

1. New company onboarding, plan assignment and KYC review.
2. Tenant user invitation and role restriction.
3. Sales invoice through payment and financial reporting.
4. Purchase requisition through PO, goods receipt and supplier invoice.
5. Employee onboarding through attendance, leave and payroll.
6. Stock receipt, transfer and dispatch waybill.
7. Budget setup and actual expenditure comparison.
8. Zakah calculation and remittance review.
9. Finance application submission and Mtech decision.
10. Support ticket creation, assignment and closure.
11. Subscription renewal and settlement reconciliation.
12. Agent referral, commission accrual and payout.

---

# 18. Open questions and items requiring verification

These are the most important unknowns to resolve before claiming pixel-level or workflow-level equivalence.

## Tenant application

1. Exact field names, validation rules and actions on every create/edit/detail form.
2. Exact dashboard KPI formulas and default date range.
3. Full Payroll navigation, salary components, payroll run and approval workflow.
4. Exact procurement approval sequence and supplier quotation process.
5. Project tabs, task model, milestones and cost tracking.
6. Document folders, sharing, versions and approval behaviour.
7. Exact report catalogue and report formulas.
8. Tenant support ticket creation and reply workflow.
9. Exact QHSE incident/audit fields and closure process.
10. Exact Halal Finance contracts, Takaful, donation and funding fields.
11. Tenant investment listing/application relationship.
12. Exact tenant role defaults and plan-to-module mapping.
13. Payment provider, invoice payment flow and subscription lifecycle.
14. Exact waybill lifecycle and logistics fields.

## Mtech admin portal

1. Settings route: visible navigation group but `/settings` returned 404.
2. Agent detail, commission calculation, payout approval and payment workflow.
3. Company detail page and full Add Company form.
4. KYC required documents, resubmission and rejection reason rules.
5. Plan detail form, module entitlement model and pricing semantics.
6. Broadcast audience selection and delivery channels.
7. Support ticket detail, reply and assignment workflow.
8. Financials data source and whether it is live tenant data or an aggregate.
9. Settlement provider integration, margin formula and reconciliation.
10. Linked-account provider and exact account actions.
11. Vendor approval and visibility semantics.
12. Customer management and export field controls.
13. Halal Finance donor, foundation, Nisab and Takaful administration forms.
14. Zakah remittance verification and payment evidence rules.
15. Investment application review and investment transaction lifecycle.
16. Whether admin roles are fixed or fully configurable.

## Product-wide

1. Supported browsers and minimum screen sizes.
2. Expected tenant count, user count and peak concurrent usage.
3. Data residency and retention requirements.
4. Applicable Nigerian data-protection, financial, employment and tax obligations.
5. Required uptime, RPO and RTO.
6. Supported currencies, languages, timezones and fiscal calendars.
7. Migration/import requirements from the existing platform.
8. Branding, exact colours, typography, iconography and responsive breakpoints.

---

# 19. Replication fidelity checklist

To build a close replica, treat the following as separate workstreams:

### A. Visual fidelity

- [ ] Match sidebar order, labels, grouping and icons.
- [ ] Match page titles, card layout, spacing, typography and table density.
- [ ] Match form layouts, labels, field order and action placement.
- [ ] Match status badges and empty/loading/error states.
- [ ] Match responsive behaviour and navigation collapse.
- [ ] Capture reference screenshots at consistent viewport sizes.

### B. Behavioural fidelity

- [ ] Match route paths and navigation destinations.
- [ ] Match list filters, sorting, search and pagination.
- [ ] Match create/edit/view actions and modal/page patterns.
- [ ] Match observed status values and transitions.
- [ ] Match confirmation prompts and validation messages.
- [ ] Match quick actions and cross-module links.

### C. Data fidelity

- [ ] Reproduce observed fields and relationships.
- [ ] Use consistent IDs and references across modules.
- [ ] Implement correct totals, balances and derived values.
- [ ] Maintain historical states and audit events.
- [ ] Seed development data that resembles realistic tenant records without copying personal or confidential production data.

### D. Platform fidelity

- [ ] Reproduce tenant and Mtech surfaces as separate access contexts.
- [ ] Reproduce role and permission structure.
- [ ] Reproduce plan tiers, limits and module entitlements.
- [ ] Reproduce platform company, KYC, settlement and support operations.
- [ ] Reproduce tenant-to-Mtech workflows.

### E. Production quality

- [ ] Enforce tenant isolation.
- [ ] Enforce server-side permissions.
- [ ] Secure sensitive data and files.
- [ ] Ensure financial consistency and idempotency.
- [ ] Implement audit logs and operational monitoring.
- [ ] Test backup and recovery.

---

# 20. Final implementation guidance

This document is a comprehensive functional baseline derived from the observed Barakah Suite tenant application and Mtech admin portal. It is suitable for architecture planning, backlog creation, database design, API design and staged implementation.

It is **not yet a guarantee of exact pixel-level or field-level equivalence**. Several pages were inspected at overview/list level rather than every form, modal, detail page and validation state. Items marked **[VERIFY]**, **[INFERRED]** or **[PROPOSED]** must be checked before they are treated as exact requirements.

For the most faithful replication:

1. Use this PRD as the master scope.
2. Create a separate implementation specification for each module with screenshots, field dictionaries, route maps and state diagrams.
3. Validate every uncertain workflow against the live application.
4. Build shared identity, tenancy, entitlements, permissions and audit foundations first.
5. Implement tenant modules and Mtech operations on the same governed domain model, but keep their navigation, roles and access boundaries distinct.
6. Do not copy real production personal data into development or test environments.
7. Do not claim a workflow is replicated until its positive, negative, permission-denied and edge-case paths have passed tests.

**End of PRD — Version 1.0**
