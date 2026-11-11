variable "name" { type = string }
variable "cidr" {
  type    = string
  default = "10.20.0.0/16"
}
variable "azs" {
  description = "Two availability zones. The load balancer needs two; the data tier may use one task each in staging."
  type        = list(string)
}
variable "nat_gateways" {
  description = "1 in staging (cheaper, one point of failure for outbound calls). 2 in production, one per zone."
  type        = number
  default     = 1
}
