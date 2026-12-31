#!/usr/bin/env bash
# Usage: PROJECT=my-project BUCKET=my-bucket ./scripts/deploy-gcp.sh
set -euo pipefail
: "${PROJECT:?Set PROJECT}" "${BUCKET:?Set BUCKET}"
REGION="${REGION:-us-central1}"
ACCOUNT="shardrive@${PROJECT}.iam.gserviceaccount.com"

gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com --project "$PROJECT"
gcloud storage buckets describe "gs://$BUCKET" --project "$PROJECT" >/dev/null 2>&1 ||
  gcloud storage buckets create "gs://$BUCKET" --project "$PROJECT" --location "$REGION" \
    --uniform-bucket-level-access --public-access-prevention
gcloud iam service-accounts describe "$ACCOUNT" --project "$PROJECT" >/dev/null 2>&1 ||
  gcloud iam service-accounts create shardrive --project "$PROJECT"
gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --project "$PROJECT" \
  --member "serviceAccount:$ACCOUNT" --role roles/storage.objectUser >/dev/null

# Demo workspaces expire through a bucket rule.
RULE="$(mktemp)"
trap 'rm -f "$RULE"' EXIT
echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":2,"matchesPrefix":["guest/"]}}]}' >"$RULE"
gcloud storage buckets update "gs://$BUCKET" --project "$PROJECT" --lifecycle-file "$RULE"

gcloud run deploy shardrive --source . --project "$PROJECT" --region "$REGION" --allow-unauthenticated \
  --service-account "$ACCOUNT" --memory 1Gi --concurrency 40 --min-instances 0 --max-instances 3 \
  --update-env-vars "STORAGE_DRIVER=gcs,GCS_BUCKET=$BUCKET"
