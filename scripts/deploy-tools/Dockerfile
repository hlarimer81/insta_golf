# AWS CLI + SAM CLI for machines that can't install them natively (this one is
# CentOS 7, whose glibc 2.17 is too old for the current SAM CLI installer).
# Used by scripts/deploy-tools/aws-tools.sh only when aws/sam aren't on PATH.
FROM python:3.12-slim
RUN pip install --no-cache-dir awscli aws-sam-cli && aws --version && sam --version
WORKDIR /work
