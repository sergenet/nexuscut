#!/usr/bin/env bash
# Is the live site serving the commit that was last published?
#
# deploy_vps_update.py moves the `live` tag onto a commit once that publish has
# been confirmed live, so this tag is the record of "last publish that worked".
# Comparing it with the commit the site reports is the whole check: no
# credentials, no server access, and no false alarm when code has been pushed
# but deliberately not published yet.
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

expected="${1:-}"
if [ -z "$expected" ]; then
  expected=$(git rev-parse --verify --quiet refs/tags/live || true)
fi
if [ -z "$expected" ]; then
  # In CI the tag should always be there: actions/checkout fetches tags with
  # fetch-depth 0, and the publish script creates it. Skipping there would turn
  # a broken check into a green run, so it fails instead. Locally, a skip is
  # honest: nothing has been published from this machine yet.
  if [ -n "${GITHUB_ACTIONS:-}" ]; then
    echo "::error::No 'live' tag in this checkout, so the live site cannot be compared with the last publish."
    echo "The tag is created by deploy_vps_update.py when a publish is confirmed live."
    exit 1
  fi
  echo "No 'live' tag: nothing has been published with the stamping script yet."
  echo "Skipping the comparison rather than reporting drift that cannot be known."
  exit 0
fi

# Retry: a single slow response is not a stale deployment. Only a site that
# cannot identify itself at all is worth waking someone up for.
live=""
for attempt in $(seq 1 "$ATTEMPTS"); do
  body=$(curl -fsS --max-time 20 "$SITE/api/version?t=$(date +%s)" 2>/dev/null || true)
  live=$(printf '%s' "$body" | sed -n 's/.*"commit"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
  [ -n "$live" ] && break
  [ "$attempt" -lt "$ATTEMPTS" ] && sleep "$RETRY_DELAY"
done

short() { printf '%s' "${1:-none}" | cut -c1-7; }

if [ -z "$live" ]; then
  echo "::error::Could not read $SITE/api/version, so the site cannot say which version it is running ($(short "$expected") was the last confirmed publish)."
  echo "The site is down, or it is serving a build from before the version stamp existed."
  echo "Open $SITE in a browser, then check pm2 status and pm2 logs nexuscut --lines 40 on the server."
  exit 1
fi

if [ "$live" = "$expected" ]; then
  echo "Live site is serving $(short "$live"), the last published commit ($(short "$expected"))."
  exit 0
fi

echo "::error::Live site is serving $(short "$live"), but the last confirmed publish is $(short "$expected")."
echo "The site has fallen behind: it is running a different build than the one that was published."
echo "Usually a failed restart (PM2 kept the old process) or a server reboot onto an older build."
echo "Check pm2 status and pm2 logs nexuscut --lines 40, then re-run the publish script."
exit 1
