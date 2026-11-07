# ADR 0002: Ledger hardening beyond the TRD draft

Status: accepted · 7 November 2026 · applies to migration `0002_ledger_core.sql`

The TRD (section 6.3) specifies the ledger tables and guard rails. While implementing them we found gaps that would let incorrect data in. Each change below keeps the TRD's intent and makes it enforceable.

| Issue in the draft | Consequence | Decision |
|---|---|---|
| `UNIQUE (tenant_id, source_type, source_id, reversal_of_id)` with `reversal_of_id` NULL for originals | Postgres treats NULLs as distinct, so the same source could post twice | `UNIQUE NULLS NOT DISTINCT`; `source_id` is mandatory (manual entries use their own id) |
| `journal_lines.entry_id` referenced only `journal_entries(id)` | Foreign-key checks bypass row-level security, so a line could point at another tenant's entry | Composite key `(tenant_id, entry_id)` |
| Balance check ran only on lines | An entry with no lines passed | Same check also on the entry, requiring at least two lines |
| Period check ignored the entry date | An entry could be dated outside its period | Trigger also checks the date is inside the period |
| Period check read the status without a lock | A period could close while an entry was being posted | `FOR SHARE` lock on the period row |
| A reversal could be reversed, or change currency | Reversal chains hide the real history | Trigger rejects both |
| Application role had update and delete on the ledger | Append-only rested on triggers alone | Application role granted only SELECT and INSERT on ledger tables, plus the triggers |
| No truncate protection | Truncate would bypass row triggers | Statement-level truncate trigger |

Period close takes a row lock on the period, so closing waits for in-flight postings and later postings see it closed.
