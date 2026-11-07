# ADR 0005: Audit log

Status: accepted · 7 November 2026 · applies to migration `0005_audit_log.sql` and `apps/api/src/audit`

## Decisions

| Area | Decision | Why |
|---|---|---|
| Written with the change | `AuditService.record` runs inside the caller's transaction | The action and its record commit together or not at all. An action cannot succeed without its audit entry |
| Which company | Taken from the transaction's own scope, the same value row-level security uses. Pass `tenantId: null` explicitly for events that belong to no company | An early version took it from the web request, so a background job's entries silently became company-less. Found by tests |
| Append-only | The application role has only INSERT and SELECT. Triggers refuse UPDATE and DELETE even for the table owner | PRD AUD-003. Two independent walls |
| Redaction | Applied at write time, by key name (password, token, secret, bvn, card, hash...) and by value shape (tokens, bearer headers, password hashes). Bank account numbers are masked to the last four digits. Output is size-bounded | PRD AUD-004. Callers cannot leak a secret by mistake. A test scans every stored row for passwords and tokens used in the flows |
| Events with no company | Failed sign-ins and lockouts have no company (the person may belong to several). Stored with a null company: the application can write them but never read them. Platform staff can | A tenant must not see another person's sign-in failures, and a person's failures are not one company's data |
| Partitions | Monthly range partitions plus a default partition, so an insert can never fail for want of a partition | An outage because a monthly job was late is unacceptable |
| Partition maintenance | `ensure_audit_partition(date)` creates a month. If the default partition already holds rows for that month it moves them, pausing the immutability trigger only for that move, in one transaction. Not executable by the application role | Found by a test: Postgres refuses to create a partition while the default holds rows for its range |
| Pagination | Keyset on (time, id), with microsecond-precision cursors | Found by a test: millisecond cursors silently skipped rows that shared a timestamp |
| Export | CSV for a bounded range (at most 366 days), needs the export permission, spreadsheet-formula safe, and is itself logged | PRD AUD-005 |

## What is recorded so far

Company creation, e-mail confirmation, sign-in (with method), failed sign-in, account lockout, sign-out, ended sessions, refresh-token reuse, password reset requested and completed, two-factor on and off, and audit exports. Role and user changes, period close, payroll approval and the rest of TRD 11.6 are recorded as their features are built.

## Retention (PRD AUD-006)

Entries carry a `category` (security, financial, data, access). Retention is: financial at least 7 years, access and security at least 2 years. Because the log is append-only, expiry is done by dropping whole monthly partitions with a privileged maintenance job, never by deleting rows. That job is built with the infrastructure slice (S8). Until then nothing is deleted.
