output "cluster_name" { value = aws_ecs_cluster.this.name }
output "ecr_repository_urls" { value = { for k, r in aws_ecr_repository.this : k => r.repository_url } }
output "ecr_repository_arns" { value = [for r in aws_ecr_repository.this : r.arn] }
output "task_families" { value = { for k, t in aws_ecs_task_definition.this : k => t.family } }
output "execution_role_arn" { value = aws_iam_role.execution.arn }
output "task_role_arn" { value = aws_iam_role.task.arn }
output "tools_log_group" { value = aws_cloudwatch_log_group.this["tools"].name }
