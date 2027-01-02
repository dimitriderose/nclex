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
