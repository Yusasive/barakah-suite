#!/usr/bin/env bash
# Deploys images that are already in ECR, or runs a one-off database task. Used by CI and, in an emergency, by hand.
#
#   deploy.sh release <tag>                  migrate, then roll the services to <tag>
#   deploy.sh tools <tag> <command...>       run one command in the tools task, for example: node dist/db/bootstrap-cli.js
#
# Needs: aws, jq, and the variables below (CI sets them from `terraform output`).
set -euo pipefail
: "${AWS_REGION:?}" "${CLUSTER:?}" "${PREFIX:?}" "${SUBNETS:?}" "${SECURITY_GROUP:?}" "${ECR_REGISTRY:?}" "${API_HOST:?}"
REPO_PREFIX="${REPO_PREFIX:-$PREFIX}"   # the ECR repositories are named <prefix>/api, <prefix>/web, <prefix>/site

register() { # family, repository -> prints the new task definition ARN, with only the image changed
  local family=$1 repo=$2 tag=$3
  aws ecs describe-task-definition --task-definition "$family" --query taskDefinition --output json \
    | jq --arg img "$ECR_REGISTRY/$REPO_PREFIX/$repo:$tag" \
        '.containerDefinitions[0].image = $img
         | del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities, .registeredAt, .registeredBy)' \
    > "/tmp/$family.json"
  aws ecs register-task-definition --cli-input-json "file:///tmp/$family.json" --query taskDefinition.taskDefinitionArn --output text
}

run_tools() { # task definition ARN, command words... -> exits non-zero unless the command succeeded
  local td=$1; shift
  local cmd; cmd=$(printf '%s\n' "$@" | jq -R . | jq -sc .)
  local arn
  arn=$(aws ecs run-task --cluster "$CLUSTER" --launch-type FARGATE --task-definition "$td" \
    --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SECURITY_GROUP],assignPublicIp=DISABLED}" \
    --overrides "{\"containerOverrides\":[{\"name\":\"tools\",\"command\":$cmd}]}" \
    --query 'tasks[0].taskArn' --output text)
  [ "$arn" != "None" ] || { echo "The task could not be started"; exit 1; }
  echo "Running: $* ($arn)"
  aws ecs wait tasks-stopped --cluster "$CLUSTER" --tasks "$arn"
  local code
  code=$(aws ecs describe-tasks --cluster "$CLUSTER" --tasks "$arn" --query 'tasks[0].containers[0].exitCode' --output text)
  local id=${arn##*/}
  echo "--- output ---"
  aws logs get-log-events --log-group-name "/ecs/$PREFIX/tools" --log-stream-name "tools/tools/$id" --query 'events[].message' --output text || true
  [ "$code" = "0" ] || { echo "The command failed with exit code $code"; exit 1; }
}

case "${1:-}" in
  tools)
    tag=${2:?tag}; shift 2
    run_tools "$(register "$PREFIX-tools" api "$tag")" "$@"
    ;;
  release)
    tag=${2:?tag}
    echo "Releasing $tag"
    # 1. The database first. Migrations are backwards compatible (expand, then contract), so the running version keeps working.
    run_tools "$(register "$PREFIX-tools" api "$tag")" node dist/db/migrate-cli.js
    # 2. New task definitions, then the services. A release whose health checks fail rolls itself back (circuit breaker).
    declare -A td
    td[api]=$(register "$PREFIX-api" api "$tag")
    td[worker]=$(register "$PREFIX-worker" api "$tag")
    td[web]=$(register "$PREFIX-web" web "$tag")
    td[site]=$(register "$PREFIX-site" site "$tag")
    for s in api worker web site; do
      # Services are created with no tasks. The first release starts them (MIN_TASKS, default 1); later ones keep the count.
      have=$(aws ecs describe-services --cluster "$CLUSTER" --services "$s" --query 'services[0].desiredCount' --output text)
      extra=()
      [ "$have" = "0" ] && extra=(--desired-count "${MIN_TASKS:-1}")
      aws ecs update-service --cluster "$CLUSTER" --service "$s" --task-definition "${td[$s]}" ${extra[@]+"${extra[@]}"} --query 'service.serviceName' --output text >/dev/null
    done
    aws ecs wait services-stable --cluster "$CLUSTER" --services api worker web site
    # 3. Confirm the live answer, not just the task state.
    for i in $(seq 1 30); do
      if curl -fsS "https://$API_HOST/health/ready" >/dev/null; then echo "Release $tag is live and ready"; exit 0; fi
      sleep 5
    done
    echo "The API is not answering ready after the release. Roll back: docs/runbooks/deploy.md"; exit 1
    ;;
  *) sed -n 2,8p "$0"; exit 2 ;;
esac
