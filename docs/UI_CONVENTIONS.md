# Screen conventions

Short rules so every screen behaves the same way. If you are about to break one, change the rule here first.

## Where a form lives

- **Short creation forms (a handful of fields) open in a dialog** over the list: invite someone, add a customer, add a supplier, add a bank account, record a payment.
- **Documents are pages**, not dialogs: invoices, bills, credit notes, waybills, requisitions. They have lines, totals and a life-cycle, and they need a link of their own.
- A dialog never holds another dialog.

## Confirmations

- Anything that **deletes, cancels, reverses or locks someone out** asks first, in a dialog (`ConfirmDialog` in `apps/web/src/components/confirm.tsx`; drafts use `DeleteDraft`).
- The dialog names the thing ("Deactivate Chidi?"), says in one sentence what happens and what stays on record, and the confirm button repeats the action. The safe choice is the one that is focused first.
- Toggles that are undone with one click (reactivate, mark as read, mark request as dealt with) do **not** ask.
- Only say what the system does. If the sentence is not true in code, do not write it.

## Words

- Plain words for business owners, not accounting jargon or developer terms. "People", not "users", on screens; "Sign in" in the admin console, "Log in" in the business app (kept as is).
- Money out is **Payments out** in the menu and **Supplier payments** in the page title; the two are the same list.
- Acronyms keep their case (HR, VAT, KYC); see `ACRONYMS` in `apps/web/src/lib/permissions.ts`.
- Errors say what happened and what to do next, never a code.
- Dates are shown in Africa/Lagos time, money in naira with kobo.

## Lists

- Every list that can grow has a **search box** (debounced, server side, safe against `%` and `_`) and pages of 20 with Previous and Next.
- Empty states say why it is empty and what to do.
- On a phone, tables become cards (`.table-wrap.stack`).

## Access and keyboard

- Every control is reachable and usable by keyboard; a dialog traps focus, closes on Escape and returns focus to what opened it.
- Each page has a title, one `h1`, and passes the automated accessibility scan in the end-to-end suite.
- Colour is never the only signal: statuses carry words.

## What these features cover, and where they stop

| Feature | Built | Deliberately not |
| --- | --- | --- |
| Dark mode | Light, Dark or follow the device, chosen in the account menu; remembered per browser. The business app and the public invoice page. | The public site and admin console stay light. |
| Printing | Invoices, receipts, statements, reports and the customer's invoice page print on white without menus or buttons. | Page-by-page print layouts per report. |
| Logo | PNG or JPEG up to 512 KB, checked by content, kept in the database. Shown on PDFs and the customer's invoice page. | Other files (attachments, ID documents) wait for object storage. |
| Customer and supplier import | CSV, previewed before saving; duplicates and bad rows are skipped and named. Up to 500 rows. | Excel files (save as CSV); updating existing people. |
| Item catalogue | A price list picked on invoice lines, and on supplier bills, where an item's optional cost price is used (never its selling price). Lines copy what they need, so editing an item never changes a document. | Stock levels: the inventory module extends the same table later. |
| Paying an invoice online | Customer pays the full balance by card from the invoice link; settled into the business's own bank account through a provider subaccount; becomes one receipt applied to the invoice. | Part payments; payment links for other documents; refunds (do them from the provider's dashboard and record a credit note). Card fees are not booked automatically: record the difference as a bank charge when reconciling. |
| Offline | The app keeps working through a dropped connection: quick sales are saved on the device and sent later, once, with the same key the server uses to spot repeats. A friendly page replaces the browser error on reload. | Starting the app with no connection; anything that needs the server's answer first (invoices, approvals, edits). Money data is never served from a stale copy. |
| Reminders | "Send reminder" on an overdue invoice, by e-mail. | Automatic reminders; WhatsApp (P2). |
| Staff recovery codes | Not built; arrives with staff management in M5. Until then a super admin re-creates the account. | |
