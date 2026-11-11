variable "name" { type = string }
variable "region" { type = string }
variable "app_subnet_ids" { type = list(string) }
variable "app_sg_id" { type = string }
variable "target_group_arns" { type = map(string) }
variable "secret_arns" { type = map(string) }
variable "kms_key_arn" { type = string }
variable "ses_identity_arns" {
  description = "The SES identities the API may send from"
  type        = list(string)
}
variable "image_tag" {
  description = "Initial image tag. After the first deployment CI registers new task definition revisions and Terraform ignores them."
  type        = string
  default     = "initial"
}
variable "desired_count" {
  description = "0 until the first images have been pushed (docs/runbooks/deploy.md), then 1 in staging and at least 2 in production"
  type        = number
  default     = 0
}
variable "api_max_tasks" {
  type    = number
  default = 4
}
variable "hosts" {
  type = object({ site = string, app = string, api = string })
}
variable "email_from" { type = string }
variable "log_retention_days" {
  type    = number
  default = 30
}
variable "fargate_spot_worker" {
  description = "The worker can be interrupted and retried safely, so staging runs it on Spot"
  type        = bool
  default     = true
}
