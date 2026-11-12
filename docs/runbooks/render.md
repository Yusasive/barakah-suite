# Deploying the backend to Render

Render runs the **API**, the **background worker**, Postgres and Redis. The blueprint is [render.yaml](../../render.yaml) at the repository root, and it builds from `infra/docker/api.Dockerfile`. The business app and the admin console run on Netlify: do that after this, with [netlify.md](netlify.md).

## Before you start

1. **A domain you control.** You need three names on the same domain: `api.example.com` (here, on Render), and `app.example.com` and `admin.example.com` (on Netlify). This is not optional. The sign-in cookie is `SameSite=Strict`, and `*.onrender.com` and `*.netlify.app` addresses are all different sites to a browser, so on them everyone would be signed out on every reload.
2. **E-mail.** In production the API only accepts `EMAIL_TRANSPORT=ses` (Amazon SES). Verify your sending domain in SES, take it out of the sandbox, and create an IAM user allowed only `ses:SendEmail`, with an access key. If you would rather use another provider (Resend, Brevo, SMTP), that needs a small code change: say so.
3. **Paystack.** Production refuses the fake payment provider. Use your **test** secret key first. The Paystack adapter has never run against the live service, so do one test-mode payment before taking real money.
4. The repository on GitHub (or GitLab).

## 1. Make the secrets

Run these on your own computer and keep the output in a password manager. Do not commit them.

```bash
openssl rand -base64 48   # JWT_SECRET
openssl rand -base64 48   # PLATFORM_JWT_SECRET (must differ from JWT_SECRET)
openssl rand -base64 32   # TOTP_ENC_KEY (exactly 32 bytes; losing it locks everyone out of two-step sign-in)
openssl rand -hex 24      # four times: the passwords of the four database roles
```

## 2. Create the Blueprint

Render dashboard → **New → Blueprint** → pick the repository. Render reads `render.yaml`, creates the database, Redis, the API and the worker, and asks for each value marked `sync: false`:

| Value | What to enter |
| --- | --- |
| `APP_BASE_URL` (api, worker) | `https://app.example.com` (the Netlify business app; the API only accepts browser requests from this and the next two) |
| `ADMIN_BASE_URL` (api, worker) | `https://admin.example.com` |
| `SITE_BASE_URL` (api, worker) | the same marketing site address |
| `JWT_SECRET`, `PLATFORM_JWT_SECRET`, `TOTP_ENC_KEY` | from step 1 (same values on api and worker) |
| `DATABASE_MIGRATOR_URL`, `DATABASE_APP_URL`, `DATABASE_WORKER_URL`, `DATABASE_PLATFORM_URL` | see below |
| `EMAIL_FROM` | for example `Barakah Suite <no-reply@example.com>` |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | the SES region and the IAM key |
| `PAYSTACK_SECRET_KEY` | your Paystack key |

**The four database URLs.** Open the database in Render and copy its **Internal Database URL**; it looks like `postgresql://barakah_admin:ADMINPW@dpg-abc123-a/barakah`. Keep the host and database name and change the user and password to each role and the matching password from step 1:

```
DATABASE_MIGRATOR_URL=postgresql://barakah_migrator:PW1@dpg-abc123-a/barakah
DATABASE_APP_URL=postgresql://barakah_app:PW2@dpg-abc123-a/barakah
DATABASE_WORKER_URL=postgresql://barakah_worker:PW3@dpg-abc123-a/barakah
DATABASE_PLATFORM_URL=postgresql://barakah_platform:PW4@dpg-abc123-a/barakah
```

The first deploy of the API will fail at the migration step. That is expected: the roles do not exist yet.

## 3. Create the database roles (once)

The application never connects as the database administrator. A one-time command creates the four roles and hands the database to the migrator.

1. In the database's **Access Control**, add your own public IP address.
2. Copy the **External Database URL** and add `?sslmode=require` to the end.
3. From the repository on your computer:

```bash
cd apps/api
DATABASE_ADMIN_URL='postgresql://barakah_admin:ADMINPW@dpg-abc123-a.frankfurt-postgres.render.com/barakah?sslmode=require' \
BARAKAH_MIGRATOR_PASSWORD=PW1 BARAKAH_APP_PASSWORD=PW2 \
BARAKAH_WORKER_PASSWORD=PW3 BARAKAH_PLATFORM_PASSWORD=PW4 \
pnpm bootstrap
```

4. Remove your IP from Access Control again. Nothing outside Render needs the database.

## 4. Deploy, then seed and create the first staff account

In the API service choose **Manual Deploy → Deploy latest commit**. The migrations run first, then the service starts and `/health/ready` turns green. Make sure the worker has deployed too.

Then, in the API service's **Shell** tab:

```bash
node dist/billing/seed-cli.js                      # the example plans, once. Set the real prices from the admin console later
node dist/platform/admin/create-staff-cli.js --email you@example.com --name "Your Name"
```

The second command prints a password and an authenticator secret **once**. Put the secret in an authenticator app and the password in your password manager. That is the admin console login.

## 5. The API's domain

In the API service: **Settings → Custom Domains → Add** `api.example.com`, then create the CNAME record Render shows at your DNS provider. The TLS certificate is issued automatically. Then deploy the two frontends on Netlify ([netlify.md](netlify.md)) with the same three addresses.

## 6. Paystack

In the Paystack dashboard set the webhook URL to `https://api.example.com/webhooks/paystack`. Make one test-mode plan payment and one test-mode invoice payment (connect a test bank account under **Settings → Company → Get paid online**) and confirm both complete before switching to live keys.

## 7. Check it works

- `https://api.example.com/health/ready` returns `{"status":"ok"}`.
- Once the Netlify apps are up: sign up at the business app, confirm the e-mail arrives (that proves SES and the worker), and sign in. Reload a few times: you must stay signed in. If you are signed out on reload, the three addresses are not on one domain.
- Sign in to the admin console with the staff account and the authenticator code.
- Make a test invoice and open its shared link.

## Releases and rollbacks

Every push to the branch you linked redeploys the API and worker (turn on **Auto-Deploy**, or deploy by hand). Migrations are run by the API's pre-deploy command, and a failed migration stops the release before it takes traffic. To go back, use **Rollback** on the service's Events page. Migrations only add things, so the previous version keeps working with the new schema.

## Costs and limits to know about

- Two paid instances (API and worker), a Postgres plan and a Key Value (Redis) instance, plus whatever Netlify charges for the two apps. Check Render's current pricing; the blueprint uses the smallest paid sizes.
- The pre-deploy command, the Shell and background workers all need paid instances. Do not use free instances: they sleep, and the free Postgres is deleted after 30 days.
- Database backups depend on your Postgres plan; see Render's documentation and make sure the plan you choose has point-in-time recovery before real data goes in. [restore-database.md](restore-database.md) describes the restore steps for the AWS setup and the same ideas apply.
