# The site (Next.js, standalone output). The public addresses are part of the build, so build once per environment:
#   docker build -f infra/docker/site.Dockerfile --build-arg NEXT_PUBLIC_API_URL=https://api.example --build-arg NEXT_PUBLIC_APP_URL=... .
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages packages
COPY apps/site apps/site
# Install dependencies for contracts and site
RUN pnpm install --frozen-lockfile --filter @barakah/contracts... && pnpm install --frozen-lockfile --filter @barakah/site...
ARG NEXT_PUBLIC_API_URL=http://localhost:3000
ARG NEXT_PUBLIC_APP_URL=http://localhost:3001
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3002
# optional: the parent domain the site and the app share (.example.com), so a language chosen on one carries to the other
ARG NEXT_PUBLIC_LOCALE_COOKIE_DOMAIN=
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL:-http://localhost:3000} \
    NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL:-http://localhost:3001} \
    NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL:-http://localhost:3002} \
    NEXT_PUBLIC_LOCALE_COOKIE_DOMAIN=$NEXT_PUBLIC_LOCALE_COOKIE_DOMAIN \
    NEXT_TELEMETRY_DISABLED=1
# Build contracts then site
RUN pnpm --filter @barakah/contracts build && pnpm --filter @barakah/site build

FROM node:24-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3002 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/site/.next/standalone ./
COPY --from=build /repo/apps/site/.next/static ./apps/site/.next/static
COPY --from=build /repo/apps/site/public ./apps/site/public
USER node
EXPOSE 3002
CMD ["node", "apps/site/server.js"]
