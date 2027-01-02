output "static_ip" {
  description = "The address for the DNS record."
  value       = aws_lightsail_static_ip.server.ip_address
}

output "bucket_name" {
  description = "setup.sh asks for it."
  value       = aws_lightsail_bucket.backups.name
}

output "server_name" {
  value = aws_lightsail_instance.server.name
}

output "next_steps" {
  value = <<-EOT
    1. In Cloudflare, add an A record for your domain: ${aws_lightsail_static_ip.server.ip_address}, DNS only.
    2. In the Lightsail console, open ${aws_lightsail_instance.server.name}, choose "Connect using SSH", and run:
       curl -fsSL https://raw.githubusercontent.com/dimitriderose/nclex/main/deploy/aws/setup.sh -o setup.sh && sudo bash setup.sh
       When it asks for the bucket, give: ${aws_lightsail_bucket.backups.name}
  EOT
}
