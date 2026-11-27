#!/usr/bin/env bash
# Build and deploy the whole stack (poster + Babies Studio), then publish the
# studio page with a config.js pointing at this stack's sign-in and API.
#
#   npm run deploy          (stack insta-golf-poster; override with STACK_NAME=…)
#
# Needs the AWS CLI and SAM CLI, signed in as a profile that can deploy the
# stack (AWS_PROFILE, default "deployer", as in the README). The first deploy
# after the studio was added needs two new parameters, so run it guided once:
#
#   npm run build:lambda && sam deploy --guided --profile deployer
#
# and supply StudioUserEmail, AnthropicKeySecretArn and GeminiKeySecretArn when asked (saved to
# samconfig.toml after that). This script then works unattended.
set -euo pipefail

cd "$(dirname "$0")/.."
STACK_NAME="${STACK_NAME:-insta-golf-poster}"
# GitHub Actions signs in with an OIDC role, not a named profile: it sets
# DEPLOY_PROFILE to empty and the commands run without --profile.
PROFILE="${DEPLOY_PROFILE-${AWS_PROFILE:-deployer}}"
PROFILE_ARG=""
[ -n "$PROFILE" ] && PROFILE_ARG="--profile $PROFILE"
REGION="${AWS_REGION:-us-east-1}"
# aws/sam: installed ones if present, otherwise run from Docker.
source scripts/deploy-tools/aws-tools.sh
aws_() { aws $PROFILE_ARG --region "$REGION" "$@"; }

echo "① Building the Lambdas…"
npm run build:lambda

echo "② Deploying stack $STACK_NAME…"
sam deploy $PROFILE_ARG --region "$REGION" --stack-name "$STACK_NAME" --no-fail-on-empty-changeset

out() {
  aws_ cloudformation describe-stacks --stack-name "$STACK_NAME" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
SITE_BUCKET="$(out StudioSiteBucket)"
DIST_ID="$(out StudioDistributionId)"
URL="$(out StudioUrl)"

echo "③ Publishing the page to s3://$SITE_BUCKET…"
# Inside the repo, not /tmp: the Docker fallback only sees the repo.
tmp="$(mktemp -d "$PWD/.studio-site.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
cp web/studio/* "$tmp/"
cat > "$tmp/config.js" <<EOF
window.STUDIO_CONFIG = {
  apiUrl: "$(out StudioApiUrl)",
  cognitoDomain: "$(out StudioCognitoDomain)",
  clientId: "$(out StudioClientId)"
};
EOF
# no-cache: browsers re-check on every load, so a deploy shows up on the next
# reload instead of a stale app.js running against the new form.
aws_ s3 sync "$tmp/" "s3://$SITE_BUCKET/" --delete --cache-control "no-cache"
aws_ cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/*" >/dev/null

echo
echo "✅ Babies Studio: $URL"
echo "   First sign-in: use the temporary password Cognito emailed you, then set a"
echo "   password and scan the QR code with an authenticator app."
