# Deploy everything on Render's free plan

Step by step, from nothing to a working demo. You get **four free web services** (API, business app, public site, admin console) plus **free Postgres and free Redis**, all from one Blueprint: [render.yaml](../../render.yaml).

> **This is for trying the product and demos. Do not put real customers' data on it.** The free database is **deleted after 30 days**, services **sleep when idle**, and there is no background worker. Read [What the free plan does to you](#what-the-free-plan-does-to-you) before you start. For real customers use the paid layout: [full-deployment-guide.md](full-deployment-guide.md).
>
> **Honesty note.** Every command and setting here was read from this repository. The steps have **not been run on live Render yet**, and Render's dashboard wording and free-plan rules change, so check [Render's pricing page](https://render.com/pricing) and expect to correct a step on your first run.

## What you will end up with

| Render service | Type | Address | What it is |
| --- | --- | --- | --- |
| `barakah-api` | Web (free) | `api.example.com` | The back end. Runs migrations and background jobs itself |
| `barakah-web` | Web (free) | `app.example.com` | The business app |
| `barakah-site` | Web (free) | `example.com` | The public site (home, features, pricing, contact) |
| `barakah-admin` | Web (free) | `admin.example.com` | Staff console |
| `barakah-db` | Postgres (free) | private | The database |
| `barakah-redis` | Key Value (free) | private | Rate-limit counters |

There is **no worker service**: the API runs the background jobs (e-mail queue, notifications, subscription renewals) while it is awake (`JOBS_ENABLED=true`).

---

## Step 0. What you need first

- [ ] **A domain you own** (a few dollars a year). Custom domains are free on Render. **This is not optional.** The sign-in cookie is `SameSite=Strict`, and every `*.onrender.com` address counts as a different site, so on those addresses **everyone is signed out on every page reload**. You need four names under one domain: `example.com`, `api.example.com`, `app.example.com`, `admin.example.com`.
- [ ] **GitHub** with this repository pushed.
- [ ] **Render** account, connected to GitHub.
- [ ] **ZeptoMail** account (Zoho's transactional e-mail; it has a free trial allowance, so check its current pricing). Render's free plan blocks SMTP, so the API sends through ZeptoMail's web API, not SMTP. In ZeptoMail: create a **Mail Agent**, **add and verify your sending domain** (it shows DNS records to add), and copy the agent's **Send Mail Token** (Mail Agents → your agent → **SMTP/API** tab → **API**). Note the web address you sign in at (`zeptomail.zoho.com`, `.eu`, `.in`, ...): it tells you your data centre (Step 2). Prefer Resend? It also works: use `EMAIL_TRANSPORT=resend` and `RESEND_API_KEY` instead.
- [ ] **Paystack** test keys (free). Production refuses the fake payment provider, so use the **test secret key**.
- [ ] *(Optional)* a **Google Cloud** project, for "Continue with Google" (free). Skip it and the button stays hidden.
- [ ] On your computer: **Node 24** (`nvm use`), **pnpm 9** (`corepack enable`), and `openssl`. Run `pnpm install` once in the repository (the one-off database commands below run from your computer).

Replace `example.com` with your real domain everywhere below.

## Step 1. Make your secrets

Run these on your computer. Save every output in a password manager. **Do not commit them.**

```bash
openssl rand -base64 48   # JWT_SECRET
openssl rand -base64 48   # PLATFORM_JWT_SECRET  (must differ from JWT_SECRET)
openssl rand -base64 32   # TOTP_ENC_KEY         (exactly 32 bytes)
openssl rand -hex 24      # run FOUR times: PW1, PW2, PW3, PW4 (database role passwords)
openssl rand -hex 32      # CRON_SECRET          (optional: the morning wake-up, Step 10)
```

Name the four passwords so you can tell them apart: **PW1** migrator, **PW2** app, **PW3** worker, **PW4** platform.

## Step 2. Create the Blueprint

Render dashboard → **New → Blueprint** → choose the repository (and the branch that has this file) → continue. Render reads `render.yaml` at the root of the repository, and in this repository **`render.yaml` is the free layout**, so there is no file to choose.

Render creates the six resources and asks for each value marked `sync: false`. Fill them in like this (the addresses are the **final** ones: the `NEXT_PUBLIC_*` values are baked into the app images at build time, so changing one later means a rebuild):

| Value | Service | What to enter |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | web, site, admin | `https://api.example.com` |
| `NEXT_PUBLIC_APP_URL` | web, site | `https://app.example.com` |
| `NEXT_PUBLIC_SITE_URL` | web, site | `https://example.com` |
| `APP_BASE_URL` | api | `https://app.example.com` |
| `ADMIN_BASE_URL` | api | `https://admin.example.com` |
| `SITE_BASE_URL` | api | `https://example.com` |
| `API_BASE_URL` | api | `https://api.example.com` |
| `JWT_SECRET`, `PLATFORM_JWT_SECRET`, `TOTP_ENC_KEY` | api | from Step 1 |
| `EMAIL_FROM` | api | `Barakah Suite <no-reply@example.com>` (on your verified ZeptoMail domain) |
| `ZEPTOMAIL_API_KEY` | api | the Mail Agent's Send Mail Token (paste it with or without its `Zoho-enczapikey ` prefix) |
| `ZEPTOMAIL_API_URL` | api | leave **empty** for the default US/global data centre. Otherwise your region's address: EU `https://api.zeptomail.eu/v1.1/email`, India `https://api.zeptomail.in/v1.1/email`, Australia `https://api.zeptomail.com.au/v1.1/email`, Japan `https://api.zeptomail.jp/v1.1/email`, Saudi `https://api.zeptomail.sa/v1.1/email`, Canada `https://api.zeptomail.ca/v1.1/email` |
| `PAYSTACK_SECRET_KEY` | api | your Paystack **test** key |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | api | from Step 7, or **leave empty** to keep Google off |
| `DATABASE_MIGRATOR_URL`, `DATABASE_APP_URL`, `DATABASE_WORKER_URL`, `DATABASE_PLATFORM_URL` | api | **a placeholder for now** (type `fill-in-later`). The real values need the database's address, which does not exist until the Blueprint creates it. You set them in Step 3 |

Finish creating the Blueprint. **Expect the API's first deploy to fail.** That is normal: it has no database URLs and the database roles do not exist yet.

## Step 3. Point the API at the database

1. Wait until `barakah-db` shows **Available**.
2. Open it and copy two addresses:
   - the **Internal Database URL**, like `postgresql://barakah_admin:ADMINPW@dpg-abc123-a/barakah`
   - the **External Database URL** (host ends in `.render.com`), used in Step 4 only.
3. Open **`barakah-api` → Environment** and replace the four placeholders. Keep the host and database name from the Internal URL; change only the user and password:

```
DATABASE_MIGRATOR_URL=postgresql://barakah_migrator:PW1@dpg-abc123-a/barakah
DATABASE_APP_URL=postgresql://barakah_app:PW2@dpg-abc123-a/barakah
DATABASE_WORKER_URL=postgresql://barakah_worker:PW3@dpg-abc123-a/barakah
DATABASE_PLATFORM_URL=postgresql://barakah_platform:PW4@dpg-abc123-a/barakah
```

4. **Save** (Render offers to redeploy; let it, it will still fail until Step 4).

## Step 4. Create the database roles (once, from your computer)

The free plan has no Shell, so this runs from your computer against the database's public address. The application never connects as the administrator; this one-time command creates the four roles.

1. On the database's **Access Control** page, **add your own public IP address** (search "what is my IP").
2. Take the **External Database URL** and add `?sslmode=require` to the end.
3. From the repository on your computer:

```bash
cd apps/api
DATABASE_ADMIN_URL='postgresql://barakah_admin:ADMINPW@dpg-abc123-a.frankfurt-postgres.render.com/barakah?sslmode=require' \
BARAKAH_MIGRATOR_PASSWORD=PW1 BARAKAH_APP_PASSWORD=PW2 \
BARAKAH_WORKER_PASSWORD=PW3 BARAKAH_PLATFORM_PASSWORD=PW4 \
pnpm bootstrap
```

It prints `Roles created: ...`. The variable names must be exactly as shown, and each password at least 16 characters (the `openssl rand -hex 24` ones are 48).

4. **Keep your IP in Access Control for Step 5**, then remove it.

## Step 5. Start the API, then seed plans and create the first admin

1. In Render open **`barakah-api` → Manual Deploy → Deploy latest commit**. As it starts it applies every database migration, then listens. Wait for `https://<api service>.onrender.com/health/ready` to answer `{"status":"ok"}`.
2. **Seed the plans** (still from `apps/api`, using the external address and the **migrator** role):

```bash
DATABASE_MIGRATOR_URL='postgresql://barakah_migrator:PW1@dpg-abc123-a.frankfurt-postgres.render.com/barakah?sslmode=require' \
pnpm seed:plans
```

These are **example** plans and prices (they are what the Pricing page shows). That is fine for a demo. To change them, edit `apps/api/src/billing/plans.ts` and commit **before** this step: re-running the seed never changes plans that already exist.

3. **Create your admin console login** (prints a password and an authenticator secret **once**):

```bash
DATABASE_APP_URL='postgresql://barakah_app:PW2@dpg-abc123-a.frankfurt-postgres.render.com/barakah?sslmode=require' \
DATABASE_PLATFORM_URL='postgresql://barakah_platform:PW4@dpg-abc123-a.frankfurt-postgres.render.com/barakah?sslmode=require' \
JWT_SECRET='(the same JWT_SECRET)' TOTP_ENC_KEY='(the same TOTP_ENC_KEY)' \
pnpm platform:create-staff --email you@example.com --name "Your Name"
```

Put the authenticator secret in an authenticator app and the password in your password manager.

4. **Now remove your IP** from the database's Access Control. Nothing outside Render needs the database.

## Step 6. Attach your domains

For each service open **Settings → Custom Domains → Add** and then create the DNS record Render shows at your DNS provider:

| Service | Domain |
| --- | --- |
| `barakah-api` | `api.example.com` |
| `barakah-web` | `app.example.com` |
| `barakah-admin` | `admin.example.com` |
| `barakah-site` | `example.com` and `www.example.com` |

For the root domain (`example.com`) a plain `CNAME` is not allowed, so use the `A`/`ALIAS`/`ANAME` record Render shows. Certificates are issued automatically (allow a few minutes after DNS is right).

Also add the **ZeptoMail DNS records** (SPF and DKIM) at your DNS provider if you have not, and wait until ZeptoMail shows the domain as verified. Without that, sign-up e-mails will not be delivered.

## Step 7. Google sign-in (optional)

Skip this and the button stays hidden. To turn it on (free):

1. Google Cloud Console → **APIs & Services → OAuth consent screen** → User type **External**. Fill in the app name and e-mails, add `example.com` under **Authorized domains**, keep scopes to the basic `openid`, `email`, `profile`, and **Publish** the app (while it is in "Testing" only listed test users can sign in).
2. **Credentials → Create credentials → OAuth client ID → Web application**. Under **Authorized redirect URIs** add exactly `https://api.example.com/auth/google/callback`.
3. Copy the client ID and secret into **`barakah-api` → Environment** as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (and make sure `API_BASE_URL` is `https://api.example.com`). Save; the API redeploys.
4. Check `https://api.example.com/auth/providers` returns `{"google":true}`, then reload the login page: the button appears.

## Step 8. Paystack (test mode)

In the Paystack dashboard set the webhook URL to `https://api.example.com/webhooks/paystack`. Make one **test plan payment** and one **test invoice payment** (connect a test bank account under **Settings → Company → Get paid online**). Because the API sleeps, Paystack may need to retry a webhook that arrives while it is waking: that is normal.

## Step 9. Check everything works

Open all four addresses first so every service is awake (each wakes separately, up to a minute).

- [ ] `https://api.example.com/health/ready` returns `{"status":"ok"}`
- [ ] `https://example.com` loads, **Pricing** shows the plans, the **Contact** form sends
- [ ] At `https://app.example.com` sign up, and the confirmation e-mail **arrives** (proves ZeptoMail and the in-process jobs). Click it, sign in, then **reload several times**: you must stay signed in. If you are signed out, the four addresses are not on one domain
- [ ] `https://admin.example.com` accepts the staff login with an authenticator code
- [ ] *(If enabled)* "Continue with Google" works for a new and an existing account
- [ ] Make a test invoice and open its shared link
- [ ] **Write the database expiry date in your calendar** (30 days from the day it was created)

---

## Step 10. The morning wake-up (HR reminders)

HR reminders are sent by a background job: appraisal deadlines coming up and missed, plan review dates, and KPI deadlines.
On the free plan that job runs inside the API, so it only runs while the API is awake. It catches up when the API wakes up,
and it never sends the same reminder twice. But if nobody opens the app for a day, that day's reminders wait.

To send them on time, have a free scheduler wake the API **once each morning**:

1. In Render, open **barakah-api → Environment**, add `CRON_SECRET` with the value you made in Step 1, and save.
2. Create a free account at [cron-job.org](https://cron-job.org) (or any scheduler that can send a POST with a header).
3. Add a job:
   - **URL:** `https://YOUR-API-ADDRESS/internal/jobs/run`
   - **Method:** POST
   - **Header:** `x-cron-secret` = your `CRON_SECRET`
   - **Schedule:** once a day, early morning Lagos time (for example 07:00, Africa/Lagos)
4. Run it once by hand. A good answer is `200` with a count of reminders, for example
   `{"hr":{"companies":1,"appraisals":0,"plans":0,"kpis":0},"billing":{...}}`. A `404` means `CRON_SECRET` is not set on the
   API, and a `403` means the header does not match.

**Once a day, not more.** Each call keeps the API awake for about 15 minutes, about 8 hours a month in total, well inside
the free allowance. Calling it every few minutes would keep it awake all month and use the allowance up (see below).

The call also runs the subscription housekeeping. Calling it twice by mistake is harmless.

## What the free plan does to you

These are Render's free-plan rules **as I know them**; check Render's current pricing page, because they change.

- **Sleeping.** A free service stops after about 15 minutes without traffic and takes up to a minute to wake. The first page after a quiet spell is slow, and each of the four services wakes separately.
- **A shared monthly allowance.** Free web services share roughly **750 instance-hours a month** across your workspace. One service awake all month uses about 720, so **four cannot all stay awake all month**. Do not run an "uptime pinger" to keep them awake: it will use the allowance up and the services stop until next month. Before a demo, just open the four addresses a minute early.
- **Background jobs only run while the API is awake.** There is no worker, so queued e-mails (invitations, notifications) wait while it sleeps. HR reminders catch up when it wakes; the morning wake-up (Step 10) sends them on time. Sign-up and password-reset e-mails are sent at the moment you ask, while the API is awake.
- **The database is deleted after 30 days**, and the free Redis is small and not durable. Export what matters (below), or move the database to a paid plan before the 30 days end.
- **No Shell, no pre-deploy step.** Migrations run as the API starts, and the one-off commands run from your computer.
- **Small servers** (512 MB). Fine for a handful of people, not for load.

## Before the 30 days end

Either **upgrade** the database to a paid plan in Render (before it expires), or **export** it. To export, add your IP in Access Control, then from your computer:

```bash
pg_dump 'postgresql://barakah_admin:ADMINPW@dpg-abc123-a.frankfurt-postgres.render.com/barakah?sslmode=require' -Fc -f barakah-backup.dump
```

Then remove your IP. Keep the dump somewhere safe: it contains everyone's data.

## Releasing changes

Push to the branch you linked (turn on **Auto-Deploy**). The API applies any new migrations as it starts. After changing any `NEXT_PUBLIC_*` value, use **Manual Deploy → Clear build cache & deploy** on `barakah-web`, `barakah-site` and `barakah-admin`.

## Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| Deploy log says `sh: 1: node dist/...: not found` and `Exited with status 127` | An old `render.yaml` with `sh -c "..."` as the start command. The API's start command must be exactly `node dist/start.js` (**`barakah-api` → Settings → Docker Command**). Pull the latest `render.yaml`, or fix the command by hand and redeploy |
| Signed out on every reload | You are on `*.onrender.com`, or the four addresses are not under one domain (Step 0 and Step 6) |
| API exits with `Invalid environment: ...` | The message names the setting. Common: a database URL is still the placeholder; `PLATFORM_JWT_SECRET` equals `JWT_SECRET`; `TOTP_ENC_KEY` is not 32 bytes base64; only one of the two `GOOGLE_*` values is set |
| API fails with `password authentication failed` or `role ... does not exist` | Step 4 was not done, or a role password in Step 3 does not match Step 4 |
| `bootstrap` says a password is missing or too short | The variable names must be `BARAKAH_<ROLE>_PASSWORD`, and at least 16 characters |
| `relation "..." does not exist` | Migrations did not run: read the API's deploy log; check `DATABASE_MIGRATOR_URL` |
| Cannot connect from your computer | Your IP is not in the database's Access Control, or the URL lacks `?sslmode=require` |
| No sign-up e-mail | ZeptoMail domain not verified yet, `EMAIL_FROM` not on that domain, the token or `ZEPTOMAIL_API_URL` (data centre) is wrong, or the API is asleep: open it and wait. The API's log shows `ZeptoMail refused the message (HTTP ...)`: 401 or 403 usually means the token or the data centre address is wrong |
| Browser says "blocked by CORS" | `APP_BASE_URL` / `ADMIN_BASE_URL` / `SITE_BASE_URL` on the API do not **exactly** match the page's address |
| Site or app talks to `localhost` | A `NEXT_PUBLIC_*` value was changed after the build: redeploy with **Clear build cache** |
| First page takes about a minute | The service was asleep (normal on the free plan) |
| Google button missing | The API lacks one of the two `GOOGLE_*` values: check `/auth/providers` |
| Google `redirect_uri_mismatch` | The URI in Google Cloud is not exactly `https://api.example.com/auth/google/callback` |

## Going further

When you have real customers, move to the paid layout ([render.paid.yaml](../../render.paid.yaml)): the same services on paid instances, with a separate worker, pre-deploy migrations and a database that is kept. Guide: [full-deployment-guide.md](full-deployment-guide.md).
