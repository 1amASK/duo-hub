#!/usr/bin/env bash
# Direct Upload Duo Hub to Cloudflare Pages.
# Real snapshot and images stay outside the repo.
#
# From a repo checkout (builds first):
#   scripts/deploy.sh --snapshot /path/to/snapshot.json --assets /path/to/img
#
# From a prebuilt bundle (no repo, no npm; only npx wrangler):
#   scripts/deploy.sh --dist /path/to/dist --snapshot /path/to/snapshot.json --assets /path/to/img
#
# Required env:
#   CLOUDFLARE_API_TOKEN
#   CLOUDFLARE_ACCOUNT_ID
# Optional env:
#   CLOUDFLARE_PAGES_PROJECT   default: duo-hub
#   DUO_HUB_URL                if set, runs the Access check after deploy
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

SNAPSHOT=""
ASSETS=""
DIST=""
PROJECT="${CLOUDFLARE_PAGES_PROJECT:-duo-hub}"

usage() {
  echo "Usage: $0 --snapshot /path/to/snapshot.json [--assets /path/to/img] [--dist /path/to/dist] [--project name]" >&2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --snapshot)
      SNAPSHOT="${2:-}"
      shift 2
      ;;
    --assets)
      ASSETS="${2:-}"
      shift 2
      ;;
    --dist)
      DIST="${2:-}"
      shift 2
      ;;
    --project)
      PROJECT="${2:-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage
      exit 2
      ;;
  esac
done

if [[ -z "$SNAPSHOT" || ! -f "$SNAPSHOT" ]]; then
  echo "Provide --snapshot /path/to/snapshot.json (kept outside the repo)." >&2
  exit 2
fi

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" || -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
  echo "Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment." >&2
  exit 2
fi

# DUO_HUB_ALLOW_SAMPLE=1 is set only by publish.sh when it rolls back to the sample build.
if [[ "${DUO_HUB_ALLOW_SAMPLE:-}" != "1" ]] && grep -Eiq 'fake sample|sample data only|··0001|"last4": "0001"' "$SNAPSHOT"; then
  echo "Refusing to deploy the committed sample snapshot. Pass the real snapshot path." >&2
  exit 2
fi

if [[ -n "$DIST" ]]; then
  if [[ ! -d "$DIST" || ! -f "$DIST/index.html" ]]; then
    echo "--dist must be a prebuilt app directory that contains index.html." >&2
    exit 2
  fi
  DIST="$(cd "$DIST" && pwd)"
else
  if [[ ! -f "$ROOT/package.json" ]]; then
    echo "No --dist given and this is not a repo checkout. Pass --dist /path/to/dist." >&2
    exit 2
  fi
  (cd "$ROOT" && npm run build)
  DIST="$ROOT/dist"
fi

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/duo-hub-deploy.XXXXXX")"
cleanup() {
  rm -rf "$STAGE"
}
trap cleanup EXIT

cp -R "$DIST/." "$STAGE/"
rm -f "$STAGE/sample-snapshot.json" "$STAGE/snapshot.json"
cp "$SNAPSHOT" "$STAGE/snapshot.json"

if [[ -n "$ASSETS" ]]; then
  if [[ ! -d "$ASSETS" ]]; then
    echo "--assets must be a directory of exercise images." >&2
    exit 2
  fi
  mkdir -p "$STAGE/img"
  cp -R "$ASSETS/." "$STAGE/img/"
fi

npx wrangler pages deploy "$STAGE" --project-name "$PROJECT" --commit-dirty=true

if [[ -n "${DUO_HUB_URL:-}" ]]; then
  "$SCRIPT_DIR/check-access.sh" "$DUO_HUB_URL"
fi
