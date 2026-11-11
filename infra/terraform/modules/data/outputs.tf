output "db_identifier" { value = aws_db_instance.this.identifier }
output "db_address" { value = aws_db_instance.this.address }
output "redis_id" { value = aws_elasticache_replication_group.this.id }
output "kms_key_arn" { value = aws_kms_key.data.arn }
output "secret_arns" {
  description = "Every secret by its environment variable name"
  value       = merge({ for k, s in aws_secretsmanager_secret.generated : k => s.arn }, { PAYSTACK_SECRET_KEY = aws_secretsmanager_secret.paystack.arn })
}
