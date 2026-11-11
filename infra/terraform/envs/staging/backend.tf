# State lives in S3 with locking, created once by hand (docs/runbooks/first-deployment.md). The state holds generated
# secrets, so the bucket must be private, encrypted and versioned. Fill in the names, then run: terraform init
terraform {
  backend "s3" {
    # bucket         = "barakah-terraform-state-<account-id>"
    # key            = "staging/terraform.tfstate"
    # region         = "af-south-1"
    # dynamodb_table = "barakah-terraform-locks"
    # encrypt        = true
  }
}
