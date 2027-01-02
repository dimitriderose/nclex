terraform {
  # The bucket, Region and profile are given to "terraform init" (deploy/aws/README.md), so
  # that the account id stays out of this public repository.
  backend "s3" {
    key          = "production/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}
