# ADR 0017: The public site

Status: accepted · 11 November 2026 · applies to `apps/site`, `POST /public/enquiries`, and the site's browser tests

## Decisions

| Area | Decision | Why |
|---|---|---|
| Stack and design | Next.js 15 in `apps/site` on port 3002, using the same `@barakah/ui` stylesheet and components as the product, with a small stylesheet of its own for page layout | TRD section 4 allows sharing the design system. The site looks like the product that was approved |
| Pricing comes from plan data | The pricing page reads `GET /billing/plans`, the same data the product bills from, refreshed every five minutes. If the API cannot be reached it says prices are unavailable and offers the contact form, never a stale or invented price | PRD WEB-002. The v1 site showed a placeholder price |
| Contact and demo requests | A form posts to a new public endpoint, `POST /public/enquiries`, which stores the request in an `enquiries` table (migration 0014). Limited to 5 per ten minutes per address. A hidden field that only a robot fills in is silently ignored. The address is kept only as a hash. The application role can add rows but not read them; the platform role reads and marks them handled | PRD WEB-004 and WEB-005. Spam protection by rate limit and honeypot; a challenge (for example Turnstile) is still to be chosen |
| Browser access | The API's allowed browser origins are now the app and the site (`SITE_BASE_URL`). Cookie endpoints still insist on the app's origin | The site's form is the only thing that calls the API, and it carries no cookies |
| Content security policy | A nonce on every request, as in the app, so pages render per request. **This differs from the TRD's "statically generated"** | Next's own scripts are inline, and a strict policy needs a per-request nonce, which a prerendered page cannot carry. Pages are small; a CDN in front can still cache images and fonts. To revisit if the Lighthouse target (WEB-007) is missed |
| Financing disclosure | One sentence, shown wherever funding is mentioned: "Barakah Suite does not guarantee financing. Any decision to lend or invest is made by the finance provider." | PRD WEB-006 and FAP-010. **Wording to be approved by the Client** |
| No analytics, no cookies | The site sets no cookies and loads no analytics, so no consent banner is needed yet | PRD WEB-009 applies once analytics is added |

## Not done in this slice

- Editing page content from the admin console (WEB-001), the Resources section (WEB-008), and the other live-site pages (About, Institutions, Cooperatives, Partners, Terms of Use, Privacy Policy). Terms and privacy text must come from the Client or their lawyer.
- E-mailing the sales team when a request arrives. It needs the Client's sales address; until then requests wait in the table for the admin console to list.
- The page copy is a first draft written from the PRD and is for the Client to review.
- A Lighthouse run against the deployed site (WEB-007) waits for staging in S8.

## How it is tested

API tests: a request is stored with only a hash of the address, a robot gets thanks and nothing is kept, bad input and unknown fields are refused, the limit blocks the sixth request, only the app and the site may call from a browser, and the application role cannot read the table. Browser tests: every page reads, links to the product and passes the accessibility scan; the CSP header carries a nonce; pricing equals the live plan data monthly and yearly and each plan leads to sign-up; the contact form refuses bad input, then sends a request across origins; every page fits 390 pixels; the sitemap and robots file exist.
