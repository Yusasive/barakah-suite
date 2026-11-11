variable "name" { type = string }
variable "vpc_id" { type = string }
variable "public_subnet_ids" { type = list(string) }
variable "alb_sg_id" { type = string }
variable "zone_id" {
  description = "The Route 53 hosted zone that holds the domain"
  type        = string
}
variable "hosts" {
  description = "Public host names, e.g. { site = \"staging.barakahsuite.com\", app = \"app.staging...\", api = \"api.staging...\" }"
  type        = object({ site = string, app = string, api = string })
}
variable "enable_waf" {
  type    = bool
  default = true
}
variable "waf_rate_limit" {
  description = "Requests per five minutes from one address before it is blocked for a while. Generous: many people share one address."
  type        = number
  default     = 2000
}
variable "deletion_protection" {
  type    = bool
  default = false
}
