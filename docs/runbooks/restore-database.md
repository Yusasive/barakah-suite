# Restore the database

RDS keeps automated backups for the retention period (7 days in staging, 35 in production) and lets you restore to any second within it (point in time), which is what gives the 15 minute recovery point the TRD asks for (RPO). This restores to a **new** instance and leaves the damaged one alone until you are sure.

**Not yet rehearsed on AWS.** The first rehearsal should be timed and written up here. The TRD asks for a restore test each quarter.

## 1. Decide the moment

Pick the last time the data was known to be good. Find out when the damage began from the audit log and the application log (every request has an id). Restoring loses everything after that moment, so write the moment down.

## 2. Restore to a new instance

```bash
aws rds restore-db-instance-to-point-in-time \
  --source-db-instance-identifier barakah-staging \
  --target-db-instance-identifier barakah-staging-restore \
  --restore-time 2026-11-12T09:30:00Z \
  --db-subnet-group-name barakah-staging \
  --vpc-security-group-ids <data security group id> \
  --no-publicly-accessible
aws rds wait db-instance-available --db-instance-identifier barakah-staging-restore
```

Use `--use-latest-restorable-time` instead of `--restore-time` to recover to the latest possible moment.

## 3. Check it before switching

From a one-off task in the private network (or a temporary bastion), connect with the admin secret to the restored endpoint and check what matters: the latest invoices exist, and the ledger balances:

```sql
SELECT count(*) FROM journal_entries;
SELECT COALESCE(SUM(debit),0) - COALESCE(SUM(credit),0) AS must_be_zero FROM journal_lines;
```

## 4. Switch

1. Stop the services that write: set the worker, api, web and site desired count to 0 (`aws ecs update-service --desired-count 0`).
2. In Secrets Manager, change the host name inside the six database secrets (`barakah-staging/DATABASE_*_URL`) to the restored instance's endpoint.
3. Start the services again (`deploy.sh release <current commit>` starts them at the minimum count).
4. Confirm `/health/ready`, then sign in and look at recent data.

## 5. Afterwards

- Keep the damaged instance for a few days in case something was missed, then delete it.
- Terraform still thinks the old instance is the database. Either import the new one (`terraform import module.data.aws_db_instance.this barakah-staging-restore`, after renaming) or plan a controlled return to a Terraform-created instance. Do not apply Terraform before deciding; a plan may try to replace the database.
- Tell affected companies what time their data returned to, if any of it was lost.
- Write down what happened and why, and fix whatever allowed it.
