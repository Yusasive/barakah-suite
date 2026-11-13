# Runbooks

Short, step-by-step documents for operating Barakah Suite on AWS. Each says what it was checked against.

| Runbook | Use it when |
|---|---|
| [full-deployment-guide.md](full-deployment-guide.md) | **Start here.** Going live end to end on Render and Netlify, including Google sign-in |
| [render-free.md](render-free.md) | A free demo on Render, all four services, step by step |
| [first-deployment.md](first-deployment.md) | Creating an environment from nothing on AWS |
| [deploy.md](deploy.md) | Releasing a version, or rolling one back |
| [restore-database.md](restore-database.md) | Data was lost or damaged |
| [rotate-secrets.md](rotate-secrets.md) | A secret leaked, or on a schedule |

Still to write, as the features they cover are built (TRD 13.4): replay failed payment webhooks, fix a stuck job, reverse a wrong posting, block an abusive company, respond to a data incident, onboard a new platform staff member.

**Honesty note.** Everything here was written against the Terraform in `infra/terraform` and the scripts in `infra/scripts`. The container images, the database preparation order and the services were rehearsed on a development machine (`infra/scripts/rehearse.sh`). The AWS steps themselves have **not yet been run**, because no AWS account was available when this was written. Expect to correct them on the first real run, and fix this document when you do.
