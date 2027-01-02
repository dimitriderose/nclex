output "state_bucket" {
  description = "Give this to \"terraform init\" in infra/envs/production."
  value       = aws_s3_bucket.state.bucket
}
