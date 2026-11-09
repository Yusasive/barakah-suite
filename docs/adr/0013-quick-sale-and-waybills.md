# ADR 0013: Quick sale and waybills

Status: accepted · 9 November 2026 · applies to `apps/api/src/accounting` (quick sale, waybills) and migration `0011_quick_sale_waybills.sql`
Third part of S6.

## Decisions

| Area | Decision | Why |
|---|---|---|
| Quick sale is a real invoice | It is an ordinary sales invoice, issued and paid in one transaction: invoice, ledger entry and receipt together. It therefore shows in the books, the customer's statement and the VAT figures like any sale. A flag marks it for the till screens | One set of books, not a parallel one (ACC-044). The earlier create, issue and receipt steps were split into versions that run inside a caller's transaction, so they combine atomically |
| All or nothing | If any step fails (closed period, bad line, short tender) nothing is recorded and no invoice or receipt number is used | Verified by tests, including a closed period |
| Walk-in customer | One per company, created the first time it is needed (safe if two tills do it at once). A named customer may be used instead | Most till sales have no named customer |
| Credit limit | Does not apply to a sale paid on the spot: the customer owes nothing afterwards | A cash sale must never be blocked by a limit on debt |
| Change | The caller may state what was handed over; it must cover the total, and the change is returned | The till shows the change |
| Idempotency | The same `Idempotency-Key` is one sale, even when sent four times at the same instant. Testing this found a real bug: the earlier-attempt check ran before the customer lock, so a request that had waited for the lock committed a second invoice. The lock is now taken first, a guard refuses a key used for a different sale, and a lost race on the key is retried (also for ordinary receipts) | Double taps and retries on bad mobile networks are certain |
| Day's takings | A summary by payment method for any date (the end-of-day cash-up), and a list of the day's sales | Shop owners ask for this first |
| Waybills | Draft, then dispatched (the number WB-00001 is taken then, gap-free), then delivered or partly delivered, or cancelled. They can be linked to an invoice or stand alone for a named customer | ACC-049 |
| Never send more than was sold | For an invoice-linked waybill, every line names the invoice line, and the quantities across all waybills cannot exceed it. Checked when drafting and again at dispatch with the invoice locked, so two waybills cannot both take the last of it. Drafts reserve nothing | Concurrency tested |
| Delivery | Records who received the goods and how much of each line arrived. A shortfall is released, so the rest can go on a new waybill. Delivery can be recorded once | "Can be partly delivered" |
| Frozen once sent | After dispatch, what was sent cannot be edited or deleted in the application or the database; only the delivered quantity can be filled in, once. A dispatched waybill can be cancelled (which frees the goods); a delivered one cannot | A waybill is a record of what left the premises |

## Not in this part, deliberately

- **Stock.** Neither quick sale nor waybills reduce stock or post cost of goods sold yet; inventory arrives in M4. The hooks are the quick sale and the dispatch step.
- **Refunds of a quick sale** are done with a credit note, which leaves the customer with credit. A cash refund screen is not built.
- **Printing.** Receipts and waybills are JSON; PDF and Excel come with the export part of S6.

## Needs the Client's confirmation

1. Whether a quick sale should be able to take part payment (as a credit sale). Today it must be paid in full; an invoice is the tool for credit.
2. Whether the waybill must be signed for electronically (a signature capture) or the receiver's name and phone suffice, as built.
