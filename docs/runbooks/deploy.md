# Deploy and roll back

## Release

Run the **Deploy to staging** workflow (Actions tab, Run workflow). It builds three images tagged with the commit, pushes them, then runs `infra/scripts/deploy.sh release <commit>`:

1. **Migrate** in a one-off task with the new image. If it fails, nothing else happens and the running version is untouched. Read the task's log in the workflow output.
2. **Roll the services** (api, worker, web, site) to the new task definitions. Each service starts new tasks, waits for them to pass the load balancer's health check, then stops the old ones. If the new tasks keep failing, ECS **rolls the service back by itself** (deployment circuit breaker).
3. **Confirm** that `/health/ready` answers on the public address.

### Migrations must be safe to run before the new code

Follow expand then contract (TRD 12.4): add columns and tables in one release, use them in the next, remove old ones in a later one. Never rename or drop something the running version still reads. A migration that cannot run alongside the old code needs a planned maintenance window, announced 48 hours ahead and outside 8am to 8pm West Africa Time on weekdays (NFR-007).

## Roll back

A bad release that passed its health checks, for example wrong behaviour:

1. Find the last good commit (the previous successful run of the workflow).
2. Run `infra/scripts/deploy.sh release <good commit>` (images for it are still in ECR; the last 30 are kept). Do not rebuild.
3. **The database is not rolled back.** Migrations only move forward, and the old code must keep working with the new schema; that is why they are written as expand then contract. If a migration itself was the problem, write a new migration that fixes it forward.
4. If data was damaged, go to restore-database.md instead.

## When the deploy is stuck

- `aws ecs describe-services --cluster barakah-staging --services api --query 'services[0].events[:10]'` says why tasks stop.
- Task log: CloudWatch group `/ecs/barakah-staging/api` (or worker, web, site).
- "Task failed to start" with a secrets error: the execution role cannot read a secret, or the secret has no value.
- "Essential container exited" straight away with `Invalid environment` in the log: a setting is missing or wrong (the message names it).
- Health check failing but the container is running: `curl` the task from inside the VPC, or read `/health/ready`; it reports whether the database is reachable.

## Alarms

Alarms go to the e-mail address given at setup, from the topic `barakah-staging-alerts`. The API error-rate alarm usually means a bad release: roll back first, investigate after.
