#!/usr/bin/env bash
# Is the live site up, and is it serving the commit that was last published?
#
# Two questions, because a publish only proves itself at the moment it runs:
#   1. Uptime: the pages and API endpoints customers depend on still answer,
#      including /api/status -- the backup heartbeat the server writes about
#      itself. Every backup alert lives in the server's crontab, so if that
#      crontab dies they all fall silent together; this is the one check that
#      runs somewhere a crontab edit cannot reach.
#   2. Drift: the commit the site reports is the last publish that worked.
#
# deploy_vps_update.py moves the `live` tag onto a commit once that publish has
# been confirmed live, so the tag is the record of "last publish that worked".
# Comparing it with the commit the site reports needs no credentials and no
# server access, and it stays quiet when code has been pushed but deliberately
# not published yet -- which is a normal state, not a problem.
#
# Usage: scripts/check-live-version.sh [expected-commit]
#   With no argument it reads the `live` tag. Passing a commit exercises the
#   comparison against a chosen value, which is how the mismatch paths are tested.
#
# In GitHub Actions the `::error::` lines surface as the job's failure message.
set -euo pipefail

SITE="${LIVE_BASE_URL:-https://nexuscut.io}"
ATTEMPTS="${ATTEMPTS:-3}"
RETRY_DELAY="${RETRY_DELAY:-10}"

short() { printf '%s' "${1:-none}" | cut -c1-7; }

BODY_FILE="$(mktemp)"
trap 'rm -f "$BODY_FILE"' EXIT
failures=0

# 1. Uptime
# ---------
# Every endpoint is tried even when one has already failed, so a single run
# names everything that is down instead of only the first thing it reached.
#
# A 200 alone is not proof: a framework error page or a not-found shell can
# still answer 200 on some hosts, and that would look healthy while the route
# is gone. The marker is text only the real page or JSON response contains.
check_endpoint() {
  local path="$1" marker="$2"
  local attempt status
  status=""
  for attempt in $(seq 1 "$ATTEMPTS"); do
    status=$(curl -s -o "$BODY_FILE" -w '%{http_code}' --max-time 20 "$SITE$path" || true)
    # Match against the downloaded file rather than a piped-in variable: `grep -q`
    # exits at the first match, which sends SIGPIPE to whatever is feeding it, and
    # `pipefail` then reports the whole pipeline as failed. That made the 169 KB
    # homepage "fail" while the smaller pages passed.
    if [ "$status" = "200" ] && grep -qF -- "$marker" "$BODY_FILE" 2>/dev/null; then
      printf '   OK    %-24s HTTP 200\n' "$path"
      return 0
    fi
    [ "$attempt" -lt "$ATTEMPTS" ] && sleep "$RETRY_DELAY"
  done
  printf '   FAIL  %-24s HTTP %s (wanted 200 containing "%s")\n' "$path" "${status:-no response}" "$marker"
  failures=$((failures + 1))
  return 1
}

echo "1. Checking the pages and endpoints customers use..."
check_endpoint "/" "NexusCut" || true
check_endpoint "/pricing" "NexusCut" || true
check_endpoint "/api/export-allowance" 'planTier' || true
check_endpoint "/api/user/me" 'authenticated' || true
# "status":"ok" rather than a 200: the endpoint answers 200 even when it is
# reporting a problem, so that whatever reads it can say what is wrong instead
# of only that something is.
check_endpoint "/api/status" '"status":"ok"' || true

# 2. Drift
# --------
expected="${1:-}"
if [ -z "$expected" ]; then
  expected=$(git rev-parse --verify --quiet refs/tags/live || true)
fi

if [ -z "$expected" ]; then
  if [ -n "${GITHUB_ACTIONS:-}" ]; then
    echo "::error::No 'live' tag in this checkout, so the live site cannot be compared with the last publish."
    echo "The tag is created by deploy_vps_update.py when a publish is confirmed live."
    exit 1
  fi
  echo
  echo "2. Skipping the version comparison: no 'live' tag on this machine yet."
  echo "   Nothing has been published with the stamping script here, so there is"
  echo "   no expected version to compare against. The uptime result above stands."
  [ "$failures" -gt 0 ] && exit 1
  exit 0
fi

echo
echo "2. Comparing the site with the last confirmed publish ($(short "$expected"))..."

# Retry: a single slow response is not a stale deployment. Only a site that
# cannot identify itself at all is worth waking someone up for.
live=""
for attempt in $(seq 1 "$ATTEMPTS"); do
  body=$(curl -fsS --max-time 20 "$SITE/api/version?t=$(date +%s)" 2>/dev/null || true)
  live=$(printf '%s' "$body" | sed -n 's/.*"commit"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
  [ -n "$live" ] && break
  [ "$attempt" -lt "$ATTEMPTS" ] && sleep "$RETRY_DELAY"
done

if [ -z "$live" ]; then
  echo "   FAIL  the version endpoint did not say which commit is live"
  echo "::error::Could not read $SITE/api/version, so the site cannot say which version it is running ($(short "$expected") was the last confirmed publish)."
  echo "The site is down, or it is serving a build from before the version stamp existed."
  echo "See the endpoint results above; if pages are fine, publish again once the"
  echo "current version is live."
  failures=$((failures + 1))
elif [ "$live" = "$expected" ]; then
  echo "   OK    serving $(short "$live"), the last published commit"
else
  echo "   FAIL  serving $(short "$live"), but the last confirmed publish is $(short "$expected")"
  echo "::error::Live site is serving $(short "$live"), but the last confirmed publish is $(short "$expected")."
  echo "The site has fallen behind: it is running a different build than the one published."
  echo "Usually a failed restart (PM2 kept the old process) or a reboot onto an older build."
  echo "Check pm2 status and pm2 logs nexuscut --lines 40, then re-run the publish script."
  failures=$((failures + 1))
fi

if [ "$failures" -gt 0 ]; then
  echo
  echo "::error::$failures live-site check(s) failed."
  exit 1
fi

echo
echo "Live site is healthy and serving $(short "$expected"), the last published commit."
