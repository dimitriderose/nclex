variable "aws_account_id" {
  description = "The 12-digit id of the AWS account to use. Set it in terraform.tfvars, which is not committed."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "The account id is 12 digits."
  }
}

variable "aws_profile" {
  description = "The AWS CLI profile to use. Always named, so the default profile is never used by accident."
  type        = string

  validation {
    condition     = length(var.aws_profile) > 0
    error_message = "Name a profile."
  }
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "project" {
  type    = string
  default = "nclex"
}

variable "budget_email" {
  description = "Where the billing alert goes. Set it in terraform.tfvars, which is not committed."
  type        = string

  validation {
    condition     = can(regex("^[^@ ]+@[^@ ]+\\.[^@ ]+$", var.budget_email))
    error_message = "Give an email address."
  }
}

variable "budget_usd" {
  type    = number
  default = 30
}

# List them with:
#   aws lightsail get-blueprints --profile <profile> --region us-east-1 --query "blueprints[?platform=='LINUX_UNIX'].[blueprintId,name]" --output table
variable "blueprint_id" {
  description = "The server's operating system. Changing it later does not touch an existing server."
  type        = string
  default     = "ubuntu_24_04"
}

# List them with:
#   aws lightsail get-bundles --profile <profile> --region us-east-1 --query "bundles[].[bundleId,price,ramSizeInGb,cpuCount,diskSizeInGb]" --output table
variable "bundle_id" {
  description = "The server's size: 4 GB, 2 vCPUs, 80 GB, 24 US dollars a month."
  type        = string
  default     = "medium_3_0"
}

# List them with: aws lightsail get-bucket-bundles --profile <profile> --region us-east-1
variable "bucket_bundle_id" {
  description = "The backup bucket's size: 5 GB, 1 US dollar a month."
  type        = string
  default     = "small_1_0"
}
