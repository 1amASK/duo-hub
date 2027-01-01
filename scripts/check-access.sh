#!/usr/bin/env bash
# Confirm an unauthenticated request is blocked by Cloudflare Access.
# Usage: scripts/check-access.sh https://<project>.pages.dev
set -euo pipefail

BASE="${1:-}"
if [[ -z "$BASE" ]]; then
  echo "Usage: $0 https://<project>.pages.dev" >&2
  exit 2
fi

BASE="${BASE%/}"
UA="DuoHubAccessCheck/1.0"
fail=0

check_url() {
  local url="$1"
  local headers code location body
  headers="$(curl -sS -D - -o /tmp/duo-hub-access-body.txt -A "$UA" --max-redirs 0 "$url" || true)"
  code="$(printf '%s\n' "$headers" | awk 'NR==1 { print $2 }')"
  location="$(printf '%s\n' "$headers" | awk 'BEGIN{IGNORECASE=1} /^location:/ { sub(/\r$/, "", $2); print $2; exit }')"
  body="$(cat /tmp/duo-hub-access-body.txt 2>/dev/null || true)"

  echo "$url -> HTTP ${code:-none} ${location}"

  if [[ "$code" == "200" ]]; then
    echo "FAIL: $url returned 200 without Access. The snapshot must not be public." >&2
    fail=1
    return
  fi

  if [[ "$code" != "302" && "$code" != "403" ]]; then
    echo "FAIL: expected 302 or 403 from Access, got ${code:-none}." >&2
    fail=1
    return
  fi

  if [[ "$location" != *cloudflareaccess.com* && "$body" != *cloudflareaccess.com* ]]; then
    echo "FAIL: ${code} response did not point at cloudflareaccess.com." >&2
    fail=1
    return
  fi

  echo "OK: unauthenticated request is gated by Cloudflare Access."
}

check_url "$BASE/"
check_url "$BASE/snapshot.json"
check_url "$BASE/img/"

exit "$fail"
