# Source this to get `aws` and `sam` commands: the installed ones when they're
# on PATH, otherwise the same tools inside a Docker image built on first use.
# Credentials and SAM's saved settings come from ~/.aws and the repo, which are
# mounted in, so `aws configure` inside the container persists on the host.
_DT_IMAGE=insta-golf-deploy-tools
_DT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_DT_REPO="$(cd "$_DT_DIR/../.." && pwd)"

_dt_run() {
  if ! docker image inspect "$_DT_IMAGE" >/dev/null 2>&1; then
    echo "Building the $_DT_IMAGE Docker image (one time, a minute or two)…" >&2
    docker build -q -t "$_DT_IMAGE" "$_DT_DIR" >&2 || return 1
  fi
  mkdir -p "$HOME/.aws"
  # A string, not an array: bash 4.2 (CentOS 7) with `set -u` rejects an
  # empty array expansion as unbound.
  local tty="-i"
  if [ -t 0 ] && [ -t 1 ]; then tty="-it"; fi
  docker run --rm $tty \
    -v "$HOME/.aws:/root/.aws" \
    -v "$_DT_REPO:$_DT_REPO" -w "$PWD" \
    -e AWS_PROFILE -e AWS_REGION -e AWS_DEFAULT_REGION \
    -e SAM_CLI_TELEMETRY=0 \
    "$_DT_IMAGE" "$@"
}

command -v aws >/dev/null 2>&1 || aws() { _dt_run aws "$@"; }
command -v sam >/dev/null 2>&1 || sam() { _dt_run sam "$@"; }
