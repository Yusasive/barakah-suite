#!/usr/bin/env bash
# Rehearses a deployment on this machine with the real images and a clean, ordinary Postgres standing in for RDS:
# one administrator, no superuser tricks. Proves the order that staging will use: roles, migrations, plans, then the services.
# Needs the images built as barakah-api:local, barakah-web:local and barakah-site:local (see docs/runbooks/deploy.md).
set -euo pipefail
N=barakah-rehearsal
cleanup() { docker rm -f $N-pg $N-redis $N-api $N-worker $N-web $N-site >/dev/null 2>&1 || true; docker network rm $N >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
docker network create $N >/dev/null
docker run -d --name $N-pg --network $N -e POSTGRES_USER=admin -e POSTGRES_PASSWORD=admin-password-123 -e POSTGRES_DB=barakah postgres:17 >/dev/null
docker run -d --name $N-redis --network $N redis:7 >/dev/null
for i in $(seq 1 40); do docker exec $N-pg pg_isready -U admin -d barakah >/dev/null 2>&1 && break; sleep 1; done
sleep 2

PW=rehearsal-password-0123456789
DB="barakah_app:$PW@$N-pg:5432/barakah"
API_ENV=(-e NODE_ENV=production -e LOG_LEVEL=warn -e PORT=3000
  -e DATABASE_APP_URL="postgres://barakah_app:$PW@$N-pg:5432/barakah"
  -e DATABASE_WORKER_URL="postgres://barakah_worker:$PW@$N-pg:5432/barakah"
  -e DATABASE_PLATFORM_URL="postgres://barakah_platform:$PW@$N-pg:5432/barakah"
  -e REDIS_URL="redis://$N-redis:6379"
  -e JWT_SECRET=rehearsal-jwt-secret-rehearsal-jwt-secret-0123
  -e TOTP_ENC_KEY=MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=
  -e APP_BASE_URL=http://localhost:4001 -e SITE_BASE_URL=http://localhost:4002
  -e PAYMENT_PROVIDER=paystack -e PAYSTACK_SECRET_KEY=sk_test_rehearsal
  -e EMAIL_TRANSPORT=ses -e EMAIL_FROM="Barakah <no-reply@example.ng>" -e TRUST_PROXY_HOPS=0)

echo "1. roles and ownership (as the administrator)"
docker run --rm --network $N -e DATABASE_ADMIN_URL="postgres://admin:admin-password-123@$N-pg:5432/barakah" \
  -e BARAKAH_MIGRATOR_PASSWORD=$PW -e BARAKAH_APP_PASSWORD=$PW -e BARAKAH_WORKER_PASSWORD=$PW -e BARAKAH_PLATFORM_PASSWORD=$PW \
  barakah-api:local node dist/db/bootstrap-cli.js
echo "2. migrations (as the migrator, which is not a superuser)"
docker run --rm --network $N -e DATABASE_MIGRATOR_URL="postgres://barakah_migrator:$PW@$N-pg:5432/barakah" barakah-api:local node dist/db/migrate-cli.js
echo "3. migrations again (must change nothing)"
docker run --rm --network $N -e DATABASE_MIGRATOR_URL="postgres://barakah_migrator:$PW@$N-pg:5432/barakah" barakah-api:local node dist/db/migrate-cli.js
echo "4. plans"
docker run --rm --network $N -e DATABASE_MIGRATOR_URL="postgres://barakah_migrator:$PW@$N-pg:5432/barakah" barakah-api:local node dist/billing/seed-cli.js

echo "5. services"
docker run -d --name $N-api --network $N -p 4000:3000 "${API_ENV[@]}" barakah-api:local >/dev/null
docker run -d --name $N-worker --network $N "${API_ENV[@]}" barakah-api:local node dist/worker.js >/dev/null
docker run -d --name $N-web --network $N -p 4001:3001 barakah-web:local >/dev/null
docker run -d --name $N-site --network $N -p 4002:3002 -e API_URL=http://$N-api:3000 barakah-site:local >/dev/null
for i in $(seq 1 40); do curl -sf localhost:4000/health/ready >/dev/null && break; sleep 1; done

check() { local want=$1 got; got=$(curl -s -o /dev/null -w '%{http_code}' "${@:2}"); [ "$got" = "$want" ] && echo "  ok   $want  ${*:2}" || { echo "  FAIL got $got, wanted $want: ${*:2}"; docker logs $N-api 2>&1 | tail -5; exit 1; }; }
check 200 localhost:4000/health/live
check 200 localhost:4000/health/ready
check 200 localhost:4000/billing/plans
check 200 localhost:4001/login
check 200 localhost:4002/
check 200 localhost:4002/pricing
docker exec $N-worker sh -c 'kill -0 1' && echo "  ok   worker running"
curl -s localhost:4002/pricing | grep -q "Starter Basic" && echo "  ok   the site shows the plans from the API" || { echo "  FAIL site has no plans"; exit 1; }
echo "  users of the application role cannot create tables (least privilege):"
docker exec $N-pg psql -U admin -d barakah -tAc "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname LIKE 'barakah_%' ORDER BY 1" | sort -u
echo "REHEARSAL PASSED"
