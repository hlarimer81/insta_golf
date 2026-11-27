#!/usr/bin/env bash
# One-time setup: the IAM role .github/workflows/deploy.yml assumes to deploy
# the insta-golf-poster stack. Run with an admin profile:
#
#   bash scripts/deploy-tools/github-deploy-role.sh
#
# Only workflow runs on this repo's main branch can assume it (not other
# branches, tags or pull requests), and it can only touch this stack and the
# resources in it -- not the account's other stacks. Re-running updates the
# trust and permissions in place.
set -euo pipefail
cd "$(dirname "$0")/../.."

ROLE=insta-golf-github-deploy
A=103690404054
R=us-east-1
export AWS_PROFILE="${AWS_PROFILE:-deployer}" AWS_REGION="$R"
source scripts/deploy-tools/aws-tools.sh

# Inside the repo, not /tmp: the Docker fallback for aws only sees the repo.
tmp="$(mktemp -d "$PWD/.deploy-role.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

# GitHub sends the subject either by name or, with immutable ids turned on,
# as owner@id/repo@id; accept both, main only.
cat > "$tmp/trust.json" <<EOF
{"Version":"2012-10-17","Statement":[{"Effect":"Allow",
 "Principal":{"Federated":"arn:aws:iam::$A:oidc-provider/token.actions.githubusercontent.com"},
 "Action":"sts:AssumeRoleWithWebIdentity",
 "Condition":{"StringEquals":{"token.actions.githubusercontent.com:aud":"sts.amazonaws.com",
   "token.actions.githubusercontent.com:sub":[
     "repo:hlarimer81/insta_golf:ref:refs/heads/main",
     "repo:hlarimer81@16246351/insta_golf@1327115457:ref:refs/heads/main"]}}}]}
EOF

cat > "$tmp/policy.json" <<EOF
{"Version":"2012-10-17","Statement":[
 {"Sid":"ThisStackOnly","Effect":"Allow","Action":"cloudformation:*","Resource":[
   "arn:aws:cloudformation:$R:$A:stack/insta-golf-poster/*",
   "arn:aws:cloudformation:$R:$A:stack/aws-sam-cli-managed-default/*",
   "arn:aws:cloudformation:$R:$A:changeSet/*",
   "arn:aws:cloudformation:$R:aws:transform/Serverless-2016-10-31"]},
 {"Sid":"CfnRead","Effect":"Allow","Action":["cloudformation:ValidateTemplate","cloudformation:GetTemplateSummary","cloudformation:ListStacks","cloudformation:DescribeStacks"],"Resource":"*"},
 {"Sid":"SamArtifactsAndSite","Effect":"Allow","Action":"s3:*","Resource":[
   "arn:aws:s3:::aws-sam-cli-managed-default-samclisourcebucket-*",
   "arn:aws:s3:::aws-sam-cli-managed-default-samclisourcebucket-*/*",
   "arn:aws:s3:::insta-golf-poster-studiositebucket-*",
   "arn:aws:s3:::insta-golf-poster-studiositebucket-*/*"]},
 {"Sid":"Functions","Effect":"Allow","Action":"lambda:*","Resource":"arn:aws:lambda:$R:$A:function:insta-golf-poster-*"},
 {"Sid":"FunctionRoles","Effect":"Allow","Action":["iam:GetRole","iam:CreateRole","iam:DeleteRole","iam:UpdateRole","iam:TagRole","iam:UntagRole","iam:PassRole","iam:AttachRolePolicy","iam:DetachRolePolicy","iam:PutRolePolicy","iam:DeleteRolePolicy","iam:GetRolePolicy","iam:ListRolePolicies","iam:ListAttachedRolePolicies","iam:UpdateAssumeRolePolicy"],"Resource":"arn:aws:iam::$A:role/insta-golf-poster-*"},
 {"Sid":"JobsTable","Effect":"Allow","Action":"dynamodb:*","Resource":"arn:aws:dynamodb:$R:$A:table/insta-golf-poster-*"},
 {"Sid":"Schedule","Effect":"Allow","Action":"events:*","Resource":"arn:aws:events:$R:$A:rule/insta-golf-poster-*"},
 {"Sid":"HttpApi","Effect":"Allow","Action":["apigateway:GET","apigateway:POST","apigateway:PUT","apigateway:PATCH","apigateway:DELETE","apigateway:TagResource","apigateway:UntagResource"],"Resource":["arn:aws:apigateway:$R::/apis","arn:aws:apigateway:$R::/apis/a9z7biowk2","arn:aws:apigateway:$R::/apis/a9z7biowk2/*","arn:aws:apigateway:$R::/tags/*"]},
 {"Sid":"SignIn","Effect":"Allow","Action":"cognito-idp:*","Resource":"arn:aws:cognito-idp:$R:$A:userpool/us-east-1_QFM20pbce"},
 {"Sid":"SignInDomain","Effect":"Allow","Action":"cognito-idp:DescribeUserPoolDomain","Resource":"*"},
 {"Sid":"Cdn","Effect":"Allow","Action":["cloudfront:GetDistribution","cloudfront:GetDistributionConfig","cloudfront:UpdateDistribution","cloudfront:CreateInvalidation","cloudfront:GetInvalidation","cloudfront:TagResource","cloudfront:ListTagsForResource"],"Resource":"arn:aws:cloudfront::$A:distribution/E19NNF1FE4LBR1"},
 {"Sid":"CdnPolicies","Effect":"Allow","Action":["cloudfront:GetOriginAccessControl","cloudfront:GetOriginAccessControlConfig","cloudfront:UpdateOriginAccessControl","cloudfront:GetResponseHeadersPolicy","cloudfront:GetResponseHeadersPolicyConfig","cloudfront:UpdateResponseHeadersPolicy"],"Resource":"*"}
]}
EOF

if aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  aws iam update-assume-role-policy --role-name "$ROLE" --policy-document "file://$tmp/trust.json"
else
  aws iam create-role --role-name "$ROLE" \
    --description "GitHub Actions deploy of the insta-golf-poster stack (main branch only)" \
    --assume-role-policy-document "file://$tmp/trust.json" >/dev/null
fi
aws iam put-role-policy --role-name "$ROLE" --policy-name deploy-insta-golf-poster \
  --policy-document "file://$tmp/policy.json"
echo "✅ $ROLE is ready: arn:aws:iam::$A:role/$ROLE"
