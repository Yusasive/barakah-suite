# Deploying the marketing site to Netlify

Only the **marketing site** (`apps/site`) runs on Netlify. The API, business app, admin console, worker, Postgres and Redis run on Render: deploy those first ([render.md](render.md)), because the marketing site needs the API and app addresses.

## Before you start

- The API is live on `https://api.example.com`, the business app on `https://app.example.com`, and the API's `SITE_BASE_URL` is `https://example.com`.
- **Use custom domains.** The sign-in cookie is `SameSite=Strict`; the business app, admin console and API must use subdomains under the same registrable domain. The marketing site can be on Netlify at the root domain.

## For each site

**Add new site → Import an existing project** → choose the repository, then:

| Setting | Marketing site |
| --- | --- |
| Base directory | `apps/site` |
| Build command, publish directory | leave blank: read from `apps/site/netlify.toml` |
| `NEXT_PUBLIC_API_URL` | `https://api.example.com` |
| `NEXT_PUBLIC_APP_URL` | `https://app.example.com` |
| `NEXT_PUBLIC_SITE_URL` | `https://example.com` |

Set the variables under **Site configuration → Environment variables** before the first build. They are baked into the build, so changing one needs a new deploy (**Deploys → Trigger deploy → Clear cache and deploy site**).

Then **Domain management → Add a domain** (`example.com`) and create the DNS record Netlify shows at your DNS provider. The TLS certificate is issued automatically. Configure `app.example.com`, `admin.example.com` and `api.example.com` on their Render services as described in [render.md](render.md).

## What the build does

The site's `netlify.toml` builds the shared `contracts` package first, then the marketing site, and enables Netlify's Next.js support. The business app and admin console use their Docker images on Render.

## Check it works

1. Open `https://example.com` and confirm the marketing pages, pricing and contact form work.
2. Confirm pricing loads and the contact form reaches `https://api.example.com`.
3. In the browser's developer tools, the Console must show no content-security-policy errors and the Network tab must show successful requests to the API.

## Things to know

- **Not yet run on Netlify.** The marketing site is tested in Docker and locally; this setup has not been built on Netlify yet. Validate the server-rendered pricing and contact flows before relying on it in production.
- The marketing site uses Next.js functions for server-rendered pricing and contact flows. Validate those flows and Netlify's function usage on the Free plan before relying on it for production traffic.
