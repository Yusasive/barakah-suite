# Full deployment guide

The one document to follow from "I have a repository" to "customers can sign up". It covers the **recommended production setup** (**everything on Render**; Netlify is an optional alternative for the public site), the **free demo variant**, **Google sign-in**, going live checks, releases, and troubleshooting.

> **What this was checked against.** Every command, file name and setting below was read from this repository (`render.yaml`, `render.paid.yaml`, `apps/*/netlify.toml`, `infra/docker/*`, `apps/api/src/config/env.ts`). The platform dashboards (Render, Netlify, Google Cloud, Paystack) change their wording from time to time, so treat button names as approximate. **Nothing here has been run on live Render, Netlify or Paystack yet**: expect to correct a step on the first real run, and fix this file when you do. The AWS alternative is in [first-deployment.md](first-deployment.md).

## Contents

1. [What you are deploying](#1-what-you-are-deploying)
2. [Choose your path](#2-choose-your-path)
3. [What you need before you start](#3-what-you-need-before-you-start)
4. [Plan your domains](#4-plan-your-domains-do-not-skip)
5. [Check the code first](#5-check-the-code-first)
6. [Make your secrets](#6-make-your-secrets)
7. [Set up e-mail, payments and Google](#7-set-up-e-mail-payments-and-google)
8. [Deploy the back end and apps on Render](#8-deploy-the-back-end-and-apps-on-render)
9. [The public site](#9-the-public-site)
10. [Connect the domains](#10-connect-the-domains)
11. [Go-live checklist](#11-go-live-checklist)
12. [Releasing, rolling back, backups](#12-releasing-rolling-back-backups)
13. [Troubleshooting](#13-troubleshooting)
14. [The free demo variant](#14-the-free-demo-variant)
15. [Before real customers](#15-before-real-customers)

---

## 1. What you are deploying

| Piece | What it is | Where it runs | Address |
| --- | --- | --- | --- |
| **API** | NestJS back end: accounts, ledger, billing, reports | Render (web service) | `api.example.com` |
| **Worker** | Same image, different command: sends e-mail and notifications, renews subscriptions | Render (worker) | none (not public) |
| **Business app** | `apps/web`: where customers work | Render (web service) | `app.example.com` |
| **Admin console** | `apps/admin`: platform staff only | Render (web service) | `admin.example.com` |
| **Public site** | `apps/site`: home, features, pricing, contact | Render (web service); Netlify also works | `example.com` |
| **Postgres 16** | The database | Render | private |
| **Redis (Key Value)** | Rate-limit counters | Render | private |

```
 browser ──► example.com        (Render: public site) ──┐
 browser ──► app.example.com    (Render: business app) ──┼──► api.example.com ──► Postgres
 browser ──► admin.example.com  (Render: admin console) ─┘            │               Redis
                                                       worker ────────┘ (e-mail, jobs)
```

The API and the worker are built from the **same Docker image** (`infra/docker/api.Dockerfile`); only the start command differs. Without the worker, **nobody receives any e-mail** (sign-up confirmation, password reset, invitations).

## 2. Choose your path

| Path | Use it for | Blueprint file | Cost | Caveats |
| --- | --- | --- | --- | --- |
| **A. Production, all on Render** (recommended) | Real customers | `render.paid.yaml`, copied over `render.yaml` | Paid instances | Follow sections 3 to 12 |
| **B. Free demo on Render** | Trying it out, showing it to someone | `render.yaml` (the default) | Free | Sleeps when idle; the **free database is deleted after 30 days**; no Shell, no worker, no pre-deploy step. See [section 14](#14-the-free-demo-variant) |
| **C. AWS (Terraform)** | If you must be on AWS | `infra/terraform` | AWS bill | [first-deployment.md](first-deployment.md). Not yet run |

Start with **B** if you only want to see it live, then redo it as **A** for real use. Never put real customers' data on B.

## 3. What you need before you start

**Accounts**

- [ ] GitHub (or GitLab) with this repository pushed
- [ ] [Render](https://render.com)
- [ ] [Netlify](https://netlify.com) (only if you would rather host the public site there; it is optional)
- [ ] A **domain name** you control, with access to its DNS settings
- [ ] E-mail sending: [ZeptoMail](https://www.zoho.com/zeptomail/), [Resend](https://resend.com) **or** Amazon SES (section 7)
- [ ] [Paystack](https://paystack.com) (card and bank payments)
- [ ] [Google Cloud](https://console.cloud.google.com) (only if you want "Continue with Google")

**On your computer:** Node 24 (`nvm use`), pnpm 9 (`corepack enable`), Docker Desktop, `openssl`, and `psql` is helpful.

**Decide now, because it is awkward to change later:** the domain, and where your passwords and secrets will live (use a password manager; never commit them or paste them into chat).

## 4. Plan your domains (do not skip)

The sign-in cookie is `SameSite=Strict`. Browsers treat `*.onrender.com` and `*.netlify.app` as **different sites**, so on those default addresses **every page reload signs the person out**. All four addresses must therefore be under **one domain you own**:

| Address | Serves | Set up on |
| --- | --- | --- |
| `example.com` (and `www`) | Public site | Render (or Netlify) |
| `app.example.com` | Business app | Render |
| `admin.example.com` | Admin console | Render |
| `api.example.com` | API | Render |

Replace `example.com` with your real domain everywhere below. Use `https://` for all of them. **Do not let anyone sign in until all four work.**

## 5. Check the code first

Before deploying, prove the code builds and passes on your machine.

```bash
pnpm install
cp .env.example .env
pnpm db:up
pnpm build
pnpm --filter @barakah/api migrate
pnpm typecheck && pnpm test          # API tests need the local Postgres and Redis from db:up
```

Optional but valuable: rehearse the exact production images and deploy order on a clean database (needs Docker, not Render):

```bash
docker build -f infra/docker/api.Dockerfile -t barakah-api:local .
infra/scripts/rehearse.sh            # must end with REHEARSAL PASSED
```

CI (`.github/workflows/ci.yml`) runs the same checks plus browser tests on every push to `main`.

## 6. Make your secrets

Run these on your own computer. Save every output in a password manager. **Do not commit them.**

```bash
openssl rand -base64 48   # JWT_SECRET
openssl rand -base64 48   # PLATFORM_JWT_SECRET  (must differ from JWT_SECRET, or the API refuses to start)
openssl rand -base64 32   # TOTP_ENC_KEY         (exactly 32 bytes)
openssl rand -hex 24      # run four times: passwords for the four database roles
```

> **`TOTP_ENC_KEY` is irreplaceable.** It encrypts everyone's two-step sign-in secrets. If you lose it or change it, everyone who turned on two-step sign-in is locked out. Back it up separately from the server.

The four database roles are `barakah_migrator`, `barakah_app`, `barakah_worker` and `barakah_platform`. The application never connects as the database administrator.

## 7. Set up e-mail, payments and Google

### E-mail (required: sign-up cannot work without it)

Production refuses the "log only" transport. Pick one (the API supports `ses`, `resend` and `zeptomail`):

| Option | Set these on the **API and worker** | Notes |
| --- | --- | --- |
| **Resend** (simpler; works where SMTP is blocked) | `EMAIL_TRANSPORT=resend`, `RESEND_API_KEY`, `EMAIL_FROM` | Verify your sending domain in Resend and add the DNS records it shows |
| **ZeptoMail** (the free `render.yaml` default; an HTTPS API) | `EMAIL_TRANSPORT=zeptomail`, `ZEPTOMAIL_API_KEY` (the Mail Agent's Send Mail Token), `EMAIL_FROM`, and `ZEPTOMAIL_API_URL` only if your account is not in the default data centre | Create a Mail Agent, verify your sending domain, and use the data centre address that matches where you sign in (`api.zeptomail.eu`, `.in`, `.com.au`, ...). Details: [render-free.md](render-free.md) |
| **Amazon SES** (the `render.paid.yaml` default) | `EMAIL_TRANSPORT=ses`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `EMAIL_FROM` | Verify the domain, request production access (out of the sandbox), and create an IAM user allowed only `ses:SendEmail` |

`EMAIL_FROM` looks like `Barakah Suite <no-reply@example.com>` and must be on the domain you verified. To use ZeptoMail or Resend with the paid layout, change `EMAIL_TRANSPORT` in `render.paid.yaml` and add the matching key entry (copy the pattern from `render.yaml`, which uses ZeptoMail).

### Paystack (required for paid plans)

Production refuses the fake payment provider. Use your **test** secret key first (`PAYSTACK_SECRET_KEY`). The Paystack adapter has **never run against the live service**: make one test-mode payment end to end before switching to live keys (section 11).

### Google sign-in (optional)

Skip this and the "Continue with Google" button simply stays hidden. To enable it:

1. Open **Google Cloud Console** → create or choose a project → **APIs & Services → OAuth consent screen**.
   - User type **External**. Fill in app name, support e-mail and developer e-mail.
   - Under **Authorized domains** add `example.com`.
   - Scopes: only the basic `openid`, `email`, `profile` (these need no Google verification).
   - **Publish the app** (move from "Testing" to "In production"). While it is in "Testing", only the test users you list can sign in.
2. **Credentials → Create credentials → OAuth client ID** → type **Web application**.
   - **Authorized redirect URIs**: add exactly `https://api.example.com/auth/google/callback` (character for character, `https`, no trailing slash). A mismatch gives `redirect_uri_mismatch`.
   - You do not need "Authorized JavaScript origins": the sign-in is done on the server.
3. Copy the **Client ID** and **Client secret**. You will paste them into Render in section 8.
4. For local development use a **separate** client with `http://localhost:3000/auth/google/callback`, so production and development never share a secret.

Three settings turn it on, all on the **API only**: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `API_BASE_URL` (`https://api.example.com`). The API refuses to start if only one of the ID/secret pair is set. Leaving both **empty** is fine and means "off".

## 8. Deploy the back end and apps on Render

### 8.1 Create the Blueprint

**First, make `render.yaml` the paid layout.** Render only reads a file named `render.yaml`, and in this repository that file is the free layout. Copy the contents of `render.paid.yaml` over `render.yaml`, commit, and push.

Then Render dashboard → **New → Blueprint** → pick the repository. Render creates the database, Redis, API, worker, business app, public site and admin console, then asks for each value marked `sync: false`. Enter the **final custom-domain URLs now**: the `NEXT_PUBLIC_*` values are baked into the app images at build time, so changing one later needs a rebuild.

| Value | Service(s) | What to enter |
| --- | --- | --- |
| `APP_BASE_URL` | api, worker | `https://app.example.com` |
| `ADMIN_BASE_URL` | api, worker | `https://admin.example.com` |
| `SITE_BASE_URL` | api, worker | `https://example.com` |
| `API_BASE_URL` | api | `https://api.example.com` |
| `JWT_SECRET`, `PLATFORM_JWT_SECRET`, `TOTP_ENC_KEY` | api, worker | from section 6 (**identical** on both) |
| `DATABASE_MIGRATOR_URL` | api | see 8.2 |
| `DATABASE_APP_URL`, `DATABASE_WORKER_URL`, `DATABASE_PLATFORM_URL` | api, worker | see 8.2 |
| `EMAIL_FROM` and the e-mail keys | api, worker | section 7 |
| `PAYSTACK_SECRET_KEY` | api, worker | your Paystack **test** key to start |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | api | section 7, or leave empty |
| `NEXT_PUBLIC_API_URL` | app, admin, site | `https://api.example.com` |
| `NEXT_PUBLIC_APP_URL` | app, site | `https://app.example.com` |
| `NEXT_PUBLIC_SITE_URL` | app, site | `https://example.com` |

Values you do **not** type: `REDIS_URL` is wired automatically from the Redis instance; `NODE_ENV`, `TRUST_PROXY_HOPS` (`1`, Render's proxy is one hop) and the payment provider are preset in the file.

### 8.2 The four database URLs

Open the database in Render and copy its **Internal Database URL**. It looks like `postgresql://barakah_admin:ADMINPW@dpg-abc123-a/barakah`. Keep the host and database name; change the user and password to each role and its password from section 6:

```
DATABASE_MIGRATOR_URL=postgresql://barakah_migrator:PW1@dpg-abc123-a/barakah
DATABASE_APP_URL=postgresql://barakah_app:PW2@dpg-abc123-a/barakah
DATABASE_WORKER_URL=postgresql://barakah_worker:PW3@dpg-abc123-a/barakah
DATABASE_PLATFORM_URL=postgresql://barakah_platform:PW4@dpg-abc123-a/barakah
```

**The first API deploy will fail at the migration step. That is expected**: the roles do not exist yet. Do 8.3, then redeploy.

### 8.3 Create the database roles (once)

1. In the database's **Access Control**, add **your own public IP**.
2. Copy the **External Database URL** and add `?sslmode=require` to the end.
3. From the repository on your computer:

```bash
cd apps/api
DATABASE_ADMIN_URL='postgresql://barakah_admin:ADMINPW@dpg-abc123-a.frankfurt-postgres.render.com/barakah?sslmode=require' \
BARAKAH_MIGRATOR_PASSWORD=PW1 BARAKAH_APP_PASSWORD=PW2 \
BARAKAH_WORKER_PASSWORD=PW3 BARAKAH_PLATFORM_PASSWORD=PW4 \
pnpm bootstrap
```

It prints `Roles created: ...`. The variable names must be exactly as shown (each role name in capitals plus `_PASSWORD`); an unset one is treated as an empty password and the command stops.

4. **Remove your IP** from Access Control again. Nothing outside Render needs the database.

### 8.4 Deploy, then seed and create the first staff account

Redeploy the API. Its **pre-deploy command** (`node dist/db/migrate-cli.js`) applies every migration before the new version takes traffic, including `0021_google_sign_in.sql`; if a migration fails, the release is not switched over. Wait until `https://<api service>.onrender.com/health/ready` is green, and confirm the worker, app, site and admin services also deployed.

Then open the API service's **Shell** tab:

```bash
node dist/billing/seed-cli.js
node dist/platform/admin/create-staff-cli.js --email you@example.com --name "Your Name"
```

- The second command prints a **password and an authenticator secret once**. Add the secret to an authenticator app and the password to your password manager. That is your admin console login.
- **Important: plan prices.** `seed-cli.js` inserts the **example** plans and prices from `apps/api/src/billing/plans.ts` (the Pricing page shows these exactly). The admin console does **not** yet have a plans screen (its working screens are milestone M5), and re-running the seed never changes plans that already exist. **Edit the prices in `plans.ts` and redeploy _before_ the first seed.** Changing them after real customers subscribe needs a new plan version in the database, so set them properly first.

## 9. The public site

**On Render (default).** Nothing more to do: the Blueprint already created the `barakah-site` service from `infra/docker/site.Dockerfile`, and you gave it its three `NEXT_PUBLIC_*` values in section 8. After its first deploy, `https://<site service>.onrender.com/` should show the home page.

The Pricing page asks the API for live plans at request time. If the API is unreachable it shows "Prices are not available right now" instead of a wrong price.

**On Netlify instead (optional).** Use this only if you prefer it for the public site; then delete the `barakah-site` service from the Blueprint (or suspend it). Full details: [netlify.md](netlify.md).

1. Netlify → **Add new site → Import an existing project** → choose the repository.
2. **Base directory:** `apps/site`. Leave build command and publish directory blank (read from `apps/site/netlify.toml`).
3. Set `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_APP_URL` and `NEXT_PUBLIC_SITE_URL` (same values as above) **before** the first build; they are baked in. Changing one later needs **Deploys → Trigger deploy → Clear cache and deploy site**.

## 10. Connect the domains

For each Render web service open **Settings → Custom Domains → Add**, then create the DNS record Render shows at your DNS provider:

| Render service | Domain |
| --- | --- |
| `barakah-api` | `api.example.com` |
| `barakah-app` | `app.example.com` |
| `barakah-admin` | `admin.example.com` |
| `barakah-site` | `example.com` and `www.example.com` |

For the root domain (`example.com`) a plain `CNAME` is not allowed, so use the `A`/`ALIAS`/`ANAME` record Render shows (some DNS providers call this "CNAME flattening"). Add `www` as well; Render redirects one to the other. If you chose Netlify for the site, add the domain there instead (**Domain management → Add a domain**).

TLS certificates are issued automatically (allow a few minutes after DNS is correct). Then go back to Google (if used) and confirm the redirect URI is exactly `https://api.example.com/auth/google/callback`.

## 11. Go-live checklist

Work through these in order. Do not announce anything until every line passes.

**Health and wiring**
- [ ] `https://api.example.com/health/ready` returns `{"status":"ok"}`
- [ ] `https://example.com` loads; **Pricing** shows the plans (proves site → API); the **Contact** form sends
- [ ] Browser developer tools: no red content-security-policy errors on any page

**Sign-up and sign-in** (at `https://app.example.com`)
- [ ] Sign up with a real e-mail. The confirmation e-mail **arrives** (proves e-mail and the worker)
- [ ] Click the link, sign in, then **reload the page**. You must stay signed in. If you are signed out, the domains are not all under one registrable domain (section 4)
- [ ] Sign in to `https://admin.example.com` with the staff account and an authenticator code
- [ ] Make a test invoice and open its shared link

**Google** (if enabled)
- [ ] The "Continue with Google" button **appears** on login and signup (it only appears when the API has the Google settings)
- [ ] A brand-new Google account lands on "Name your business", then on the dashboard
- [ ] An existing password account signs in with Google (same e-mail) and still works with its password
- [ ] An account with two-step sign-in on still asks for its code after Google

**Payments**
- [ ] In Paystack, set the webhook URL to `https://api.example.com/webhooks/paystack`
- [ ] Make one **test-mode plan payment** and one **test-mode invoice payment** (invoice payments need a bank account under **Settings → Company → Get paid online**). Both must complete
- [ ] Only then switch `PAYSTACK_SECRET_KEY` to the live key and redeploy

## 12. Releasing, rolling back, backups

**Release.** Turn on **Auto-Deploy** for the branch you linked (or deploy by hand). Every push redeploys the API and worker; the pre-deploy command runs migrations first. After changing any `NEXT_PUBLIC_*` value, use **Manual Deploy → Clear build cache & deploy** on the app, site and admin services.

**Migrations must be safe to run before the new code** (expand, then contract): add columns/tables in one release, use them in the next, remove old ones later. Never rename or drop something the running version still reads. See [deploy.md](deploy.md).

**Roll back.** On the service's **Events** page use **Rollback**. The database is **not** rolled back: migrations only add, so the previous code keeps working with the new schema. If a migration itself was wrong, write a new migration that fixes it forward.

**Backups.** Choose a Postgres plan with **point-in-time recovery** *before* real data goes in. Know how to restore ([restore-database.md](restore-database.md), written for AWS; the ideas carry over). Do one restore rehearsal into a scratch database.

**Rotating secrets.** See [rotate-secrets.md](rotate-secrets.md). Never rotate `TOTP_ENC_KEY` without a plan (section 6). Rotating `JWT_SECRET` is safe: sessions renew transparently.

**Watch it.** Add an uptime check on `https://api.example.com/health/ready` (a free monitor is fine) and turn on Render's service-failure notifications.

## 13. Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| **Signed out on every reload** | The apps are on `*.onrender.com` / `*.netlify.app`, or the domains are not under one registrable domain. Use custom domains (section 4) |
| API exits at start with `Invalid environment: ...` | The message names the setting. Common: missing secret; `PLATFORM_JWT_SECRET` equals `JWT_SECRET`; `TOTP_ENC_KEY` not 32 bytes base64; only one of `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` set; `EMAIL_TRANSPORT=log` in production |
| First deploy fails at migration | Roles not created yet: do 8.3. Or a database URL has the wrong user/password |
| `relation "..." does not exist` | Migrations did not run. Check the pre-deploy log, and that `DATABASE_MIGRATOR_URL` is set |
| No e-mail arrives | Worker not running, or `EMAIL_FROM` is not on a verified domain, or SES is still in the sandbox. Read the worker's log |
| Browser: "blocked by CORS" | `APP_BASE_URL`, `ADMIN_BASE_URL` or `SITE_BASE_URL` on the API does not **exactly** match the page's address (scheme, subdomain, no trailing path) |
| Pricing says "Prices are not available" | The site cannot reach the API: check `NEXT_PUBLIC_API_URL`, that the API is up, and that the plans were seeded |
| App talks to the wrong API / `localhost` | A `NEXT_PUBLIC_*` value was set after the build. Fix it and redeploy with **Clear build cache** |
| **Google button is missing** | The API does not have both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, or was not redeployed. Check `https://api.example.com/auth/providers` returns `{"google":true}` |
| Google error `redirect_uri_mismatch` | The URI in Google Cloud is not **exactly** `${API_BASE_URL}/auth/google/callback` |
| Google error `access_denied` / "app not verified" for others | The consent screen is still in "Testing": publish it (section 7) |
| Back from Google but not signed in | The apps are not under one registrable domain, or the browser blocks cookies (section 4) |
| Google user cannot accept a team invitation with a password | By design, they have no password: they sign in with Google, then use **Join as ...** on the invitation page |
| `403` on Paystack webhook | Wrong webhook URL, or the secret key does not match the account sending it |
| Render free: first request takes ~30 s | The service was asleep (free plan only) |

## 14. The free demo variant

`render.yaml` is the free layout, so just create the Blueprint as normal. It creates the API, business app, public site and admin console with free Postgres and Redis. Differences you must know:

- **Four web services sleep when idle** (API, app, site, admin); the first request after a pause is slow.
- **The free database is deleted after 30 days.** Export anything you want to keep.
- **No Shell**: the API applies migrations itself at start (its start command is `node dist/start.js`, which applies new migrations and then starts the API). Plans and the first staff account therefore cannot be created from a Render shell: run the seed and `create-staff` **from your own computer** against the database's External URL (add your IP in Access Control, set `DATABASE_MIGRATOR_URL` / `DATABASE_PLATFORM_URL`, run `pnpm --filter @barakah/api seed:plans` and `pnpm --filter @barakah/api platform:create-staff ...`, then remove your IP).
- **No worker**: the API runs the background jobs itself (`JOBS_ENABLED=true`) while it is awake, so e-mail may be delayed until someone wakes it.
- E-mail uses **ZeptoMail** in this file (`ZEPTOMAIL_API_KEY`).
- The custom-domain rule (section 4) still applies, and custom domains are free on Render.

**The complete step-by-step for this variant is [render-free.md](render-free.md).**

## 15. Before real customers

- [ ] All four custom domains work over `https` and sign-in survives a reload
- [ ] You can restore the database (you tried it once)
- [ ] `TOTP_ENC_KEY` and all other secrets are stored in a password manager, not only on the server
- [ ] The Postgres plan has point-in-time recovery; Redis has `noeviction` (the Blueprint sets it)
- [ ] Real plan prices are set (section 8.4) and the Pricing page shows them
- [ ] Paystack is on **live** keys after a successful test-mode payment, with the webhook set
- [ ] The staff account has its authenticator secret saved; consider creating a second staff account
- [ ] Google consent screen is published and the redirect URI matches production
- [ ] An uptime monitor and failure notifications are on
- [ ] Terms of service and privacy notice pages exist (the sign-up form says "you agree to the terms of service and privacy notice")
- [ ] You have read [rotate-secrets.md](rotate-secrets.md) and know who can do it
