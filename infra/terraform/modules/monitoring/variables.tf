variable "name" { type = string }
variable "alert_email" { type = string }
variable "alb_arn_suffix" { type = string }
variable "target_group_arn_suffixes" { type = map(string) }
variable "db_identifier" { type = string }
variable "db_min_free_storage_bytes" {
  description = "Alarm when free space falls below this. About 20 percent of the allocated size."
  type        = number
  default     = 4294967296
}
variable "redis_id" { type = string }
variable "cluster_name" { type = string }
variable "certificate_arn" { type = string }
