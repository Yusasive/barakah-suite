# Deploying Barakah Suite to Render

Render runs the **API**, the **business app**, the **admin console**, the **background worker**, Postgres and Redis. The Blueprint is [render.paid.yaml](../../render.paid.yaml). **Render only reads a file named `render.yaml`, and `render.yaml` in this repository is the free layout**, so before step 2 copy the contents of `render.paid.yaml` over `render.yaml` and commit it (the free layout stays available in git history and in [render-free.md](render-free.md)). The public marketing site (`apps/site`) remains on Netlify; see [netlify.md](netlify.md).

## Before you start

1. **A domain you control.** Use four names under the same registrable domain: `example.com` (marketing site on Netlify), `api.example.com`, `app.example.com` and `admin.example.com` (the last three on Render). This is required: the sign-in cookie is `SameSite=Strict`, and the default `*.onrender.com` and `*.netlify.app` hostnames are different sites to a browser. Do not let anyone sign in until all custom domains are attached and working.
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

Render dashboard → **New → Blueprint** → pick the repository. Render reads `render.yaml` (now the paid layout) and creates the database, Redis, API, worker, business app and admin console. It asks for each value marked `sync: false`. Enter the final custom-domain URLs now: Next.js embeds the frontend `NEXT_PUBLIC_*` URLs into the image during its build. Render makes service env vars available as Docker build arguments.

| Value | What to enter |
| --- | --- |
| `APP_BASE_URL` (api, worker) | `https://app.example.com` (the business app; cookie-authenticated requests are restricted to this origin) |
| `ADMIN_BASE_URL` (api, worker) | `https://admin.example.com` |
| `SITE_BASE_URL` (api, worker) | `https://example.com` (the Netlify marketing site origin) |
| `NEXT_PUBLIC_API_URL` (app, admin) | `https://api.example.com` |
| `NEXT_PUBLIC_APP_URL` (app) | `https://app.example.com` |
| `NEXT_PUBLIC_SITE_URL` (app) | `https://example.com` |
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

After bootstrapping the roles, deploy the API again. Its pre-deploy migration runs before the API starts; wait for `/health/ready` to turn green. Confirm the worker, app and admin services have also deployed successfully.

Then, in the API service's **Shell** tab:

```bash
node dist/billing/seed-cli.js                      # the example plans, once. Set the real prices from the admin console later
node dist/platform/admin/create-staff-cli.js --email you@example.com --name "Your Name"
```

The second command prints a password and an authenticator secret **once**. Put the secret in an authenticator app and the password in your password manager. That is the admin console login.

## 5. Attach the custom domains

In each Render web service, open **Settings → Custom Domains → Add** the matching domain: `api.example.com`, `app.example.com` or `admin.example.com`. Create the DNS records Render shows; TLS certificates are issued automatically. Keep the Netlify marketing site at `example.com` and configure its `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_APP_URL` and `NEXT_PUBLIC_SITE_URL` as described in [netlify.md](netlify.md). Do not use the generated `onrender.com` or `netlify.app` hostnames for sign-in.

## 6. Paystack

In the Paystack dashboard set the webhook URL to `https://api.example.com/webhooks/paystack`. Make one test-mode plan payment and one test-mode invoice payment (connect a test bank account under **Settings → Company → Get paid online**) and confirm both complete before switching to live keys.

## 7. Check it works

- `https://api.example.com/health/ready` returns `{"status":"ok"}`.
- At `https://app.example.com`, sign up, confirm the e-mail arrives (that proves SES and the worker), sign in, and reload. You must stay signed in. If not, check that app, admin, API and marketing site use subdomains of the same registrable domain and that API origins match exactly.
- Sign in to the admin console with the staff account and the authenticator code.
- Make a test invoice and open its shared link.

## Releases and rollbacks

Every push to the branch you linked redeploys the API and worker (turn on **Auto-Deploy**, or deploy by hand). Migrations are run by the API's pre-deploy command, and a failed migration stops the release before it takes traffic. To go back, use **Rollback** on the service's Events page. Migrations only add things, so the previous version keeps working with the new schema.

## Costs and limits to know about

- Four paid Render instances (API, worker, business app and admin), a Postgres plan and a Key Value (Redis) instance, plus the Netlify marketing site. Check current pricing before creating the Blueprint; the services use the smallest paid sizes.
- The pre-deploy command, the Shell and background workers all need paid instances. Do not use free instances: they sleep, and the free Postgres is deleted after 30 days.
- Database backups depend on your Postgres plan; see Render's documentation and make sure the plan you choose has point-in-time recovery before real data goes in. [restore-database.md](restore-database.md) describes the restore steps for the AWS setup and the same ideas apply.
