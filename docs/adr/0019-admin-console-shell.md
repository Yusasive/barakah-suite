# ADR 0019: The admin console shell (platform realm)

Status: accepted · 12 November 2026 · applies to migration `0015_platform_realm.sql`, `apps/api/src/platform/admin` and `apps/admin`

The M3 build plan lists "admin console shell" under S7. The PRD and TRD place the working admin console (companies, KYC, plans, agents, finance, support, broadcasts, audit) in M5. This slice builds only the **shell**: the separate staff sign-in and the console frame. It is what lets the M5 screens be built on a realm that already isolates staff from businesses.

## Decisions

| Area | Decision | Why |
|---|---|---|
| Separate realm | Staff live in `platform_users` and `platform_sessions`. The role every business request runs as (`barakah_app`) has **no grants** on them | A bug in business code cannot read staff credentials. TRD 5.5 |
| Database role | Staff requests use their own connection as `barakah_platform`, which can read across businesses (existing read-only policies) and write only the two staff tables | The admin console must see every business and may change none of their data directly |
| Tokens | Separate signing key (`PLATFORM_JWT_SECRET`, which must differ from `JWT_SECRET`), issuer and audience. 15-minute access token held in memory | A business token cannot pass as a staff token, or the reverse. Tested both ways |
| Sign-in | Password, then a six-digit authenticator code. **Always** both: no staff account without two-step | TRD 11.2: mandatory for platform staff |
| Staff creation | No sign-up. `platform:create-staff` creates an account and prints a generated password and authenticator secret once | There is no one to approve a staff sign-up, and a public route to create staff is the wrong shape |
| Lockout and replay | Five failures lock the account for 15 minutes (counted in the database). A code works once. Wrong password and unknown e-mail give the same answer, with equal work | Same rules as business users (ADR 0003) |
| Sessions | Refresh token in an HttpOnly, SameSite=Strict cookie scoped to `/admin/auth`, stored only as a hash, rotated on every use. Using a spent token ends the whole sign-in. 30-minute idle limit on the server, 12 hours absolute | TRD 11.2: idle 30 minutes for the platform realm |
| Idle sign-out | The console signs staff out after 15 minutes without input, warning a minute before | PRD AUTH-008 asks for 15 minutes on the admin console; the server's 30 is the outer limit |
| Disabled staff | Checked on every request, so a disabled account loses access at once, not when its token expires | A leaver must not keep access for up to 15 minutes |
| Origin | Cookie endpoints accept browser requests only from `ADMIN_BASE_URL` | Defence in depth beside SameSite |
| Switched off by default | The realm is on only when `DATABASE_PLATFORM_URL` **and** `PLATFORM_JWT_SECRET` are set. Otherwise every `/admin` route answers 404 | Staging already passes the database URL; a missing secret must not stop the API starting |
| Overview | Four real counts (businesses, people, subscriptions by status, requests waiting) read through the platform role | Shows the realm working end to end without building M5 screens |

## Not done in this slice (tracked)

- **Every working section.** Companies, KYC, plans, agents, finance, funding, support, broadcasts, audit and settings are present in the sidebar, marked "Soon", with what staff will do there. They arrive in M5.
- **Recovery codes and self-service authenticator reset.** A staff member who loses their authenticator needs `platform:create-staff --reset`. Recovery codes arrive with staff management in M5.
- **Staff roles do nothing yet.** `super_admin`, `support`, `kyc_reviewer` and `finance` are stored and shown, but no screen is gated by them until there are screens.
- **A platform audit trail.** The tenant audit log is per business. Platform sign-ins are written to the application log; a platform audit table arrives with the audit screen (M5).
- **IP allow-list** (TRD 11.2 "option") and **per-IP throttling of the code step by account**. The sign-in routes are rate limited by e-mail and address.
- **Two tabs and renewal.** A renewal token is spent on use. Two tabs renewing at the same instant can end the sign-in; the console renews single-flight within a tab and renews rarely (every 13 minutes), so this is unlikely but possible.
- **Deployment.** `infra/docker/admin.Dockerfile` builds the image and CI builds it. The Terraform for staging does not yet run it, set `PLATFORM_JWT_SECRET`, or give it an address.

## How it is tested

API (`apps/api/test/platform-auth.test.ts`): both steps are needed and only the second issues a session; wrong password and unknown e-mail are indistinguishable; a code works once; five failures lock the account; renewal rotates and a replayed token ends the sign-in; logout ends it; a foreign origin is refused; a disabled account loses access at once; a business token is not a staff token and the reverse; the business role cannot read or write the staff tables; the staff role cannot write business data; the realm is absent when not configured.

Browser (`apps/web/e2e/admin-console.spec.ts`), against the real command and a real authenticator code: sign in, reload, sign out; wrong password and wrong code refused; business and staff logins do not open each other's apps; signed-out visitors go to the sign-in page; phone layout and accessibility; idle warning then sign-out.
