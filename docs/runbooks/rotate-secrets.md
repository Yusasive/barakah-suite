# Rotate secrets

All secrets are in AWS Secrets Manager under `barakah-staging/<NAME>`. The services read them when a task starts, so **a changed secret takes effect only after the services are restarted**:

```bash
for s in api worker web site; do aws ecs update-service --cluster barakah-staging --service $s --force-new-deployment >/dev/null; done
aws ecs wait services-stable --cluster barakah-staging --services api worker web site
```

| Secret | Rotate how | Effect on people |
|---|---|---|
| `PAYSTACK_SECRET_KEY` | `aws secretsmanager put-secret-value --secret-id barakah-staging/PAYSTACK_SECRET_KEY --secret-string sk_test_...`, then restart. Staging takes the Client's **test** key only | None. Paystack signs webhooks with the secret key, so the new key is used for them at once. The webhook address on the Paystack dashboard stays `https://<api host>/webhooks/paystack` |
| `JWT_SECRET` | Generate a new random value of at least 32 characters (`openssl rand -base64 48`), `put-secret-value`, restart | Access tokens (15 minutes) become invalid; the web app refreshes them from the session cookie without the person noticing |
| `REDIS_URL` | `terraform apply -replace='module.data.random_password.redis'`, which also updates the cache's token and the secret, then restart | Rate-limit counters reset |
| Database role passwords | `terraform apply -replace='module.data.random_password.role["app"]'` (likewise `worker`, `platform`, `migrator`); then run `deploy.sh tools <tag> node dist/db/bootstrap-cli.js` to set the new password in the database; then restart the services | A few seconds of failed requests between the bootstrap and the restart. Do it outside working hours |
| `DATABASE_ADMIN_URL` | `terraform apply -replace='module.data.random_password.db_admin'` | None; only used for the bootstrap task |
| `TOTP_ENC_KEY` | **Do not rotate.** | It encrypts everyone's stored two-step secrets. A new key makes every one of them unreadable and locks those people out. Rotation needs a re-encryption job that does not exist yet |

## If a secret has leaked

1. Rotate it now, as above, and restart.
2. For `JWT_SECRET` or any database password, that is enough to end the exposure. For `TOTP_ENC_KEY`, treat the stored two-step secrets as exposed: every person with two-step sign-in on must reset it, which needs the re-encryption job or a forced reset; decide with the Client.
3. Search the audit log and the load balancer logs for use of the secret between the leak and the rotation.
4. Write down how it leaked.
