provider "aws" {
  region = var.region
  default_tags {
    tags = { project = "barakah-suite", environment = "staging", managed_by = "terraform" }
  }
}

data "aws_availability_zones" "ok" {
  state = "available"
}

locals {
  name = "barakah-staging"
  base = "staging.${var.domain}"
  hosts = {
    site = local.base
    app  = "app.${local.base}"
    api  = "api.${local.base}"
  }
  email_from = "Barakah Suite <no-reply@${local.base}>"
}

module "network" {
  source       = "../../modules/network"
  name         = local.name
  azs          = slice(data.aws_availability_zones.ok.names, 0, 2)
  nat_gateways = 1
}

module "data" {
  source                = "../../modules/data"
  name                  = local.name
  data_subnet_ids       = module.network.data_subnet_ids
  data_sg_id            = module.network.data_sg_id
  multi_az              = false
  backup_retention_days = 7
  deletion_protection   = true
}

module "edge" {
  source            = "../../modules/edge"
  name              = local.name
  vpc_id            = module.network.vpc_id
  public_subnet_ids = module.network.public_subnet_ids
  alb_sg_id         = module.network.alb_sg_id
  zone_id           = var.zone_id
  hosts             = local.hosts
  enable_waf        = var.enable_waf
}

# ------------------------------------------------------------------------- e-mail
# Staging sends from a sub-domain, which is verified with DKIM records. A new SES account starts in the sandbox
# (it can only write to verified addresses); production access is requested in the console (docs/runbooks/first-deployment.md).
resource "aws_sesv2_email_identity" "this" {
  email_identity = local.base
}
resource "aws_route53_record" "dkim" {
  count   = 3
  zone_id = var.zone_id
  name    = "${aws_sesv2_email_identity.this.dkim_signing_attributes[0].tokens[count.index]}._domainkey.${local.base}"
  type    = "CNAME"
  ttl     = 600
  records = ["${aws_sesv2_email_identity.this.dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}

module "platform" {
  source            = "../../modules/platform"
  name              = local.name
  region            = var.region
  app_subnet_ids    = module.network.app_subnet_ids
  app_sg_id         = module.network.app_sg_id
  target_group_arns = module.edge.target_group_arns
  secret_arns       = module.data.secret_arns
  kms_key_arn       = module.data.kms_key_arn
  ses_identity_arns = [aws_sesv2_email_identity.this.arn]
  hosts             = local.hosts
  email_from        = local.email_from
  desired_count     = var.desired_count
}

module "monitoring" {
  source                    = "../../modules/monitoring"
  name                      = local.name
  alert_email               = var.alert_email
  alb_arn_suffix            = module.edge.alb_arn_suffix
  target_group_arn_suffixes = module.edge.target_group_arn_suffixes
  db_identifier             = module.data.db_identifier
  redis_id                  = module.data.redis_id
  cluster_name              = module.platform.cluster_name
  certificate_arn           = module.edge.certificate_arn
}

module "ci_access" {
  source               = "../../modules/ci-access"
  name                 = local.name
  github_repo          = var.github_repo
  create_oidc_provider = var.create_github_oidc_provider
  ecr_repository_arns  = module.platform.ecr_repository_arns
  cluster_name         = module.platform.cluster_name
  task_family_prefix   = local.name
  pass_role_arns       = [module.platform.execution_role_arn, module.platform.task_role_arn]
}
