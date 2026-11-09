# ADR 0014: Bank accounts, statement import, matching, reconciliation and transfers

Status: accepted · 9 November 2026 · applies to `apps/api/src/accounting` (banking) and migration `0012_banking.sql`
Fourth part of S6.

## Decisions

| Area | Decision | Why |
|---|---|---|
| Bank accounts | A bank account is a name and number people recognise, tied to its own ledger account (asset, sub-type bank). The main account (the existing BANK_DEFAULT mapping) is one too, created the first time anyone looks. New ones get the next free code from 1111 to 1199. The number is shown masked (`******6789`) | Several banks, one chart. Receipts, supplier payments, quick sales and requisition payments can now name the bank they use; cash cannot |
| Statements are facts | Imported statement lines cannot be edited or deleted, in the application or the database. Only the match can be set or cleared | The bank's record is evidence |
| Import | The bank's CSV text, or rows already read by the app. Header found automatically (Date, Narration, Debit, Credit or Amount, Balance and common aliases), preamble and total rows skipped, day-first dates (also 05-Nov-2026 and ISO), amounts like `1,234.50`, `(500.00)`, `500.00 DR`. **Any bad row refuses the whole file**, with every problem listed by line number | A half-read statement must never be reconciled against |
| Re-import | Each line has a fingerprint (date, amount, description, reference, and its order among identical lines). Importing the same or an overlapping file adds only what is new, while two genuine identical lines in one file are both kept | Banks' exports overlap |
| Matching | Exact amount only, one statement line to one ledger line, enforced by a unique index. Suggestions rank by closeness of date and a shared document number (RCT-00007 in the narration). Auto-match takes only the unambiguous: one candidate with no competing claimant. Split and partial matches are not supported | A wrong automatic match is worse than a manual one |
| Booking from the statement | A line the books do not have (bank charge, interest) is booked against an account the person chooses, using the statement's date and amount, and matched at once. It cannot be booked to the bank itself or to a receivable or payable control account, and needs the approve permission | Bank charges are the usual difference |
| Reconciliation | At a date, with the bank's stated balance. The difference is: statement balance plus ledger items the bank has not seen, minus (ledger balance plus bank items the books lack). It is saved as a draft, finished, or reopened. **Finishing needs the difference to be exactly zero and no bank line left unbooked**, even when the arithmetic happens to work, because a bank charge the books lack means the books are wrong | ACC-083: saved, finished and reopened |
| Once finished | Matches on or before the finished date cannot be changed. Only the latest finished reconciliation can be reopened, and only if no draft is in progress; the reopen is counted and audited. A date already reconciled cannot be reconciled again | The record stays a straight line |
| Transfers | Between our own cash and bank accounts, one balanced entry, gap-free number, idempotent. Both ends must be active cash or bank accounts | ACC-085 |
| Cash and bank books | Every movement on an account with a running balance, straight from the ledger, so they match it | ACC-084 |

## Found while building

- The import grant was wrong (the import's counts are updated after its lines): caught by the first test run.
- Rows sent as kobo were being read as naira, multiplying every amount by 100. Caught because the auto-match could never find a partner. The test fixture now checks the stored amount.
- An earlier slip of mine truncated a source file while editing; restored from the last commit and verified by the full suite. The edit helper that caused it is no longer used.

## Not in this part, deliberately

Open-banking feeds (a later integration, PRD ACC-082 mentions it), the cheque register (P1), split and partial matching, foreign-currency accounts (ACC-008, P1), and opening balances through the guided screen. **To reconcile the first period, the bank's opening balance appears as a first statement line** ("Opening balance") matched to the ledger's opening balance entry, so the first reconciliation starts clean.

## Needs the Client's confirmation

1. Which Nigerian banks' exports matter first. The reader recognises common column names but has only been tested against our own samples. A real export from each bank should be added to the tests before launch.
2. Whether finishing a reconciliation should need a second person (it needs the approve permission, not necessarily another person).
