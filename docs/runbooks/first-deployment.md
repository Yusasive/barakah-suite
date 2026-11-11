# First deployment of an environment

For staging. Production repeats it with its own variables (multi-AZ, longer backups, at least two tasks per service).

## What you need before you start

| Needed | Notes |
|---|---|
| An AWS account and an administrator to sign in as | Check that every service used is offered in the chosen region (ADR-002: `af-south-1`, fallback `eu-west-1`): RDS PostgreSQL 17, ElastiCache, ECS Fargate, ALB, WAF, SES, Secrets Manager, KMS. Instance sizes in `variables.tf` may need changing |
| A domain with a Route 53 hosted zone | The Client's domain. Staging uses `staging.<domain>`, `app.staging.<domain>` and `api.staging.<domain>` |
| An address for alarms | AWS sends one confirmation e-mail to accept |
| The GitHub repository | `owner/name`, for the deploy role |
| Terraform 1.9 or newer, the AWS CLI, Docker, `jq` | |

## 1. State bucket (once per AWS account)

```bash
aws s3api create-bucket --bucket barakah-terraform-state-<account-id> --region af-south-1 \
  --create-bucket-configuration LocationConstraint=af-south-1
aws s3api put-bucket-versioning --bucket barakah-terraform-state-<account-id> --versioning-configuration Status=Enabled
aws s3api put-bucket-encryption --bucket barakah-terraform-state-<account-id> \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"aws:kms"}}]}'
aws s3api put-public-access-block --bucket barakah-terraform-state-<account-id> \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws dynamodb create-table --table-name barakah-terraform-locks --attribute-definitions AttributeName=LockID,AttributeType=S \
  --key-schema AttributeName=LockID,KeyType=HASH --billing-mode PAY_PER_REQUEST --region af-south-1
```

The state contains the generated passwords, so keep this bucket private and give access only to the people who run Terraform.

## 2. Create the infrastructure

```bash
cd infra/terraform/envs/staging
# edit backend.tf (uncomment and fill in the bucket), then:
cp staging.tfvars.example staging.tfvars   # fill in domain, zone_id, alert_email, github_repo
terraform init
terraform plan -var-file=staging.tfvars    # read it
terraform apply -var-file=staging.tfvars
```

The certificate validates through DNS, which takes a few minutes. `desired_count` stays 0, so no service starts yet. Accept the alarm subscription e-mail. If the account already has the GitHub OIDC provider, set `create_github_oidc_provider = false`.

## 3. Let SES send

A new SES account is in the sandbox: it can only write to addresses you verify. Until you ask AWS for production access (console: SES, Account dashboard, Request production access), verify the addresses you will test with. The DKIM records are created by Terraform.

## 4. Set the payment key

The Paystack secret is created with a placeholder. Put the Client's **test** key in (see rotate-secrets.md). Never put a live key in staging.

## 5. Point Paystack at staging

In the Paystack **test** dashboard, set the webhook address to `https://<api host>/webhooks/paystack`.

## 6. Tell GitHub where to deploy

In the repository settings, add an environment named `staging` and these variables (values from `terraform output`):

| Variable | Value |
|---|---|
| `AWS_REGION` | the region |
| `STAGING_DEPLOY_ROLE_ARN` | `github_deploy_role_arn` |
| `STAGING_SUBNETS` | the private subnets, comma separated, no spaces |
| `STAGING_APP_SG` | `app_security_group` |
| `STAGING_API_HOST`, `STAGING_APP_HOST`, `STAGING_SITE_HOST` | `hosts.api`, `hosts.app`, `hosts.site` |

## 7. Prepare the database, then release

Images must exist before the database tasks can run, and the database tasks must run before the services. From a machine signed in to AWS, with the variables of `deploy.sh` set (`CLUSTER`, `PREFIX` both `barakah-staging`, `SUBNETS`, `SECURITY_GROUP`, `ECR_REGISTRY`, `API_HOST`, `AWS_REGION`):

```bash
TAG=$(git rev-parse HEAD)
aws ecr get-login-password | docker login --username AWS --password-stdin "$ECR_REGISTRY"
docker build --platform linux/amd64 -f infra/docker/api.Dockerfile -t "$ECR_REGISTRY/barakah-staging/api:$TAG" . && docker push "$ECR_REGISTRY/barakah-staging/api:$TAG"
for app in web site; do
  docker build --platform linux/amd64 -f infra/docker/$app.Dockerfile \
    --build-arg NEXT_PUBLIC_API_URL=https://$API_HOST --build-arg NEXT_PUBLIC_APP_URL=https://<app host> --build-arg NEXT_PUBLIC_SITE_URL=https://<site host> \
    -t "$ECR_REGISTRY/barakah-staging/$app:$TAG" . && docker push "$ECR_REGISTRY/barakah-staging/$app:$TAG"
done

infra/scripts/deploy.sh tools "$TAG" node dist/db/bootstrap-cli.js   # creates the four database roles and hands the database to the migrator
infra/scripts/deploy.sh tools "$TAG" node dist/billing/seed-cli.js   # example plans (staging only; the Client sets real prices)
infra/scripts/deploy.sh release "$TAG"                               # migrates, starts the services, waits, checks /health/ready
```

After this, releases are the **Deploy to staging** workflow in GitHub Actions (or `deploy.sh release`). The seed step is only ever run again if the plans table is empty.

## 8. Check it

- `https://<api host>/health/ready` answers 200 and `https://<site host>/pricing` shows plans.
- Sign up on `https://<app host>/signup`, receive the e-mail (to a verified address while SES is in the sandbox), confirm, log in, create an invoice.
- CloudWatch: the log groups `/ecs/barakah-staging/*` have entries and no alarm is in the ALARM state.
- Record in the run log what you had to change in this document.
