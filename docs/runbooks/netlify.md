# Deploying the business app and the admin console to Netlify

Two Netlify sites from the same repository: **the business app** (`apps/web`) and **the admin console** (`apps/admin`). The backend runs on Render: set that up first ([render.md](render.md)), because these apps need its address.

## Before you start

- The API is live on `https://api.example.com` and its `APP_BASE_URL` and `ADMIN_BASE_URL` are `https://app.example.com` and `https://admin.example.com`. The API only accepts browser requests from those two addresses.
- **Use custom domains.** The sign-in cookie is `SameSite=Strict`, and `*.netlify.app` and `*.onrender.com` addresses are all different sites to a browser, so on them every page reload would sign people out. `app.`, `admin.` and `api.` on one domain work.

## For each site

**Add new site → Import an existing project** → choose the repository, then:

| Setting | Business app | Admin console |
| --- | --- | --- |
| Base directory | `apps/web` | `apps/admin` |
| Build command, publish directory | leave blank: read from `apps/web/netlify.toml` | leave blank: read from `apps/admin/netlify.toml` |
| `NEXT_PUBLIC_API_URL` | `https://api.example.com` | `https://api.example.com` |
| `NEXT_PUBLIC_APP_URL` | `https://app.example.com` | not needed |
| `NEXT_PUBLIC_SITE_URL` | your marketing site, for example `https://example.com` | not needed |

Set the variables under **Site configuration → Environment variables** before the first build. They are baked into the build, so changing one needs a new deploy (**Deploys → Trigger deploy → Clear cache and deploy site**).

Do **not** set `NEXT_PUBLIC_ADMIN_SHOW_UPCOMING` on the admin console: unbuilt sections stay hidden unless it is `true`.

Then **Domain management → Add a domain** (`app.example.com`, `admin.example.com`), and create the CNAME records Netlify shows at your DNS provider. The TLS certificate is issued automatically.

## What the build does

The two `netlify.toml` files build the shared `contracts` package first, then the app, and use Netlify's Next.js support (added automatically). `next.config.ts` skips the container-only `standalone` output when Netlify is building, so the same code still produces the Docker images.

## Check it works

1. Open `https://app.example.com`, sign up, confirm the e-mail arrives, sign in, and reload several times. You must stay signed in. If you are signed out on reload, the three addresses are not on one domain.
2. Open `https://admin.example.com` and sign in with the staff account and authenticator code ([render.md](render.md) step 4).
3. In the browser's developer tools, the Console must show no content-security-policy errors, and the Network tab must show calls going to `https://api.example.com` and succeeding.

## Things to know

- **Not yet run on Netlify.** The apps are tested in Docker and locally; this setup has not been built on Netlify yet. The riskiest parts are the per-request content-security-policy (it needs the middleware and server rendering Netlify provides) and the offline service worker. Check the two points in "Check it works" before telling anyone it is live, and tell me what the first build prints if it fails.
- Every page of the business app is rendered on request (the security policy needs a fresh value per request), so pages are served by Netlify functions rather than as static files. That is normal for this app, but it counts against Netlify's function usage.
- The marketing site (`apps/site`) is separate and is not covered here.
