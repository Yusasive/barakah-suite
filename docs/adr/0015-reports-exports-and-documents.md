# ADR 0015: Financial reports, exports, printed documents and share links

Status: accepted · 9 November 2026 · applies to `apps/api/src/reports`, `apps/api/src/accounting` (documents) and migration `0013_document_shares.sql`
Last part of S6.

## Decisions

| Area | Decision | Why |
|---|---|---|
| One source of truth | Statements are pure functions of per-account debit and credit totals from the ledger (`statements.logic.ts`). The screen, the PDF and the spreadsheet are all built from the same result, so they cannot disagree | ACC-100 to ACC-103: reports must match the books |
| Reports built | Trial balance, profit and loss, balance sheet, VAT summary, general ledger. Receivables and payables ageing, customer statement, and cash and bank books (earlier parts) now export too | Covers what a small Nigerian business is asked for |
| The books must balance | Property tests: for any set of balanced entries, the trial balance balances and the balance sheet balances, and earnings on the balance sheet equal the profit and loss. The reports say so plainly if they ever do not | An accounting product that can show an unbalanced sheet silently is worse than none |
| No year-end close yet | Profit not yet closed into equity is shown as "earnings to date", so the balance sheet always balances. A close-the-year process comes with fiscal-year management | Honest and balanced now, not wrong |
| VAT summary | Output VAT and input VAT come from the VAT control accounts, so they agree to the ledger (tested). The sales and purchases figures from documents are shown as reference | ACC-103 |
| Dates | "As at" reports are cumulative to the date; period reports cover from and to, and default to the start of the fiscal year (respecting a year that does not start in January). A start after the end is refused | Nigerian companies' years vary |
| Exports | `?format=xlsx` or `?format=pdf` on the same endpoint. Needs a separate export permission (the screen needs only read), is rate limited, and is audited | Data leaves the system |
| Spreadsheets | Money is a real number with a two-decimal format. Text is always a string cell, never a formula, whatever it starts with (a customer named `=HYPERLINK(...)` stays text) | Formula injection |
| PDFs | Brand font (Poppins, shipped with the API). It has no naira sign, so tables say "Amounts in naira" and documents write "NGN 1,234.50" | Avoids a missing-glyph box |
| Printed documents | Invoice, receipt, credit note and waybill share one layout: company, number and dates, the other party, lines, totals, payment details, notes. Drafts are watermarked DRAFT and cancelled documents CANCELLED. The company's default bank account details print on issued invoices | ACC-048, ACC-049 |
| Share links | A link lets a customer open the invoice with no account. It carries the company and a 192-bit secret; only a hash is stored. It expires (30 days by default, 90 at most), can be withdrawn, and every way of being wrong (forged, tampered, another company's, expired, withdrawn, malformed) gets the identical answer. Drafts cannot be shared. The page shows the **current** balance | ACC-048: "link opens a read-only invoice page" |
| What a customer sees | Company contact details, the invoice lines and totals, the balance and how to pay. No internal ids, no history, no other documents (tested by searching the response for the ids) | Least disclosure |
| Sending | The e-mail carries the link, not the file: a link can be withdrawn and always shows what is owed now. The message log keeps no part of the secret | Same rule as password resets |

## Not done, deliberately

Cash flow statement (needs account sub-type mapping), period comparison columns, a year-end close, and a company logo on documents (needs file storage, S8). The web page behind `/invoice/<token>` is S7; the API for it is ready.

## Needs the Client's confirmation

1. The wording and layout of the printed invoice (bank details, "Thank you" line, payment terms), once they have seen one.
2. Whether customers should be able to pay from the shared link (Paystack, ACC-050, P1).
