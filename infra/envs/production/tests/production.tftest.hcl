# Runs without an AWS account: terraform init -backend=false && terraform test
mock_provider "aws" {}

variables {
  aws_account_id = "123456789012"
  aws_profile    = "test"
  budget_email   = "someone@example.com"
}

run "plan" {
  command = apply

  assert {
    condition     = aws_lightsail_instance.server.blueprint_id == "ubuntu_24_04" && aws_lightsail_instance.server.bundle_id == "medium_3_0"
    error_message = "Wrong operating system or size."
  }

  assert {
    condition     = aws_lightsail_instance.server.ip_address_type == "ipv4"
    error_message = "The server must not have an IPv6 address."
  }

  assert {
    condition = toset([for p in aws_lightsail_instance_public_ports.server.port_info : "${p.protocol}/${p.from_port}-${p.to_port}"]) == toset(
      ["tcp/80-80", "tcp/443-443", "udp/443-443", "tcp/22-22"]
    )
    error_message = "Wrong ports are open."
  }

  assert {
    condition = alltrue([
      for p in aws_lightsail_instance_public_ports.server.port_info :
      p.from_port != 22 || (toset(p.cidr_list_aliases) == toset(["lightsail-connect"]) && length(coalesce(p.cidrs, [])) == 0)
    ])
    error_message = "SSH must be open only to Lightsail's browser terminal."
  }

  assert {
    condition     = aws_lightsail_bucket.backups.bundle_id == "small_1_0" && !strcontains(aws_lightsail_bucket.backups.name, var.aws_account_id)
    error_message = "Wrong bucket size, or the account id is in its name."
  }

  assert {
    condition     = aws_budgets_budget.lightsail.limit_amount == "30" && one(aws_budgets_budget.lightsail.cost_filter).name == "Service"
    error_message = "Wrong budget."
  }
}

# The mock keeps the first server. Another blueprint must only warn, and change nothing.
run "another_blueprint_leaves_the_server_alone" {
  command = plan

  variables {
    blueprint_id = "ubuntu_26_04"
  }

  expect_failures = [check.blueprint]

  assert {
    condition     = aws_lightsail_instance.server.blueprint_id == "ubuntu_24_04"
    error_message = "The server would be replaced."
  }
}

run "bad_account_id" {
  command = plan

  variables {
    aws_account_id = "12"
  }

  expect_failures = [var.aws_account_id]
}
