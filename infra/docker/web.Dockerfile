# The web (Next.js, standalone output). The public addresses are part of the build, so build once per environment:
#   docker build -f infra/docker/web.Dockerfile --build-arg NEXT_PUBLIC_API_URL=https://api.example --build-arg NEXT_PUBLIC_APP_URL=... .
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages packages
COPY apps/web apps/web
RUN pnpm install --frozen-lockfile --filter @barakah/web...
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_SITE_URL
# optional: the parent domain the site and the app share (.example.com), so a language chosen on one carries to the other
ARG NEXT_PUBLIC_LOCALE_COOKIE_DOMAIN=
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_LOCALE_COOKIE_DOMAIN=$NEXT_PUBLIC_LOCALE_COOKIE_DOMAIN NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @barakah/contracts build && pnpm --filter @barakah/web build

FROM node:24-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3001 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
# Next's standalone output leaves public/ behind: the theme script, service worker, offline page, manifest and icons live there.
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3001
CMD ["node", "apps/web/server.js"]
