-- Local development roles only. In AWS these are created by Terraform with secrets from Secrets Manager.
CREATE ROLE barakah_app      LOGIN PASSWORD 'app_dev'      NOSUPERUSER NOBYPASSRLS;
CREATE ROLE barakah_platform LOGIN PASSWORD 'platform_dev' NOSUPERUSER NOBYPASSRLS;
CREATE ROLE barakah_worker LOGIN PASSWORD 'worker_dev' NOSUPERUSER NOBYPASSRLS;
