#!/bin/sh
# Supabase pauses free-tier projects after 7 days with too little *database*
# activity, which took mobile sign-in and cloud save down once already. This runs
# from root's crontab every 6 hours, reads the same .env the app uses, and issues
# a real query against Postgres so the inactivity timer never reaches 7 days.
#
# It must touch a table. A function that only returns a constant answers 200 but
# does not count as activity, so a healthy log line from one of those means
# nothing (see supabase/discussions/53090). The weekly threshold is described as
# "a few requests a day", which is why this is 4x daily and not once.
#
# The anon key is read from .env at run time (mode 600) and never printed; only
# the HTTP status codes are logged.
set -eu

ENV_FILE=${ENV_FILE:-/var/www/nexuscut/.env}

URL=$(sed -n 's/^SUPABASE_URL=//p' "$ENV_FILE" | head -n1 | tr -d '\r')
KEY=$(sed -n 's/^SUPABASE_ANON_KEY=//p' "$ENV_FILE" | head -n1 | tr -d '\r')
if [ -z "$URL" ] || [ -z "$KEY" ]; then
  echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ') FAIL missing SUPABASE_URL/SUPABASE_ANON_KEY in $ENV_FILE"
  exit 1
fi
URL=${URL%/}

# A row-limited select is a real query against Postgres (RLS returns no rows to
# an anonymous key), which is stronger evidence of activity than /rest/v1/ alone.
rest=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 30 \
  -H "apikey: $KEY" "${URL}/rest/v1/projects?select=id&limit=1" 2>/dev/null) || rest=000
# A 200 with an empty body is the expected answer: RLS returns no rows to an
# anonymous key, but the query still runs in Postgres.
# GoTrue coming back is what sign-in actually needs.
auth=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 30 \
  -H "apikey: $KEY" "${URL}/auth/v1/health" 2>/dev/null) || auth=000

echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ') rest=$rest auth=$auth"

[ "$rest" = "200" ] && [ "$auth" = "200" ]
