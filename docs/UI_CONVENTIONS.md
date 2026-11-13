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

## Symbols

- **No emoji, and no text characters standing in for icons** (a tick as `✓`, a padlock as an emoji, `→`, `○`) anywhere in the interface. Use `<Icon name="..." />`; the set is `packages/ui/src/icons.ts` (Lucide, one line each to add another). Inside a stylesheet, draw the shape as a CSS `mask` so it still takes the text colour and follows dark mode.
- Icons are decorative (`aria-hidden`); the words next to them carry the meaning. An icon on its own needs an accessible name.

## Access and keyboard

- Every control is reachable and usable by keyboard; a dialog traps focus, closes on Escape and returns focus to what opened it.
- Each page has a title, one `h1`, and passes the automated accessibility scan in the end-to-end suite.
- Colour is never the only signal: statuses carry words.

## Dark mode

One shared module, `packages/ui/src/theme.ts` (logic) and `packages/ui/src/components/theme*.tsx` (what apps use). No app has its own copy.

**How it works.** Dark is `data-theme="dark"` on `<html>`; light is no attribute. The attribute re-points the colour tokens in `packages/ui/src/styles/09-dark.css`. The choice (`light`, `dark`, or nothing = follow the device) is kept in `localStorage` under `theme`. A tiny script in `<head>` (`<ThemeScript nonce>`) applies it before the first paint, so there is no flash of light.

**What each app does.**

| Piece | Use it for |
| --- | --- |
| `<ThemeScript nonce={nonce} />` | Once, in `<head>` of the app's root layout, with the request's CSP nonce |
| `<ThemeToggle />` | A round light/dark button (icon follows the page through CSS; name "Dark mode", state in `aria-pressed`) |
| `<ThemePicker />` | The Light / Dark / Device choice inside an account menu |
| `useTheme()` | Anything custom: `{ choice, dark, setChoice, toggle }` |

**Rules for new styles (this is what keeps it maintainable).**

1. Use tokens (`var(--ink)`, `var(--white)`, `var(--surface)`, `var(--border)`, `var(--accent-text)` ...), never a raw colour. A colour that is fine on white can be unreadable on the dark page.
2. Raw colours are only for things that are the same in both modes by design: the green hero and banners, the sign-in brand panel, and the light "paper" cards behind illustrations.
3. Brand green used as **text** on a tinted background drops below 4.5:1 in dark mode. Add the class to the dark list: `packages/ui/src/styles/09-dark.css` for shared components, the "Dark theme" block at the end of `apps/site/src/app/site.css` for the site.
4. Never write a second copy of the logic. Change `theme.ts`: the inline script, toggle, picker and tests all use it.

**What guards it.** `packages/ui/src/theme.test.tsx` (logic, the toggle, cross-tab and device changes, and a drift check that the before-paint script agrees with `applyTheme`). In the end-to-end suite, `site.spec.ts` scans every public page in light **and** dark mode for accessibility (including colour contrast), and `appearance.spec.ts` covers the in-app and staff toggles. A new low-contrast colour fails the build.

## What these features cover, and where they stop

| Feature | Built | Deliberately not |
| --- | --- | --- |
| Profile picture | Any photo, chosen on the Profile page: the browser crops the middle to a square and shrinks it to 256 pixels (JPEG), the server keeps at most 256 KB and checks the type and pixel size from the file itself. Shown in the top bar, on the profile and in the team list. One per person, across all their companies; colleagues in the same company can see it. | Dragging or zooming to choose the crop; a picture for the staff console accounts. |
| Dark mode | Light, Dark or follow the device. A toggle button in the business app's top bar, the public site's header and both sign-in pages; the three-way choice (Light / Dark / Device) in the account menus. One remembered setting per browser and per app, kept in step across tabs. The business app, the public invoice page, the public site and the admin console. | A choice is not saved to the person's account, so it does not follow them to another browser. |
| Printing | Invoices, receipts, statements, reports and the customer's invoice page print on white without menus or buttons. | Page-by-page print layouts per report. |
| Logo | PNG or JPEG up to 512 KB, checked by content, kept in the database. Shown on PDFs and the customer's invoice page. | Other files (attachments, ID documents) wait for object storage. |
| Customer and supplier import | CSV, previewed before saving; duplicates and bad rows are skipped and named. Up to 500 rows. | Excel files (save as CSV); updating existing people. |
| Item catalogue | A price list picked on invoice lines, and on supplier bills, where an item's optional cost price is used (never its selling price). Lines copy what they need, so editing an item never changes a document. | Stock levels: the inventory module extends the same table later. |
| Paying an invoice online | Customer pays the full balance by card from the invoice link; settled into the business's own bank account through a provider subaccount; becomes one receipt applied to the invoice. | Part payments; payment links for other documents; refunds (do them from the provider's dashboard and record a credit note). Card fees are not booked automatically: record the difference as a bank charge when reconciling. |
| Offline | The app keeps working through a dropped connection: quick sales are saved on the device and sent later, once, with the same key the server uses to spot repeats. A friendly page replaces the browser error on reload. | Starting the app with no connection; anything that needs the server's answer first (invoices, approvals, edits). Money data is never served from a stale copy. |
| Reminders | "Send reminder" on an overdue invoice, by e-mail. | Automatic reminders; WhatsApp (P2). |
| Staff recovery codes | Not built; arrives with staff management in M5. Until then a super admin re-creates the account. | |
