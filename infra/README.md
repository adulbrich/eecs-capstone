# Infrastructure (Terraform)

Provisions the AWS deployment for the EECS Capstone app in **us-west-2**:
a VPC (public app subnets + private ALB/RDS subnets, no NAT Gateway),
an internal ALB fronted by **CloudFront VPC origins**, an arm64 **Fargate**
service, **RDS** Postgres, a private **S3** assets bucket served via a second
CloudFront distribution (OAC), a private **S3** access-logs bucket written by
the ALB and the app distribution, ECR, IAM (task/execution roles + a GitHub
OIDC deploy role), SES, and Secrets Manager / SSM config.

Email is live: `infra/ses.tf` provisions the domain identity and the app runs
with `EMAIL_TRANSPORT=ses`. See DEPLOYMENT.md section 9.

See the full design in `../.claude/plans/` (the approved deployment plan).

## First-time setup

1. **Remote state (once):** create a private, versioned, encrypted S3 bucket
   (e.g. `eecs-capstone-tfstate`), then uncomment the `backend "s3"` block in
   `providers.tf`. State holds generated DB/auth secrets, so keep it private.
2. `cp terraform.tfvars.example terraform.tfvars` and fill in `github_owner`
   and `github_repo`. A copy of this repo under another owner also sets
   `github_owner_id` and `github_repo_id`, or the Deploy workflow cannot assume
   its role.
3. `terraform init`
4. `terraform apply`
   - The `aws_cloudfront_vpc_origin` resource takes **15-30+ minutes** to
     create. This is expected, not a hang.
   - The ECS service comes up at `desired_count = 0`, then Application Auto
     Scaling raises it to `var.app_min_tasks` with no image yet, so tasks
     crash-loop until the first deploy. Expected; see DEPLOYMENT.md step 4.

## After apply

- Set the real GitHub OAuth client secret:
  `aws --profile aws-capstone1 secretsmanager put-secret-value --secret-id eecs-capstone/github-client-secret --secret-string '<secret>'`
- Point the GitHub OAuth app callback at the `app_url` output.
- Run the **Deploy** GitHub Actions workflow to build/push the first image,
  migrate, and roll the service onto it. Scaling owns the task count.

## Naming and tagging convention

In a shared account, every resource is associated with this project two ways:

- **Tags:** the provider's `default_tags` stamps `Project`, `Environment`,
  `ManagedBy`, and `Repository` onto every taggable resource automatically.
  Filter the AWS console, Resource Groups, or Cost Explorer by `Project =
  eecs-capstone` to see (or bill) only this project. Most resources also carry an
  explicit `Name` tag for a readable console listing.
- **Names:** every resource name is prefixed with `var.project` (for example
  `eecs-capstone-alb`, `eecs-capstone-ecs-task`). The cluster, service, ECR repo,
  and task family are named exactly `eecs-capstone`.

To rename the project, change `var.project`. Note that the deploy workflow
(`.github/workflows/deploy.yml`, the `PROJECT` env) and `DEPLOYMENT.md` hardcode
`eecs-capstone` for the cluster/service/ECR/secret/SSM names, so update those to
match if you change it again. The Terraform remote-state bucket name (currently
`eecs-capstone-tfstate`) is intentionally independent of `var.project`: most
resources rename cleanly via `terraform apply`, but the state bucket needs a
manual `terraform init -migrate-state` to a new bucket, so don't assume renaming
`var.project` alone moves it too.

## Notes

- `terraform validate` / `plan` are safe; `apply` creates billable resources
  (ALB, RDS, Fargate, CloudFront). Rough cost ~$61-65/mo at the scaling floor.
- The deploy workflow owns ECS task-definition revisions and Application Auto
  Scaling owns `desired_count` (the service `ignore_changes` both), so
  re-running `apply` won't fight CI or the scaler.
