# Barakah Suite: Design notes (Milestone 2)

Version 0.2 · 7 November 2026 · Developer: Yusuf Abdullahi Temidayo · Client: MTECH Noble Hub International Ltd.

## 1. What is in this delivery

| Item | Where |
|---|---|
| Design system: tokens, components, display rules | `index.html`, `assets/tokens.css`, `assets/components.css` |
| Clickable prototype, 4 journeys and an index of every screen | `prototype.html` |
| 82 screens (business app, admin console, auth, states) | `screens/` |
| Logo mark (SVG) and icon set (Lucide) | `assets/icons.js` |
| Design notes (this file) | `DESIGN_NOTES.md` |

**How to view:** open `prototype.html` in a browser. All data is sample data, nothing is saved, and prices and nisab values are examples for review only. On a phone, open the same files from a shared link.

**Format.** The Milestone Plan says "Figma file or equivalent". The design is delivered as working HTML and CSS, so the client sees real behaviour (calculations, validation, state changes), and the same tokens and patterns carry into the build in Milestone 3. A Figma export can be provided on request as a change.

## 2. Design direction

Calm, editorial and trustworthy, following Visual Guidelines v1.2.

- **Colour.** Barakah Green `#1F6B45` leads. Barakah Yellow `#D5B523` is an accent fill with dark text only, never text on white. The gradient appears on the logo and key moments only.
- **Type.** Poppins in Light, Regular, Medium, SemiBold, Bold. Base size 15px for dense screens, 16px for inputs so phones do not zoom.
- **Depth and motion.** Layered soft shadows, cards that lift on hover, gradient primary buttons, a blurred sticky top bar, and a short entrance rise on page load. All motion turns off for people who prefer reduced motion.
- **Logo and icons.** The supplied brand mark, redrawn as SVG, and Lucide icons (ISC licence) throughout navigation, stats and empty states.
- **Texture and glass.** The geometric pattern appears only on hero and sign-in backgrounds, never behind data. Glass effects are reserved for floating panels.
- **Dark mode** is out of scope for this phase.

## 3. Rules that apply everywhere

**Money.** Naira symbol, thousands separators, two decimals, tabular figures, right aligned in tables. Negatives use a minus sign and the danger colour. Other currencies show their code. Charts may abbreviate (2.5M), tables never do.

**Dates.** `7 Nov 2026`, 24-hour time in West Africa Time. Hijri dates appear as secondary text on zakah, hawl and due-date screens. The user can shift a Hijri date by one day for local moon sighting, and both dates are always stored.

**Status.** Always colour plus a word. Status values come from one list so the form, the filter and the data never disagree.

**Forms.** Label above, hint below, error replaces the hint. Errors say what to do. Phone numbers are text.

**Approvals and separation of duties.** The person who prepares a payroll run, payment or journal cannot approve it. The Approve button is disabled with an explanation.

**Plan gating.** A module outside the plan stays visible and opens an upgrade screen (`upgrade-prompt.html`) that says what the module does and who can change the plan.

## 4. States

Every main screen is designed for these states. Examples are in the prototype index under "Empty, loading and error states".

| State | Pattern | Example |
|---|---|---|
| Empty | Icon, one sentence on what goes here, one primary action | `accounting-invoices-empty.html` |
| Loading | Skeleton shapes for known layouts, spinner for actions, `aria-busy`. Long reports run in the background and notify | `accounting-reports-loading.html` |
| Validation error | Inline, next to the field, plus an alert at the top for blocking rules | `inventory-stock-entry.html`, `accounting-journals.html` |
| Business-rule block | Alert that names the rule and the ways forward | `islamic-disbursements.html` (restricted fund) |
| No permission (403) | Names who has access and how to ask | `error-forbidden.html` |
| Server error | Plain message, nothing lost, request reference to quote | `error-server.html` |
| Offline or slow | Drafts kept on the device, posting disabled until connected | `error-offline.html` |
| Session expiring | Warning before sign-out when there are unsaved changes | `session-expiring.html` |
| Locked or closed | Closed periods and finalised records explain how to correct (reverse, not edit) | `accounting-periods.html` |

## 5. Responsive rules

- Breakpoints: the sidebar collapses to a menu button below 860px. Two-column layouts become one column below 960px.
- Minimum touch target 44px. Tables scroll horizontally inside their own container, never the page.
- No horizontal page scroll at 390px width on any screen (checked automatically).
- Layout uses CSS logical properties (`inline`, `block`) so right-to-left Arabic can be added later without redesign. Numerals and amounts do not mirror.

## 6. Accessibility

Target: WCAG 2.1 AA.

| Check | Result |
|---|---|
| Colour contrast, text and key UI pairs | 18 of 18 pairs pass (`tools/contrast.py`) |
| Automated axe-core scan (WCAG 2.1 A and AA rules) | 0 violations across 82 screens, the component kit and the prototype index (`tools/a11y.py`) |
| No horizontal overflow at 390px | Pass on 82 screens, the component kit and the prototype index (`tools/check.py`) |
| Keyboard order, focus ring, dialogs trap focus, tabs are links or buttons with correct roles | Built in. Manual walkthrough still to be done |
| Screen reader pass (VoiceOver, TalkBack) | Not yet done |
| Reduced motion respected | Yes |

Automated tools find only part of the problems. A manual keyboard and screen reader review of the four journeys should happen before Milestone 3 is accepted.

## 7. Screens to requirements

| Area | Screens | PRD |
|---|---|---|
| Sign up, verify, login, two-factor, reset, invitation | `auth-*` | AUTH-001 to 011 |
| Onboarding | `onboarding` | AUTH-013, TRD 5.6 |
| Dashboard, approvals, notifications, support, profile | `dashboard`, `approvals`, `notifications`, `support-tickets`, `profile` | WF-003, NOTIF, AUTH-009 |
| Plans, checkout, billing history | `billing-*` | BILL-001 to 011 |
| Users, roles, company, branches | `settings-*` | RBAC, AUTH-013/014 |
| Accounting | `accounting-*` | ACC-001 to 107 |
| Inventory, HR, payroll, CRM, assets, projects | `inventory-*`, `hr-*`, `payroll-*`, `crm-*`, `assets-*`, `projects-*` | INV, HR, PAY, CRM, FA, PRJ |
| Zakah, funds, waqf, qard hasan | `islamic-*` | ZAK, FUND |
| Readiness, funding, investments, KYC | `funding-*`, `kyc-submit` | FIN, FAP, INVST, AUTH-016 |
| Admin console | `admin-*` | ADM |

## 8. Not covered in this milestone

Dark mode, illustration and brand redesign, marketing page design beyond the public site shell (the landing, pricing and contact pages are designed in Milestone 3 with the public site), and animation films. Figures on screens, including plan prices, nisab values and the sample tax rows, are examples to be replaced with confirmed data in later milestones.

## 9. For the build (Milestone 3)

- Tokens map to Tailwind theme values; components map to shadcn/ui and Radix primitives in the shared `ui` package, as set out in the TRD.
- The generator in `tools/gen/` exists only to produce this prototype. It is not part of the product.
- Re-run `tools/check.py` and `tools/a11y.py` after any design change.
