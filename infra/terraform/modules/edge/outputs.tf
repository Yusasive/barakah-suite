output "alb_arn" { value = aws_lb.this.arn }
output "alb_arn_suffix" { value = aws_lb.this.arn_suffix }
output "alb_dns_name" { value = aws_lb.this.dns_name }
output "target_group_arns" { value = { for k, t in aws_lb_target_group.svc : k => t.arn } }
output "target_group_arn_suffixes" { value = { for k, t in aws_lb_target_group.svc : k => t.arn_suffix } }
output "certificate_arn" { value = aws_acm_certificate.this.arn }
