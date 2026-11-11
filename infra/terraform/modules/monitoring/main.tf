# The alerts of TRD 13.3 that can be built from AWS's own metrics. Alerts that need the application to report something
# (ledger integrity, payment-webhook lag, refresh-token reuse) wait for the application metrics work; see ADR 0018.
terraform {
  required_providers {
    aws = { source = "hashicorp/aws" }
  }
}

resource "aws_sns_topic" "alerts" {
  name              = "${var.name}-alerts"
  kms_master_key_id = "alias/aws/sns"
}
resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email # AWS sends a confirmation message that must be accepted once
}

locals {
  actions = [aws_sns_topic.alerts.arn]
}

# API error rate: more than 2 percent of requests failing with a 5xx for five minutes (high).
resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  alarm_name          = "${var.name}-api-error-rate"
  alarm_description   = "More than 2 percent of API requests are failing. See docs/runbooks/deploy.md (rollback)."
  comparison_operator = "GreaterThanThreshold"
  threshold           = 2
  evaluation_periods  = 5
  datapoints_to_alarm = 5
  treat_missing_data  = "notBreaching"
  metric_query {
    id          = "rate"
    expression  = "IF(requests > 20, 100 * errors / requests, 0)"
    label       = "Percent of requests failing"
    return_data = true
  }
  metric_query {
    id = "errors"
    metric {
      namespace   = "AWS/ApplicationELB"
      metric_name = "HTTPCode_Target_5XX_Count"
      period      = 60
      stat        = "Sum"
      dimensions  = { LoadBalancer = var.alb_arn_suffix, TargetGroup = var.target_group_arn_suffixes["api"] }
    }
  }
  metric_query {
    id = "requests"
    metric {
      namespace   = "AWS/ApplicationELB"
      metric_name = "RequestCount"
      period      = 60
      stat        = "Sum"
      dimensions  = { LoadBalancer = var.alb_arn_suffix, TargetGroup = var.target_group_arn_suffixes["api"] }
    }
  }
  alarm_actions = local.actions
  ok_actions    = local.actions
}

# Latency: p95 above 1.5 seconds for ten minutes (medium).
resource "aws_cloudwatch_metric_alarm" "api_latency" {
  alarm_name          = "${var.name}-api-latency-p95"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 1.5
  evaluation_periods  = 10
  datapoints_to_alarm = 10
  namespace           = "AWS/ApplicationELB"
  metric_name         = "TargetResponseTime"
  extended_statistic  = "p95"
  period              = 60
  treat_missing_data  = "notBreaching"
  dimensions          = { LoadBalancer = var.alb_arn_suffix, TargetGroup = var.target_group_arn_suffixes["api"] }
  alarm_actions       = local.actions
  ok_actions          = local.actions
}

# A service with no healthy task is down, whatever else is true.
resource "aws_cloudwatch_metric_alarm" "unhealthy" {
  for_each            = var.target_group_arn_suffixes
  alarm_name          = "${var.name}-${each.key}-no-healthy-tasks"
  alarm_description   = "No healthy ${each.key} task behind the load balancer."
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  evaluation_periods  = 2
  namespace           = "AWS/ApplicationELB"
  metric_name         = "HealthyHostCount"
  statistic           = "Minimum"
  period              = 60
  treat_missing_data  = "breaching"
  dimensions          = { LoadBalancer = var.alb_arn_suffix, TargetGroup = each.value }
  alarm_actions       = local.actions
  ok_actions          = local.actions
}

# Database: CPU above 80 percent for 15 minutes, free storage under 20 percent (high).
resource "aws_cloudwatch_metric_alarm" "db_cpu" {
  alarm_name          = "${var.name}-db-cpu"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 80
  evaluation_periods  = 3
  namespace           = "AWS/RDS"
  metric_name         = "CPUUtilization"
  statistic           = "Average"
  period              = 300
  dimensions          = { DBInstanceIdentifier = var.db_identifier }
  alarm_actions       = local.actions
  ok_actions          = local.actions
}
resource "aws_cloudwatch_metric_alarm" "db_storage" {
  alarm_name          = "${var.name}-db-free-storage"
  comparison_operator = "LessThanThreshold"
  threshold           = var.db_min_free_storage_bytes
  evaluation_periods  = 1
  namespace           = "AWS/RDS"
  metric_name         = "FreeStorageSpace"
  statistic           = "Minimum"
  period              = 300
  dimensions          = { DBInstanceIdentifier = var.db_identifier }
  alarm_actions       = local.actions
  ok_actions          = local.actions
}
resource "aws_cloudwatch_metric_alarm" "db_connections" {
  alarm_name          = "${var.name}-db-connections"
  alarm_description   = "Connections are close to the instance limit."
  comparison_operator = "GreaterThanThreshold"
  threshold           = 150
  evaluation_periods  = 3
  namespace           = "AWS/RDS"
  metric_name         = "DatabaseConnections"
  statistic           = "Maximum"
  period              = 300
  dimensions          = { DBInstanceIdentifier = var.db_identifier }
  alarm_actions       = local.actions
}

resource "aws_cloudwatch_metric_alarm" "redis_cpu" {
  alarm_name          = "${var.name}-redis-cpu"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 80
  evaluation_periods  = 3
  namespace           = "AWS/ElastiCache"
  metric_name         = "EngineCPUUtilization"
  statistic           = "Average"
  period              = 300
  dimensions          = { ReplicationGroupId = var.redis_id }
  alarm_actions       = local.actions
}

resource "aws_cloudwatch_metric_alarm" "api_cpu" {
  alarm_name          = "${var.name}-api-service-cpu"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 85
  evaluation_periods  = 5
  namespace           = "AWS/ECS"
  metric_name         = "CPUUtilization"
  statistic           = "Average"
  period              = 60
  dimensions          = { ClusterName = var.cluster_name, ServiceName = "api" }
  alarm_actions       = local.actions
}

# Certificate expiry within 21 days (medium). ACM renews by itself while the DNS validation record exists.
resource "aws_cloudwatch_metric_alarm" "certificate" {
  alarm_name          = "${var.name}-certificate-expiry"
  comparison_operator = "LessThanThreshold"
  threshold           = 21
  evaluation_periods  = 1
  namespace           = "AWS/CertificateManager"
  metric_name         = "DaysToExpiry"
  statistic           = "Minimum"
  period              = 86400
  dimensions          = { CertificateArn = var.certificate_arn }
  alarm_actions       = local.actions
}
