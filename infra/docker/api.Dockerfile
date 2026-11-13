# The API, the background worker, and the one-off database tasks (bootstrap, migrate, seed) all run from this one image;
# only the command differs. Build from the repository root: docker build -f infra/docker/api.Dockerfile .
FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY apps/api apps/api
# Install dependencies for contracts and API
RUN pnpm install --frozen-lockfile --filter @barakah/contracts... && pnpm install --frozen-lockfile --filter @barakah/api...
RUN pnpm --filter @barakah/contracts build && pnpm --filter @barakah/api build
# Only what runs: production dependencies, the compiled code, the migrations and the fonts the PDFs use.
RUN pnpm --filter @barakah/api deploy --prod /out \
 && cp -r apps/api/dist /out/dist \
 && cp -r apps/api/db /out/db \
 && cp -r apps/api/assets /out/assets

FROM node:24-slim
# The Amazon RDS certificate authorities, so the database connection can be encrypted AND verified (sslmode=verify-full).
ADD https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/rds-ca.pem
RUN chmod 644 /etc/ssl/rds-ca.pem
ENV NODE_ENV=production NODE_EXTRA_CA_CERTS=/etc/ssl/rds-ca.pem
WORKDIR /app
COPY --from=build /out /app
USER node
EXPOSE 3000
# The service decides the command: node dist/main.js (api), dist/worker.js, dist/db/migrate-cli.js, dist/db/bootstrap-cli.js
CMD ["node", "dist/main.js"]
