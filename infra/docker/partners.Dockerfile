# The partner hub (Next.js, standalone output). The API address is part of the build, so build once per environment:
#   docker build -f infra/docker/partners.Dockerfile --build-arg NEXT_PUBLIC_API_URL=https://api.example .
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages packages
COPY apps/partners apps/partners
RUN pnpm install --frozen-lockfile --filter @barakah/contracts... \
 && pnpm install --frozen-lockfile --filter @barakah/partners...
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @barakah/contracts build && pnpm --filter @barakah/partners build

FROM node:24-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3004 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/partners/.next/standalone ./
COPY --from=build /repo/apps/partners/.next/static ./apps/partners/.next/static
# Next's standalone output leaves public/ behind: the favicon and app icons live there.
COPY --from=build /repo/apps/partners/public ./apps/partners/public
USER node
EXPOSE 3004
CMD ["node", "apps/partners/server.js"]
