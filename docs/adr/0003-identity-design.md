# ADR 0003: Identity, sessions and two-factor

Status: accepted · 7 November 2026 · applies to migration `0003_identity.sql` and `apps/api/src/auth`

## Decisions

| Area | Decision | Why |
|---|---|---|
| Who can read the users table | Row-level security: a request sees its own row, the one row matching the e-mail being signed in, and colleagues in the current company. The TRD treated users as a global table with no protection | Password hashes and two-factor secrets are the most sensitive data we hold. A bug in tenant code must not be able to read them |
| Listing a person's companies at login | Read-only policies keyed on a transaction-local user id (`app.user_id`), not a privileged database function | No bypass of row-level security anywhere. Writes still need the company context |
| Access tokens | HS256 JWT, 15 minutes, audience `barakah-app`. Held in memory by the client | Short life limits damage if one leaks |
| Refresh tokens | 256-bit random, stored only as a SHA-256 hash, in an HttpOnly, Strict, `/auth`-scoped cookie. Rotated on every use | Not readable by scripts, not sent by other sites |
| Theft detection | Presenting an already-rotated token revokes the whole session family. A second use within 10 seconds (two tabs) is asked to retry instead | Catches stolen tokens without signing out people who open two tabs |
| Passwords | Argon2id (19 MiB, 2 iterations). At least 10 characters, letters and digits, not a common password, not containing the e-mail name | PRD AUTH-005 and the sign-up screen |
| Account enumeration | Login, forgot-password and resend-verification give the same answer whether or not the account exists, including equal work for unknown e-mails. Registration does say when an e-mail is taken | Users need that message to sign up |
| Lockout | Five wrong passwords or codes lock the account for 15 minutes. Counted in the database, so it survives restarts and works across servers | PRD AUTH-004 |
| Two-factor | TOTP written in-house against the RFC 4226 and 6238 test vectors, no dependency. Secret encrypted with AES-256-GCM. Accepted code step is stored so a code works once. Ten single-use recovery codes, stored hashed | Small, fully tested, easy to audit |
| Sign-up retries | Idempotent on a request id. A unique index on the lower-cased e-mail settles simultaneous sign-ups | Safe to retry on slow mobile networks |
| Default access | Every route needs a token unless marked `@Public()` | A forgotten decorator fails closed |
| E-mail | Behind an `EmailSender` port. Development logs the link. Production adapter (SES) is added with infrastructure | Business code does not depend on a provider |

## Not done yet (tracked)

- **Rate limiting by IP and by e-mail** (TRD 5.7). Account lockout exists, but request-rate limiting needs Redis and is built with the access-control slice.
- **Roles carry no permissions yet.** The Owner membership exists; permission checks arrive in slice S4.
- **Audit log entries** for sign-in, failed sign-in and password changes arrive with the audit log (S4). Security events are logged to the application log meanwhile.
- **Real e-mail delivery** arrives with the AWS staging environment (S8).
- **Platform (admin) sign-in** is a separate realm and is built with the admin console.
