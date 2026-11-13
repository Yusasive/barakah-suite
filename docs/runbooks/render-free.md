# Deploying all three to Render's free plan

The API, the business app and the admin console, each as a free Render web service, with free Postgres and Redis. The blueprint is [render.free.yaml](../../render.free.yaml). It is for **trying the product and demos**. Do not put real customers' data on it: see "What the free plan does to you" below.

## Before you start

1. **A domain you own** (a few dollars a year). Custom domains are free on Render. You need `api.example.com`, `app.example.com` and `admin.example.com`. This is not optional: the sign-in cookie is `SameSite=Strict`, and every `*.onrender.com` address counts as a different site, so on those addresses everyone is signed out on every reload.
2. **Resend** (free: 100 e-mails a day). Create an account, add and verify your domain, and create an API key. Render's free plan blocks SMTP, which is why the API sends through Resend's web API.
3. **Paystack test keys** (free). Production refuses the fake payment provider. Use the test secret key. The Paystack adapter has not been run against the live service, so this also tests it.
4. The repository on GitHub.

## 1. Make the secrets

Run on your own computer. Keep the output in a password manager; do not commit it.

```bash
openssl rand -base64 48   # JWT_SECRET
openssl rand -base64 48   # PLATFORM_JWT_SECRET (must differ from JWT_SECRET)
openssl rand -base64 32   # TOTP_ENC_KEY (exactly 32 bytes; losing it locks everyone out of two-step sign-in)
openssl rand -hex 24      # four times: the passwords of the four database roles
```

## 2. Create the Blueprint

Render dashboard → **New → Blueprint** → pick the repository, and set the **Blueprint file path** to `render.free.yaml`. Fill in the values it asks for:

| Value | What to enter |
| --- | --- |
| `NEXT_PUBLIC_API_URL` (web, admin) | `https://api.example.com` |
| `NEXT_PUBLIC_APP_URL` (web) | `https://app.example.com` |
| `NEXT_PUBLIC_SITE_URL` (web) | your marketing site, for example `https://example.com` |
| `APP_BASE_URL` (api) | `https://app.example.com` |
| `ADMIN_BASE_URL` (api) | `https://admin.example.com` |
| `SITE_BASE_URL` (api) | the same marketing site address |
| `JWT_SECRET`, `PLATFORM_JWT_SECRET`, `TOTP_ENC_KEY` | from step 1 |
| `DATABASE_MIGRATOR_URL`, `DATABASE_APP_URL`, `DATABASE_WORKER_URL`, `DATABASE_PLATFORM_URL` | see below |
| `EMAIL_FROM` | for example `Barakah Suite <no-reply@example.com>` (a verified Resend domain) |
| `RESEND_API_KEY` | your Resend key |
| `PAYSTACK_SECRET_KEY` | your Paystack test key |

**The four database URLs.** Open the database in Render and copy its **Internal Database URL**, which looks like `postgresql://barakah_admin:ADMINPW@dpg-abc123-a/barakah`. Keep the host and database name; change the user and password to each role and the matching password from step 1:

```
DATABASE_MIGRATOR_URL=postgresql://barakah_migrator:PW1@dpg-abc123-a/barakah
DATABASE_APP_URL=postgresql://barakah_app:PW2@dpg-abc123-a/barakah
DATABASE_WORKER_URL=postgresql://barakah_worker:PW3@dpg-abc123-a/barakah
DATABASE_PLATFORM_URL=postgresql://barakah_platform:PW4@dpg-abc123-a/barakah
```

The API's first start will fail at its migration step. That is expected: the roles do not exist yet.

## 3. Create the database roles (once)

The free plan has no Shell, so this and the next step run from your computer against the database's public address.

1. In the database's **Access Control**, add your own public IP address.
2. Copy the **External Database URL** and add `?sslmode=require` to the end.
3. From the repository:

```bash
cd apps/api
DATABASE_ADMIN_URL='postgresql://barakah_admin:ADMINPW@dpg-abc123-a.frankfurt-postgres.render.com/barakah?sslmode=require' \
BARAKAH_MIGRATOR_PASSWORD=PW1 BARAKAH_APP_PASSWORD=PW2 \
BARAKAH_WORKER_PASSWORD=PW3 BARAKAH_PLATFORM_PASSWORD=PW4 \
pnpm bootstrap
```

Then redeploy the API (**Manual Deploy → Deploy latest commit**). It applies all migrations as it starts, then `/health/ready` turns green.

## 4. Seed the plans and create the first staff account (once, from your computer)

Use the same external address, with the **role** users (not the administrator):

```bash
cd apps/api
# example plans; set real prices from the admin console later
DATABASE_MIGRATOR_URL='postgresql://barakah_migrator:PW1@dpg-abc123-a.frankfurt-postgres.render.com/barakah?sslmode=require' \
pnpm seed:plans

# the first admin console login. It prints a password and an authenticator secret ONCE.
DATABASE_APP_URL='postgresql://barakah_app:PW2@dpg-abc123-a.frankfurt-postgres.render.com/barakah?sslmode=require' \
DATABASE_PLATFORM_URL='postgresql://barakah_platform:PW4@dpg-abc123-a.frankfurt-postgres.render.com/barakah?sslmode=require' \
JWT_SECRET='(the same JWT_SECRET)' TOTP_ENC_KEY='(the same TOTP_ENC_KEY)' \
pnpm platform:create-staff --email you@example.com --name "Your Name"
```

Put the authenticator secret in an authenticator app and the password in your password manager. Then **remove your IP from the database's Access Control**.

## 5. Domains

For each of the three services: **Settings → Custom Domains → Add** (`api.`, `app.`, `admin.`), then create the CNAME record Render shows at your DNS provider. Certificates are issued automatically. If you set the `NEXT_PUBLIC_*` values before the domains existed, they are already right: they are the final addresses.

## 6. Paystack

Set the Paystack webhook to `https://api.example.com/webhooks/paystack`. Make one test plan payment and one test invoice payment (connect a test bank account under **Settings → Company → Get paid online**).

## 7. Check it works

- `https://api.example.com/health/ready` returns `{"status":"ok"}`.
- Sign up at the business app and confirm the e-mail arrives (this proves Resend and the in-process jobs). Sign in and reload several times: you must stay signed in. If you are signed out on reload, the three addresses are not on one domain.
- Sign in to the admin console with the staff account and the authenticator code.

## What the free plan does to you

These are Render's free-plan rules as I know them; check Render's current pricing page, because they change.

- **Sleeping.** A free service stops after about 15 minutes without traffic and takes up to a minute to wake. The first page after a quiet spell is slow, and the API and both apps each wake separately.
- **A shared monthly allowance.** Free services share about 750 instance-hours a month. One service running all month uses about 720, so three cannot all stay awake all month. Heavy use will run the allowance out and the services stop until the next month.
- **E-mail waits for the API to be awake.** There is no separate worker, so the API runs the background jobs itself (`JOBS_ENABLED=true`). While it sleeps, queued e-mails (invitations, notifications) wait. Sign-up and password-reset e-mails are sent when you ask for them, while the API is awake.
- **The database is deleted after 30 days** and the free Redis is small and not durable. Export what matters, or move the database to a paid plan before the 30 days end.
- **No Shell, no pre-deploy command.** Migrations run as the API starts, and the one-off steps above run from your computer.
- **Small servers** (512 MB). Fine for a handful of people; not for load.

To go further, the paid layout is [render.yaml](../../render.yaml) (guide: [render.md](render.md)): the same services on paid instances, with a worker and pre-deploy migrations.
