# ADR 0007: Approval workflow engine

Status: accepted · 7 November 2026 · applies to migration `0006_workflow.sql` and `apps/api/src/workflow`

## Decisions

| Area | Decision | Why |
|---|---|---|
| Definitions | Built-in workflows are data in code (requisition, payment, payroll run, manual journal, leave request, funding application, KYC), checked by tests: every state exists, every permission is real | Versioned, reviewable, cannot drift. Fully custom workflows are P2 in the PRD |
| Per-company tuning | Approvals required (1 or 2), an amount threshold above which a second approver is needed, an optional approver role, and whether separation of duties applies | PRD WF-002 |
| Rules fixed at submission | The number of approvals a document needs is decided when it is submitted. Changing the settings later does not change documents already waiting | People must not be surprised mid-way |
| Separation of duties | On by default: the person who prepared a document cannot approve or reject it. Turning it off is a company setting that **only an Owner** can change, and the change is a security event in the audit log | A one-person company (very common among Nigerian MSMEs) must be able to run payroll, so it has to be possible, but never silently |
| Second approver | Must be a different person from the author and from the first approver | PRD RBAC-007 |
| Explainable refusals | Every refusal has a code and a plain reason, and `availableActions` returns the reason for each disabled button | PRD RBAC-007: "approve is disabled with an explanation" |
| Concurrency | A transition locks the row, then checks, moves, and writes history, audit and event together. Two approvers at once on a one-step document produce exactly one approval; the same person clicking five times approves once | Money is at stake |
| Atomic side effects | The history row, the audit entry and the outbox event commit with the state change or not at all | A notification can never describe something that rolled back |
| System steps | Steps like "post to the ledger" can be taken only by code (`transitionSystem`), never through the API | A person cannot mark a payroll run posted without the posting |
| History | Append-only, enforced by privileges | PRD WF-004 |
| Visibility | A person unrelated to a document gets "not found", not "forbidden" | No information leak |
| Events | Written to `outbox_events` in the same transaction. A worker publishes them (notifications slice) | TRD 7.14 |

## Not done yet

Delegation of approval for a date range (TRD 7.4 mentions it; not in the PRD P0 list), escalation of approvals pending too long (TRD marks it P1), and the documents themselves (requisitions, payroll runs, journals arrive in their own slices and call `WorkflowService.create`).
