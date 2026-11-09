# ADR 0012: Bills, supplier payments, supplier credit notes and requisitions

Status: accepted · 9 November 2026 · applies to `apps/api/src/accounting` (purchases and requisitions) and migration `0010_purchases.sql`
Second part of S6. It follows the sales side (ADR 0011) and reuses its rules: integer money, gap-free numbers taken at posting, posted documents frozen in the application and the database, append-only allocations, one lock per contact.

## Decisions

| Area | Decision | Why |
|---|---|---|
| Bill lines | Each line names the expense (or asset) account it belongs to. The account must exist in this company, be active, and be an expense or asset. Costs on one account are combined into one ledger line | The books show where money went (ACC-060). A bill cannot be charged to revenue or to another company's account |
| Posting a bill | Debit the costs and input VAT, credit the payable against the supplier. It takes our own number (BILL-00001); the supplier's invoice number is kept beside it | ACC-060 |
| Who posts | Anyone with `bill:create` may draft; posting and cancelling need `bill:approve` | Separates entering from committing the books |
| Duplicate bills | The same supplier invoice number from the same supplier cannot be entered twice (case-insensitive), until the first is cancelled. Another supplier may use the same number | A classic way of paying twice |
| Supplier payments | A payment is drafted, goes through the existing approval workflow (`expense_payment`: thresholds, steps, separation of duties), and can only be posted once approved. The author cannot approve their own | Money out is the riskiest step. Reuses the engine from ADR 0007 |
| Posting a payment | Re-checked at posting, not trusted from the draft: the bills must still be open and still owe that much. If not, nothing of it is posted and it stays approved. Leftover becomes a supplier prepayment and can be applied to later bills | Between drafting and posting another payment may have settled the bill |
| Supplier credit notes | Drafting needs create, issuing needs approve. Credits against a bill can never add up to more than the bill. An issued credit first reduces what the bill still owes; the rest stays as a credit with the supplier | ACC-064, same shape as customer credit notes |
| Requisitions | Raised by a staff member, approved through the workflow, and paid in one click: the workflow moves to paid and the expense is posted in the same transaction. A rejected or unapproved requisition cannot be paid, and a bad account rolls everything back | ACC-063 |
| Who sees requisitions | Everyone with read sees their own; people who can approve see all. Only the requester edits, and only while a draft | Staff requests are not for everyone's eyes |
| Reports | Payables ageing, with supplier prepayments shown apart, so its net total equals the payable control account (tested). A contact now shows both what they owe us and what we owe them | ACC-023 |

## Layered defence found by mutation testing

Removing the per-supplier lock does not fail a test: the bill rows and the payment row are also locked, and those cover every race the tests can construct. The supplier lock is kept as the second layer (and as the only one for anything that later checks a supplier-wide limit).

## Not in this part, deliberately

Stock lines and goods received (with inventory), purchase orders (P1), expense claims with receipts (they ride on requisitions and file upload, S6 later part), bank details on suppliers (encrypted storage, with the storage slice), and supplier statements.

## Needs the Client's confirmation

1. Posting a bill needs a separate permission from drafting it. Small firms where one person does both will hold both; say if bills should post on save instead.
2. Requisitions have no per-item budget check yet. Budgeting is an Enterprise module (M5).
