-- Local development roles only. In AWS these are created by Terraform with secrets from Secrets Manager.
CREATE ROLE barakah_app      LOGIN PASSWORD 'app_dev'      NOSUPERUSER NOBYPASSRLS;
CREATE ROLE barakah_platform LOGIN PASSWORD 'platform_dev' NOSUPERUSER NOBYPASSRLS;
-- The background worker sees only the cross-company queues (outbox and e-mail log). Company data is always touched
-- through the application role with a company scope.
CREATE ROLE barakah_worker LOGIN PASSWORD 'worker_dev' NOSUPERUSER NOBYPASSRLS;
