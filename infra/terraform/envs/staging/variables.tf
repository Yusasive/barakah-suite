variable "region" {
  description = "ADR-002: af-south-1 (Cape Town) for latency and residency, if every service used here is offered there. The fallback is eu-west-1."
  type        = string
  default     = "af-south-1"
}
variable "domain" {
  description = "The registered domain, for example barakahsuite.com. Its Route 53 hosted zone must already exist."
  type        = string
}
variable "zone_id" { type = string }
variable "alert_email" {
  description = "Where alarms are sent"
  type        = string
}
variable "github_repo" {
  description = "owner/name of the repository allowed to deploy"
  type        = string
}
variable "create_github_oidc_provider" {
  type    = bool
  default = true
}
variable "desired_count" {
  description = "Leave at 0 for the first apply. Set to 1 after the first images are pushed."
  type        = number
  default     = 0
}
variable "enable_waf" {
  type    = bool
  default = true
}
