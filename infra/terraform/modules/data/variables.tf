variable "name" { type = string }
variable "data_subnet_ids" { type = list(string) }
variable "data_sg_id" { type = string }
variable "db_instance_class" {
  type    = string
  default = "db.t4g.small"
}
variable "db_storage_gb" {
  type    = number
  default = 20
}
variable "db_max_storage_gb" {
  type    = number
  default = 100
}
variable "multi_az" {
  type    = bool
  default = false
}
variable "backup_retention_days" {
  description = "35 in production (TRD 12.5). Staging may keep fewer."
  type        = number
  default     = 7
}
variable "deletion_protection" {
  type    = bool
  default = true
}
variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}
