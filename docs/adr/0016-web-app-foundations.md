# ADR 0016: The business web app

Status: accepted · 9 November 2026 · applies to `apps/web`, `packages/ui`, and the browser tests
First part of S7 (S7a). It runs design journey 1 (sign up to first invoice) against the real API.

## Decisions

| Area | Decision | Why |
|---|---|---|
| Stack | Next.js 15 (App Router), React 19, TypeScript, TanStack Query | TRD section 9. Cache keys include the company id, so switching company can never show another company's data |
| Design system | The M2 stylesheet is reused as it was approved, packaged as `@barakah/ui` with React components using the same class names (Button, fields, Alert, Badge, Stat, Money, Toast and others). **This replaces the TRD's Tailwind and Radix plan** | The client accepted these exact screens. Rebuilding them in another system risks drifting from what was approved, and the CSS already passed the contrast and axe checks. Radix can be added for dialogs and menus when a screen needs one |
| Forms | Plain controlled state with the shared Zod schemas and the same arithmetic as the API; no form library yet | The forms so far are small. The invoice form is where a library would earn its place, and it did not need one |
| One implementation of invoice maths | `lineAmounts`, `documentTotals` and `toMilli` now live in `@barakah/contracts` and the API imports them. The web form previews totals with the same code the ledger posts with | The total on the screen can never differ from the total in the books. Tested on both sides |
| Session | The access token (15 minutes) is held in memory only. The refresh token is an HttpOnly, SameSite=Strict cookie sent only to `/auth`. Refreshing is single-flight: the API rotates the token on each use and treats reuse as theft, so two parts of the page must never refresh at once. **This differs from TRD 9.3** (access token in a cookie plus a CSRF double-submit token) | The API authenticates every state-changing call by an `Authorization` header, which a forged cross-site form cannot send, so there is no ambient authority for CSRF to abuse. The design was built, attacked and tested in S3. A person who reloads the page is signed back in from the cookie (tested) |
| Content security policy | A fresh nonce on every request: only our own scripts may run, no inline scripts, connections only to this site and the API, no framing. Every page therefore renders per request (the root layout reads the request headers, and says why) | TRD section 11. Found the hard way: prerendered pages cannot carry a nonce, and the browser silently blocked them all |
| Navigation is a courtesy | The sidebar and buttons show only what the plan includes and the person may do (`GET /me/access`). Visiting a forbidden address shows a plain message, and the API refuses regardless | Nobody is offered something that will fail; nothing relies on hiding |
| Reload and links | `?next=` after login accepts only paths inside the app. Invoice share pages send no Referer, so the secret in their address does not leak | Open-redirect and referrer-leak rules |
| Failures in words | Every API error code maps to a sentence a person can act on; network failures say nothing was lost; our own failures show a reference to quote | Design notes, section 4 |
| Double taps | Forms run one submission at a time, and creating things carries an `Idempotency-Key`, so a repeated tap or retry on a bad connection cannot create two | Real networks |

## How it is tested

- Unit tests for the API client (refresh is shared by concurrent requests, a refusal is not retried, errors keep their field messages), the navigation rules, percentage and date handling, and the shared arithmetic against figures asserted in the API's own tests.
- Component tests for the shared library (labels, announced errors, statuses are words as well as colours).
- **Browser tests** with Playwright against the real API, a real database and a real browser: sign up, confirm the e-mail, log in, add a customer (with the duplicate warning), create and issue an invoice, record a payment, download the PDF, open the share link as a stranger, log out. Also: a wrong password and an unconfirmed e-mail, a weak password, a read-only colleague who is not offered to change anything and cannot reach the form by address, login redirects, and every main screen at 390 pixels wide with no sideways scroll and no serious accessibility violation (axe, WCAG 2.1 A and AA).
- Tests run with reduced motion, which the design switches animation off for, so scans never catch a fade half way.

## Added in S7b (part 1)

- **Plan and billing (design journey 2).** Plans with a monthly/yearly toggle; each card says what choosing it means (choose, upgrade, downgrade at renewal, switch period) using the same comparison the API makes. Checkout is two honest steps: raise the invoice and show the **exact** amount (an upgrade shows only the difference), then pay. Paystack returns to a page that waits for the signed confirmation and polls, and says plainly when it is still waiting ("you do not need to pay again"). The checkout shows no VAT line, because the API charges none yet (an open question for the Client, ADR 0010).
- **Quick sale.** Items, how it was paid, change from the amount handed over, a receipt PDF, and the day's takings. One idempotency key per sale, so a double tap records one sale.
- **Reports.** Profit and loss, balance sheet, trial balance, VAT summary and both ageing reports, each exportable to Excel and PDF; the numbers on screen are the API's, the same result the files are built from.
- **A development-only payment page.** With the fake provider outside production, checkout sends the browser to `/dev/fake-pay`, which pays through the same signed-webhook path a real payment takes. The API routes behind it answer 404 in production and with a real provider (tested). This lets a developer, and the browser tests, click through a whole checkout without Paystack keys.

## Found while building

- The key/value lists on the plan page were wrapped in extra elements the design's stylesheet does not expect, and overflowed a phone screen by 3 pixels. The mobile test caught it.

- The API did not expose `Content-Disposition` to the browser, so a downloaded PDF would have been named "download.pdf". Fixed and tested.
- The first mobile test passed while scanning the log-in page repeatedly, because the helper did not wait for the login to finish. Fixed, and the test now checks the address it is on.
- The API had no endpoint giving the web app the person's permissions, plan modules and subscription state. Added `GET /me/access`.

## Not in S7a

Quick sale, bills, payments, requisitions, waybills, banking and report screens, plan and billing screens, users and roles, approvals inbox, notifications and profile (S7b), the admin console and the public site shell (S7c). Dark mode and Arabic are out of scope for M3.

## Needs the Client's confirmation

1. The session approach above differs from the TRD's wording. It is the safer of the two for this API, but it is a change to the written design.
2. Whether Tailwind and Radix must be used for the later admin console and site, or the shared design library carries all three apps (recommended).
