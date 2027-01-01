#!/usr/bin/env bash
# Publish Duo Hub with a real snapshot, but only while Cloudflare Access gates the site.
#
#   1. Pre-check: production + latest preview hostnames must redirect to Cloudflare Access.
#      If not, stop BEFORE uploading anything real.
#   2. Deploy the app + real snapshot + images (scripts/deploy.sh).
#   3. Post-check the same URLs. If anything is exposed, redeploy the sample-only build and fail loudly.
#
# Required env:
#   CLOUDFLARE_API_TOKEN        Pages edit token
#   CLOUDFLARE_ACCOUNT_ID       Cloudflare account ID
#   DUO_HUB_SNAPSHOT            real snapshot.json, kept outside the repo
# Optional env:
#   CLOUDFLARE_PAGES_PROJECT    default: duo-hub
#   DUO_HUB_URL                 default: https://<project>.pages.dev
#   DUO_HUB_DIST                prebuilt app directory (default: build with npm run build)
#   DUO_HUB_ASSETS              directory of exercise images
#   DUO_HUB_SAMPLE_SNAPSHOT     sample snapshot used for the fallback redeploy (default: sample-snapshot.json)
#   DUO_HUB_SAMPLE_ASSETS       sample images for the fallback redeploy (default: public/img)
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

PROJECT="${CLOUDFLARE_PAGES_PROJECT:-duo-hub}"
PROD="${DUO_HUB_URL:-https://${PROJECT}.pages.dev}"
PROD="${PROD%/}"
SNAPSHOT="${DUO_HUB_SNAPSHOT:-}"
ASSETS="${DUO_HUB_ASSETS:-}"
DIST="${DUO_HUB_DIST:-}"
SAMPLE_SNAPSHOT="${DUO_HUB_SAMPLE_SNAPSHOT:-$ROOT/sample-snapshot.json}"
SAMPLE_ASSETS="${DUO_HUB_SAMPLE_ASSETS:-$ROOT/public/img}"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] $*"; }

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" || -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
  log "FAIL: set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment."
  exit 2
fi
if [[ -z "$SNAPSHOT" || ! -f "$SNAPSHOT" ]]; then
  log "FAIL: set DUO_HUB_SNAPSHOT to the real snapshot.json (kept outside the repo)."
  exit 2
fi

latest_preview() {
  curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/$PROJECT/deployments?per_page=1" \
  | python3 -c 'import json,sys
d=json.load(sys.stdin)
r=d.get("result") or []
print(r[0]["url"] if r else "")' 2>/dev/null
}

# Returns 0 only if every URL answers 302/403 pointing at a Cloudflare Access login.
check_gated() {
  local label="$1" preview fail=0 url code loc attempt hdr body
  preview="$(latest_preview)"
  local urls=("$PROD/" "$PROD/snapshot.json" "$PROD/img/")
  if [[ -n "$preview" ]]; then
    urls+=("${preview%/}/" "${preview%/}/snapshot.json" "${preview%/}/img/")
  else
    log "$label: could not list the latest preview deployment; treating as not verified."
    fail=1
  fi
  for url in "${urls[@]}"; do
    code=""; loc=""
    for attempt in 1 2 3; do
      hdr="$(curl -sS -D - -o "${TMPDIR:-/tmp}/duo-hub-publish-body.txt" -A 'DuoHubAccessCheck/1.0' --max-redirs 0 --max-time 30 "$url" 2>/dev/null || true)"
      code="$(printf '%s\n' "$hdr" | awk 'NR==1 { print $2 }')"
      loc="$(printf '%s\n' "$hdr" | awk 'BEGIN{IGNORECASE=1} /^location:/ { sub(/\r$/, "", $2); print $2; exit }')"
      [[ -n "$code" && "$code" != "000" ]] && break
      sleep 10
    done
    body="$(cat "${TMPDIR:-/tmp}/duo-hub-publish-body.txt" 2>/dev/null || true)"
    if [[ ( "$code" == "302" || "$code" == "403" ) && ( "$loc" == *cloudflareaccess.com* || "$body" == *cloudflareaccess.com* ) ]]; then
      log "$label OK   $url -> $code"
    else
      log "$label FAIL $url -> ${code:-none}"
      fail=1
    fi
  done
  return $fail
}

redeploy_sample() {
  log "Redeploying the sample-only build to remove real data from the site."
  local args=(--snapshot "$SAMPLE_SNAPSHOT")
  [[ -d "$SAMPLE_ASSETS" ]] && args+=(--assets "$SAMPLE_ASSETS")
  [[ -n "$DIST" ]] && args+=(--dist "$DIST")
  if DUO_HUB_ALLOW_SAMPLE=1 bash "$SCRIPT_DIR/deploy.sh" "${args[@]}"; then
    log "Sample-only build redeployed."
  else
    log "ERROR: sample-only redeploy failed. Real data may still be public. Delete the deployment or enable Access now."
  fi
}

log "=== publish start ==="
if ! check_gated "pre-check"; then
  log "STOP: the site is not fully behind Cloudflare Access. Nothing real was uploaded."
  exit 10
fi

deploy_args=(--snapshot "$SNAPSHOT" --project "$PROJECT")
[[ -n "$ASSETS" ]] && deploy_args+=(--assets "$ASSETS")
[[ -n "$DIST" ]] && deploy_args+=(--dist "$DIST")
if ! bash "$SCRIPT_DIR/deploy.sh" "${deploy_args[@]}"; then
  log "FAIL: deploy failed."
  exit 4
fi
sleep 15

if ! check_gated "post-check"; then
  log "ALERT: real data may be reachable without sign-in."
  redeploy_sample
  exit 11
fi

log "=== publish done: real snapshot deployed and gated by Cloudflare Access ==="
