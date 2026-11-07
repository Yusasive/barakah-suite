# ADR 0010: Plans, subscriptions and billing

Status: accepted · 7 November 2026 · applies to `apps/api/src/billing`, `apps/api/src/access/entitlements.service.ts` and migration `0008_billing.sql`

## Decisions

| Area | Decision | Why |
|---|---|---|
| Money never moves on our say-so | Raising an invoice changes nothing. A plan changes only when the payment provider's **signed** webhook arrives, and even then we ask the provider what happened to that reference and trust its answer, not the message | A forged or replayed message cannot give anyone a plan (PRD BILL-005, TRD 7.6) |
| Webhook signature | HMAC-SHA512 over the **exact bytes received** (kept by the JSON parser), compared in constant time. A body changed by one space fails | Re-encoding parsed JSON would not match, and a looser check would be bypassable |
| Replays and races | Each delivery is stored once (`UNIQUE (provider, event_key)`). The invoice row is locked while it is applied, one payment per invoice and per provider transaction is enforced by the database. Ten simultaneous deliveries produce one activation and one audit entry | Providers redeliver, and retries overlap |
| Amount and currency | Checked against our own invoice. A mismatch activates nothing, is recorded as a security audit event, and leaves the invoice open for a person | Underpayment and wrong-currency payment must never unlock a plan |
| Provider outage | A webhook that cannot be confirmed gets 503, so the provider retries. A payment whose webhook never arrives is found by a job that asks the provider about invoices older than 15 minutes. Invoices unpaid for 7 days are voided | A lost message must never mean a customer paid and got nothing |
| Raising the invoice | The invoice is saved first, the provider is called afterwards (a slow provider must not hold a database lock). If the provider fails, the invoice is voided and the person is told nothing was charged | |
| Idempotent checkout | `Idempotency-Key` returns the same invoice. The invoice number comes from a locked counter, so numbers have no gaps (`BSB-000001`) | PRD BILL-011 |
| Exact prices | Kobo integers. Yearly is its own price, never twelve months. An upgrade charges the difference between the new and old price | No rounding anywhere |
| Downgrades | Scheduled for renewal, never applied now. Refused if the company has more people than the smaller plan allows | PRD BILL-006 |
| Lapse is derived, not stored | Whether a company is trialing, active, past due, expired or cancelled is computed from dates on **every request**. A background job records the change, audits it and notifies, but a late or crashed job can delay a notice, never a block or an unblock | The worker is not on the critical path of access. Tested with the job never run |
| What lapsed means | Past due, expired and cancelled companies can view and export, and can reach billing to pay, but every other write is refused with 402 `SUBSCRIPTION_READ_ONLY`. Paying restores everything at once | PRD BILL-009 |
| Plan limits | Modules come from the plan; the user limit counts members and pending invitations. The count is taken under a lock on the company's subscription, so concurrent invitations cannot both take the last seat | Tested with four at once |
| Reminders | 14, 7, 3 and 1 days before the end and 1 and 7 days after, each at most once (a primary key records what was sent). A job that starts late sends the tightest one, not a burst. Anchors older than 30 days are ignored | PRD BILL-008 |
| Settlement | The partner's share is frozen into `settlements` at payment time; the application cannot change it afterwards | Later price changes must not alter what is owed |
| Plan prices are versioned | A subscriber keeps the version they bought until they change plan | TRD 7.6 |
| Provider is behind a port | `PaymentGateway` has a Paystack adapter and an in-memory fake. The fake is refused in production by environment validation | Flutterwave can be added without touching business code |

## Needs the Client's confirmation

1. **Prices are examples.** The ten plans are seeded with placeholder prices (partner share = one third). Real prices, the partner share, the trial length (14 days) and the grace period (7 days) are configuration, not code.
2. **Expired is read-only indefinitely.** PRD BILL-009 says "blocked"; read-only keeps the company's records reachable. Say if you want a hard block after some period.
3. **The Paystack adapter has not been run against Paystack.** It follows the documentation and is covered through the same port as the fake. Before launch it must be run once with test keys (initialise, pay with a test card, receive the real webhook).
4. **No VAT is charged** on subscriptions yet (the column exists and defaults to zero). Confirm whether MTECH is VAT-registered.
5. Receipts are JSON for now; PDF invoices arrive with the document engine in S6.

## Not done yet

Platform-staff screens for plan editing and partner statements (M4), proration of mid-period period changes beyond the difference rule, and refunds.
