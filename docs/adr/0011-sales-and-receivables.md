# ADR 0011: Contacts, sales invoices, receipts and credit notes

Status: accepted · 7 November 2026 · applies to `apps/api/src/accounting` and migration `0009_sales.sql`
This is the first part of S6. Bills, requisitions, waybills, quick sale, bank reconciliation, the other reports and PDF/Excel export follow in later parts.

## Decisions

| Area | Decision | Why |
|---|---|---|
| Arithmetic | Money is integer kobo, quantity is thousandths, rates are basis points. Every division rounds half up. A document's totals are the sum of its lines, so nothing is rounded twice | The printed invoice and the ledger must agree to the kobo (ACC-040). Property tests cover it |
| Drafts and numbers | A draft has no number. The number is taken when the invoice is issued, in the same transaction as the posting. If posting fails (closed period, credit limit) the number is not used up | Gap-free numbering (ACC-041) |
| Issuing | One transaction: lock the customer, check the credit limit, take the number, post (debit receivable; credit revenue net of discount and output VAT), mark issued, audit | Either all of it happens or none of it |
| Issued is frozen | The application refuses to edit or delete an issued invoice, and so does the database (triggers on the invoice and its lines). Corrections are credit notes; a wrong invoice is cancelled, which reverses its entry | Defence in depth: a bug cannot silently rewrite a posted invoice |
| Status is derived | Draft, submitted, partly paid, paid, overdue and cancelled are worked out from the allocations and the due date every time, never stored. The list filter uses the same rule in SQL, and a test keeps the two in step | Status cannot drift from the money (ACC-042). "Today" is the date in Lagos |
| Payments | A receipt posts cash or bank against the customer's receivable, then allocates to invoices: as the caller says, or oldest due first. Whatever is not allocated stays as customer credit (the receivable goes negative) and can be applied to later invoices. Allocations are append-only | ACC-080, ACC-081 |
| Concurrency | Everything that moves one customer's balance (issue, pay, credit, cancel) first locks that customer's row, then the invoices in a fixed order. Three simultaneous payments of one invoice: one succeeds, two are refused | No double payment, no deadlock |
| Credit notes | Anyone with create may draft one; issuing (which posts) needs approve. Credits against an invoice can never add up to more than the invoice. An issued credit first reduces what the invoice still owes; the rest stays as customer credit | ACC-045; separates drafting from posting |
| Cancelling | Reverses the invoice's entry and keeps its number. Refused once any payment or credit has been applied | You cannot cancel an invoice someone has already paid |
| Contacts | One record for customers and suppliers. Duplicate warning on name, phone (any format: +234 803... and 0803... are the same number) or e-mail, which the user can override. Phone numbers are text | ACC-020, ACC-024; v1 stored phones as scientific notation |
| Statements and ageing | Both come from the ledger. The ageing report's net total (open invoices less customer credit) equals the receivable control account, and a test checks it | ACC-022, ACC-023: reports must agree to the books |
| VAT | 7.5% by default, held per line, so an old invoice keeps its old rate. A line may be tax-exempt (0%) | ACC-102 (configurable rates) is a later part |
| Credit limit | A hard stop at issue time | The PRD names no override; add one if the Client wants it |

## Not in this part, deliberately

Stock lines and cost of goods sold (they arrive with inventory, ACC-043), quotations and recurring invoices (P1), online payment links (P1), opening balances, and PDF output of an invoice.

## Needs the Client's confirmation

1. A credit-limit override by someone senior, or a hard stop as built.
2. Whether a credit note must be approved by a different person from its drafter (today, a different permission, not necessarily a different person).
