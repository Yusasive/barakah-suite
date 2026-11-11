variable "name" { type = string }
variable "github_repo" {
  description = "owner/name of the repository that may deploy"
  type        = string
}
variable "branch" {
  type    = string
  default = "main"
}
variable "create_oidc_provider" {
  description = "False if the account already has the GitHub provider"
  type        = bool
  default     = true
}
variable "ecr_repository_arns" { type = list(string) }
variable "cluster_name" { type = string }
variable "pass_role_arns" { type = list(string) }
variable "task_family_prefix" { type = string }
