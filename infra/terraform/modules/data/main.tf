# Database, cache, and every secret the services read. Secret values are generated here and held in Secrets Manager;
# the Terraform state therefore holds them too, so the state bucket must be private and encrypted (see envs/staging/backend.tf).
terraform {
  required_providers {
    aws    = { source = "hashicorp/aws" }
    random = { source = "hashicorp/random" }
  }
}

resource "aws_kms_key" "data" {
  description             = "${var.name} data at rest"
  enable_key_rotation     = true
  deletion_window_in_days = 30
}
resource "aws_kms_alias" "data" {
  name          = "alias/${var.name}-data"
  target_key_id = aws_kms_key.data.key_id
}

# ------------------------------------------------------------------ PostgreSQL
resource "aws_db_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.data_subnet_ids
}

resource "aws_db_parameter_group" "this" {
  name_prefix = "${var.name}-pg17-"
  family      = "postgres17"
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
  parameter {
    name  = "log_min_duration_statement"
    value = "1000"
  }
  parameter {
    name         = "shared_preload_libraries"
    value        = "pg_stat_statements"
    apply_method = "pending-reboot"
  }
  lifecycle { create_before_destroy = true }
}

resource "random_password" "db_admin" {
  length  = 32
  special = false
}
resource "random_password" "role" {
  for_each = toset(["migrator", "app", "worker", "platform"])
  length   = 32
  special  = false
}

resource "aws_db_instance" "this" {
  identifier                      = var.name
  engine                          = "postgres"
  engine_version                  = "17"
  instance_class                  = var.db_instance_class
  allocated_storage               = var.db_storage_gb
  max_allocated_storage           = var.db_max_storage_gb
  storage_type                    = "gp3"
  storage_encrypted               = true
  kms_key_id                      = aws_kms_key.data.arn
  db_name                         = "barakah"
  username                        = "barakah_admin"
  password                        = random_password.db_admin.result
  db_subnet_group_name            = aws_db_subnet_group.this.name
  vpc_security_group_ids          = [var.data_sg_id]
  parameter_group_name            = aws_db_parameter_group.this.name
  publicly_accessible             = false
  multi_az                        = var.multi_az
  backup_retention_period         = var.backup_retention_days
  backup_window                   = "01:00-02:00" # 02:00-03:00 West Africa Time, outside working hours
  maintenance_window              = "sun:02:00-sun:03:00"
  copy_tags_to_snapshot           = true
  performance_insights_enabled    = true
  performance_insights_kms_key_id = aws_kms_key.data.arn
  enabled_cloudwatch_logs_exports = ["postgresql", "upgrade"]
  auto_minor_version_upgrade      = true
  deletion_protection             = var.deletion_protection
  skip_final_snapshot             = !var.deletion_protection
  final_snapshot_identifier       = var.deletion_protection ? "${var.name}-final" : null
  apply_immediately               = false
}

# ------------------------------------------------------------------- Redis
resource "aws_elasticache_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.data_subnet_ids
}
resource "random_password" "redis" {
  length  = 32
  special = false
}
resource "aws_elasticache_replication_group" "this" {
  replication_group_id       = var.name
  description                = "${var.name} rate limits and queues"
  engine                     = "redis"
  engine_version             = "7.1"
  node_type                  = var.redis_node_type
  num_cache_clusters         = var.multi_az ? 2 : 1
  automatic_failover_enabled = var.multi_az
  subnet_group_name          = aws_elasticache_subnet_group.this.name
  security_group_ids         = [var.data_sg_id]
  at_rest_encryption_enabled = true
  kms_key_id                 = aws_kms_key.data.arn
  transit_encryption_enabled = true
  auth_token                 = random_password.redis.result
  snapshot_retention_limit   = 1
}

# ----------------------------------------------------------------- secrets
resource "random_password" "jwt" {
  length  = 64
  special = false
}
resource "random_id" "totp" {
  byte_length = 32
}

locals {
  host = aws_db_instance.this.address
  # verify-full: the connection is encrypted and the server's certificate must match (the image carries the RDS CA bundle).
  db_url = { for r, p in random_password.role : r => "postgres://barakah_${r}:${p.result}@${local.host}:5432/barakah?sslmode=verify-full" }
  secrets = {
    DATABASE_ADMIN_URL    = "postgres://barakah_admin:${random_password.db_admin.result}@${local.host}:5432/barakah?sslmode=verify-full"
    DATABASE_MIGRATOR_URL = local.db_url["migrator"]
    DATABASE_APP_URL      = local.db_url["app"]
    DATABASE_WORKER_URL   = local.db_url["worker"]
    DATABASE_PLATFORM_URL = local.db_url["platform"]
    REDIS_URL             = "rediss://:${random_password.redis.result}@${aws_elasticache_replication_group.this.primary_endpoint_address}:6379"
    JWT_SECRET            = random_password.jwt.result
    TOTP_ENC_KEY          = random_id.totp.b64_std
    # Role passwords for the one-off bootstrap task, which creates the roles.
    BARAKAH_MIGRATOR_PASSWORD = random_password.role["migrator"].result
    BARAKAH_APP_PASSWORD      = random_password.role["app"].result
    BARAKAH_WORKER_PASSWORD   = random_password.role["worker"].result
    BARAKAH_PLATFORM_PASSWORD = random_password.role["platform"].result
  }
}

resource "aws_secretsmanager_secret" "generated" {
  for_each                = local.secrets
  name                    = "${var.name}/${each.key}"
  kms_key_id              = aws_kms_key.data.arn
  recovery_window_in_days = 7
}
resource "aws_secretsmanager_secret_version" "generated" {
  for_each      = local.secrets
  secret_id     = aws_secretsmanager_secret.generated[each.key].id
  secret_string = each.value
}

# The payment key is the Client's, so it is created empty of meaning and replaced by hand (docs/runbooks/rotate-secrets.md).
resource "aws_secretsmanager_secret" "paystack" {
  name                    = "${var.name}/PAYSTACK_SECRET_KEY"
  kms_key_id              = aws_kms_key.data.arn
  recovery_window_in_days = 7
}
resource "aws_secretsmanager_secret_version" "paystack" {
  secret_id     = aws_secretsmanager_secret.paystack.id
  secret_string = "sk_test_replace_me_before_use"
  lifecycle { ignore_changes = [secret_string] }
}
