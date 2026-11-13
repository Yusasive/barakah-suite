# The admin console (Next.js, standalone output). The API address is part of the build, so build once per environment:
#   docker build -f infra/docker/admin.Dockerfile --build-arg NEXT_PUBLIC_API_URL=https://api.example .
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages packages
COPY apps/admin apps/admin
RUN pnpm install --frozen-lockfile --filter @barakah/contracts... \
 && pnpm install --frozen-lockfile --filter @barakah/admin...
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @barakah/contracts build && pnpm --filter @barakah/admin build

FROM node:24-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3003 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/admin/.next/standalone ./
COPY --from=build /repo/apps/admin/.next/static ./apps/admin/.next/static
# Next's standalone output leaves public/ behind: the favicon and app icons live there.
COPY --from=build /repo/apps/admin/public ./apps/admin/public
USER node
EXPOSE 3003
CMD ["node", "apps/admin/server.js"]
