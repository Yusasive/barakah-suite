# Container registries, the ECS cluster, the services (api, worker, web, site) and the one-off task for database work.
terraform {
  required_providers {
    aws = { source = "hashicorp/aws" }
  }
}

locals {
  services = ["api", "web", "site"]
  # What the API and the worker both need. Public addresses are plain settings; everything secret comes from Secrets Manager.
  api_env = [
    { name = "NODE_ENV", value = "production" },
    { name = "PORT", value = "3000" },
    { name = "LOG_LEVEL", value = "info" },
    { name = "APP_BASE_URL", value = "https://${var.hosts.app}" },
    { name = "SITE_BASE_URL", value = "https://${var.hosts.site}" },
    { name = "PAYMENT_PROVIDER", value = "paystack" },
    { name = "EMAIL_TRANSPORT", value = "ses" },
    { name = "EMAIL_FROM", value = var.email_from },
    { name = "AWS_REGION", value = var.region },
    { name = "TRUST_PROXY_HOPS", value = "1" }, # the load balancer
    { name = "RATE_LIMIT_PREFIX", value = "${var.name}:" },
  ]
  api_secrets   = [for k in ["DATABASE_APP_URL", "DATABASE_WORKER_URL", "DATABASE_PLATFORM_URL", "REDIS_URL", "JWT_SECRET", "TOTP_ENC_KEY", "PAYSTACK_SECRET_KEY"] : { name = k, valueFrom = var.secret_arns[k] }]
  tools_secrets = [for k in ["DATABASE_ADMIN_URL", "DATABASE_MIGRATOR_URL", "BARAKAH_MIGRATOR_PASSWORD", "BARAKAH_APP_PASSWORD", "BARAKAH_WORKER_PASSWORD", "BARAKAH_PLATFORM_PASSWORD"] : { name = k, valueFrom = var.secret_arns[k] }]
  # Role passwords have names the bootstrap command reads as BARAKAH_MIGRATOR_PASSWORD and so on.
}

resource "aws_ecr_repository" "this" {
  for_each             = toset(local.services)
  name                 = "${var.name}/${each.key}"
  image_tag_mutability = "IMMUTABLE" # a tag is a commit; it can never be repointed
  image_scanning_configuration { scan_on_push = true }
  encryption_configuration { encryption_type = "KMS" }
}
resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 30 images"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 30 }
      action       = { type = "expire" }
    }]
  })
}

resource "aws_ecs_cluster" "this" {
  name = var.name
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}
resource "aws_ecs_cluster_capacity_providers" "this" {
  cluster_name       = aws_ecs_cluster.this.name
  capacity_providers = ["FARGATE", "FARGATE_SPOT"]
}

resource "aws_cloudwatch_log_group" "this" {
  for_each          = toset(concat(local.services, ["worker", "tools"]))
  name              = "/ecs/${var.name}/${each.key}"
  retention_in_days = var.log_retention_days
  kms_key_id        = var.kms_key_arn
}

# ---------------------------------------------------------------------- IAM
data "aws_iam_policy_document" "ecs_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}
resource "aws_iam_role" "execution" {
  name               = "${var.name}-ecs-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}
resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
data "aws_iam_policy_document" "execution_secrets" {
  statement {
    actions   = ["secretsmanager:GetSecretValue"]
    resources = values(var.secret_arns)
  }
  statement {
    actions   = ["kms:Decrypt"]
    resources = [var.kms_key_arn]
  }
}
resource "aws_iam_role_policy" "execution_secrets" {
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution_secrets.json
}

# The running code can do exactly one AWS thing: send e-mail from the verified identities.
resource "aws_iam_role" "task" {
  name               = "${var.name}-ecs-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}
data "aws_iam_policy_document" "task" {
  statement {
    actions   = ["ses:SendEmail"]
    resources = var.ses_identity_arns
  }
}
resource "aws_iam_role_policy" "task" {
  role   = aws_iam_role.task.id
  policy = data.aws_iam_policy_document.task.json
}

# ------------------------------------------------------------------ tasks
locals {
  image = { for s in local.services : s => "${aws_ecr_repository.this[s].repository_url}:${var.image_tag}" }
  def = {
    api    = { cpu = 512, memory = 1024, image = "api", command = null, port = 3000 }
    worker = { cpu = 256, memory = 512, image = "api", command = ["node", "dist/worker.js"], port = null }
    web    = { cpu = 256, memory = 512, image = "web", command = null, port = 3001 }
    site   = { cpu = 256, memory = 512, image = "site", command = null, port = 3002 }
    tools  = { cpu = 256, memory = 512, image = "api", command = ["node", "dist/db/migrate-cli.js"], port = null }
  }
}

resource "aws_ecs_task_definition" "this" {
  for_each                 = local.def
  family                   = "${var.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  runtime_platform {
    cpu_architecture        = "X86_64"
    operating_system_family = "LINUX"
  }
  container_definitions = jsonencode([{
    name         = each.key
    image        = local.image[each.value.image]
    essential    = true
    command      = each.value.command
    portMappings = each.value.port == null ? [] : [{ containerPort = each.value.port, protocol = "tcp" }]
    environment = each.key == "web" ? [
      { name = "PORT", value = "3001" },
      ] : each.key == "site" ? [
      { name = "PORT", value = "3002" },
      { name = "API_URL", value = "https://${var.hosts.api}" },
    ] : each.key == "tools" ? [{ name = "NODE_ENV", value = "production" }] : local.api_env
    secrets = each.key == "tools" ? local.tools_secrets : (each.key == "api" || each.key == "worker") ? local.api_secrets : []
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.this[each.key].name
        awslogs-region        = var.region
        awslogs-stream-prefix = each.key
      }
    }
    readonlyRootFilesystem = false
    linuxParameters        = { initProcessEnabled = true }
  }])
}

resource "aws_ecs_service" "lb" {
  for_each        = toset(local.services)
  name            = each.key
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.this[each.key].arn
  desired_count   = var.desired_count
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = var.app_subnet_ids
    security_groups = [var.app_sg_id]
  }
  load_balancer {
    target_group_arn = var.target_group_arns[each.key]
    container_name   = each.key
    container_port   = local.def[each.key].port
  }
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  deployment_circuit_breaker {
    enable   = true
    rollback = true # a release whose health checks fail goes back by itself
  }
  health_check_grace_period_seconds = 60
  enable_execute_command            = false
  lifecycle {
    # CI deploys by registering new task definition revisions and updating the service.
    ignore_changes = [task_definition, desired_count]
  }
}

resource "aws_ecs_service" "worker" {
  name            = "worker"
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.this["worker"].arn
  desired_count   = var.desired_count
  network_configuration {
    subnets         = var.app_subnet_ids
    security_groups = [var.app_sg_id]
  }
  capacity_provider_strategy {
    capacity_provider = var.fargate_spot_worker ? "FARGATE_SPOT" : "FARGATE"
    weight            = 1
  }
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  lifecycle {
    ignore_changes = [task_definition, desired_count]
  }
  depends_on = [aws_ecs_cluster_capacity_providers.this]
}

resource "aws_appautoscaling_target" "api" {
  max_capacity       = var.api_max_tasks
  min_capacity       = 1
  resource_id        = "service/${aws_ecs_cluster.this.name}/${aws_ecs_service.lb["api"].name}"
  scalable_dimension = "ecs:service:DesiredCount"
  service_namespace  = "ecs"
}
resource "aws_appautoscaling_policy" "api_cpu" {
  name               = "${var.name}-api-cpu"
  policy_type        = "TargetTrackingScaling"
  resource_id        = aws_appautoscaling_target.api.resource_id
  scalable_dimension = aws_appautoscaling_target.api.scalable_dimension
  service_namespace  = aws_appautoscaling_target.api.service_namespace
  target_tracking_scaling_policy_configuration {
    target_value = 60
    predefined_metric_specification { predefined_metric_type = "ECSServiceAverageCPUUtilization" }
    scale_in_cooldown  = 300
    scale_out_cooldown = 60
  }
}
