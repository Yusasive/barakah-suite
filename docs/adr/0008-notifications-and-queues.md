# ADR 0008: Notifications, the outbox and e-mail delivery

Status: accepted · 7 November 2026 · applies to migrations `0006_workflow.sql`, `0007_notifications.sql` and `apps/api/src/notifications`

## Decisions

| Area | Decision | Why |
|---|---|---|
| Events | Written to an outbox table in the same transaction as the change that caused them. A worker publishes them | A notification can never describe something that rolled back, and is never lost for something that committed (TRD 7.14) |
| Exactly-once effects | An event is leased for 60 seconds, handled in its own company's scope, and marked published **in the same transaction** as the notifications it creates. `(event, person)` is unique | A crash or a retry cannot duplicate or lose a notification |
| Claims | `FOR UPDATE SKIP LOCKED` with a lease, so any number of workers can run. Tested deterministically by holding a lock and checking the other worker skips it | Scaling out without double-handling |
| Failures | Retried after 1 min, 5 min, 30 min, 2 h and 12 h, then parked as dead with the reason. One poison event never blocks the rest | TRD 7.13 |
| Least privilege | A dedicated database role `barakah_worker` sees only the outbox and the e-mail log, across companies. It cannot read users, accounts or the ledger, and cannot insert or delete. Company data is only touched through the application role under a company scope | A bug in a job cannot read or change company data |
| Process | The API never polls. `src/worker.ts` runs the same application with the pollers on (`JOBS_ENABLED=true`) | The API stays responsive; the worker scales separately |
| In-app notifications | Per person. A restrictive policy means a request for one person sees only that person's rows, even inside the same company | One colleague cannot read another's notifications |
| E-mail preferences | Per person and category. Security and billing e-mails always go out. The database constraint also refuses to store a preference for them (so that guard is layered) | PRD NOTIF-003 |
| Secret links | E-mails that carry one (verification, reset, invitation) are sent straight away and logged **without their body**. Only token-free notification e-mails are queued, and their body is erased once sent | Tokens never rest in the delivery log or the queue |
| Delivery status | Every e-mail is recorded (queued, sent, failed, dead, bounced). The company can see its own, subjects and outcomes only. A provider bounce is flagged by `markBounced` | PRD NOTIF-002 |
| Links | Notification links must be in-app paths | No phishing through notifications |
| Failure isolation | A failed send never fails the action that caused it (sign-up still succeeds) | The person can ask for another |

## Not done yet

The bounce **webhook route** (it depends on the provider, so it arrives with the SES adapter in S8), platform broadcasts (admin console, M5), reminders (expiry, due dates) and SMS, WhatsApp (P1/P2).
