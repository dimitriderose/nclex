# The Lightsail server that runs the app (deploy/aws/), its address and firewall, the bucket
# for database backups, and a billing alert. No secrets belong here: setup.sh asks for the
# Claude key on the server.

provider "aws" {
  region  = var.region
  profile = var.aws_profile
  # Refuses to touch any other account, whatever the profile points to
  allowed_account_ids = [var.aws_account_id]

  default_tags {
    tags = {
      Project     = var.project
      Environment = "production"
      ManagedBy   = "terraform"
    }
  }
}

locals {
  name = "${var.project}-production"
  # Bucket names are shared by all AWS customers. The ending is a short hash of the
  # account id, which only keeps it out of plain sight.
  bucket_name = "${var.project}-backups-${substr(sha256(var.aws_account_id), 0, 10)}"
}

resource "aws_lightsail_instance" "server" {
  name              = local.name
  availability_zone = "${var.region}a"
  blueprint_id      = var.blueprint_id
  bundle_id         = var.bundle_id
  # Over IPv6 the app could not see a visitor's real address, so the server has none
  ip_address_type = "ipv4"

  lifecycle {
    # The database is on this server's disk. A plan that would replace it fails instead.
    prevent_destroy = true
    # A new operating system or first-boot script would replace the server. See the check below.
    ignore_changes = [blueprint_id, user_data]
  }
}

# Says so when blueprint_id no longer matches the server, which Terraform otherwise ignores
check "blueprint" {
  assert {
    condition     = aws_lightsail_instance.server.blueprint_id == var.blueprint_id
    error_message = "The server still runs ${aws_lightsail_instance.server.blueprint_id}. blueprint_id only applies to a new server: see \"Rebuilding the server\" in deploy/aws/README.md."
  }
}

resource "aws_lightsail_static_ip" "server" {
  name = "${local.name}-ip"
}

resource "aws_lightsail_static_ip_attachment" "server" {
  static_ip_name = aws_lightsail_static_ip.server.name
  instance_name  = aws_lightsail_instance.server.name

  lifecycle {
    # A new server with the old name still needs attaching
    replace_triggered_by = [aws_lightsail_instance.server.arn]
  }
}

# These are all the server's firewall rules: any other is removed.
resource "aws_lightsail_instance_public_ports" "server" {
  instance_name = aws_lightsail_instance.server.name

  port_info {
    protocol  = "tcp"
    from_port = 80
    to_port   = 80
    cidrs     = ["0.0.0.0/0"]
  }

  port_info {
    protocol  = "tcp"
    from_port = 443
    to_port   = 443
    cidrs     = ["0.0.0.0/0"]
  }

  port_info {
    protocol  = "udp"
    from_port = 443
    to_port   = 443
    cidrs     = ["0.0.0.0/0"]
  }

  # SSH only from the terminal inside the Lightsail console
  port_info {
    protocol          = "tcp"
    from_port         = 22
    to_port           = 22
    cidr_list_aliases = ["lightsail-connect"]
  }

  lifecycle {
    replace_triggered_by = [aws_lightsail_instance.server.arn]
  }
}

resource "aws_lightsail_bucket" "backups" {
  name      = local.bucket_name
  bundle_id = var.bucket_bundle_id

  lifecycle {
    prevent_destroy = true
  }
}

# Lets the server write backups without any access keys
resource "aws_lightsail_bucket_resource_access" "server" {
  bucket_name   = aws_lightsail_bucket.backups.name
  resource_name = aws_lightsail_instance.server.name

  lifecycle {
    replace_triggered_by = [aws_lightsail_instance.server.arn]
  }
}

# An email when the month's Lightsail cost passes, or looks like passing, the limit. It counts
# everything on Lightsail in the account, which is meant to be this app alone: the account's
# other services are left out. A warning only: nothing is stopped.
resource "aws_budgets_budget" "lightsail" {
  name         = "${var.project}-lightsail-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_filter {
    name   = "Service"
    values = ["Amazon Lightsail"]
  }

  # Or AWS credits would hide the cost until they ran out
  cost_types {
    include_credit = false
  }

  dynamic "notification" {
    for_each = ["ACTUAL", "FORECASTED"]

    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = 100
      threshold_type             = "PERCENTAGE"
      notification_type          = notification.value
      subscriber_email_addresses = [var.budget_email]
    }
  }
}
