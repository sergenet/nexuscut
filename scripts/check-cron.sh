#!/usr/bin/env bash
# scripts/check-cron.sh -- fail when the backups are not scheduled or not fresh.
#
# The crontab is the one dependency of this site that nothing else watches.
# Delete a line, or lose it to a rebuilt server, and the site keeps serving
# perfectly while the newest copy of the database quietly gets older. Nothing
# looks wrong: the site is up, no error is logged, and the loss only becomes
# visible during a restore, when the newest copy turns out to be from spring.
#
# So this asks two questions, because they fail differently. A missing entry is
# a configuration mistake that nothing logs. A present entry producing nothing
# is a job that runs and dies -- the log has it, but only if someone reads the
# log. Checking the age of the newest copy catches both without trusting either.
#
# This runs once a day from .github/workflows/cron-guard.yml and reads the VPS
# over SSH. It checks the schedule fields as well as the command, because a line
# edited to "0 4 30 2 *" is still installed and still never runs -- the exact
# kind of change that looks fine in a diff.
#
# Usage:
#   bash scripts/check-cron.sh                read the VPS crontab and copies
#   bash scripts/check-cron.sh saved.txt      read a saved report instead
#
# The saved-report form exists so the matching can be tested without a server.
# Its format is the remote output: crontab lines, then __NC_SECTION__, then
# "<epoch> <bytes> <path>" per copy, then __NC_SECTION__, then the epoch now.
#
# Credentials: VPS_PASSWORD in the environment (a GitHub secret in CI).
set -euo pipefail

HOST="${NC_VPS_HOST:-209.74.79.56}"
VPS_USER="${NC_VPS_USER:-root}"

# Where the nightly job leaves its copies, and a day plus slack: the job runs at
# 03:20 and this check at 06:40, so a healthy newest copy is hours old. 26 hours
# means one missed night is caught the next morning rather than being absorbed.
BACKUP_DIR="${NC_BACKUP_LOCAL:-/root/nexuscut-db-backups}"
MAX_AGE_HOURS="${NC_BACKUP_MAX_AGE_HOURS:-26}"
SECTION="__NC_SECTION__"

# The five schedule fields, then something in the command that identifies the
# job. Written out rather than inferred from the crontab: if a schedule is
# changed on the server, this file has to be changed too, which is the whole
# point of a guard. Keep these in step with README.md.
SCHEDULES=(
  "20 3 * * *"
  "50 3 1 1,4,7,10 *"
)
COMMANDS=(
  "scripts/db-backup.py"
  "scripts/db-backup.py --drill"
)
WHAT=(
  "nightly database backup"
  "quarterly restore drill"
)

payload=""
source_file="${1:-}"

if [ -n "$source_file" ]; then
  if [ ! -f "$source_file" ]; then
    echo "FAIL: no such file: $source_file" >&2
    exit 1
  fi
  payload="$(cat "$source_file")"
  echo "reading the guard input from $source_file"
else
  # Named before it is used, so a missing secret reads as a missing secret
  # rather than as an empty crontab full of "job not scheduled".
  if [ -z "${VPS_PASSWORD:-}" ]; then
    echo "FAIL: VPS_PASSWORD is not set." >&2
    echo "This guard has to log in to the VPS to read its crontab. Add the root" >&2
    echo "password as a repository secret named VPS_PASSWORD (Settings -> Secrets" >&2
    echo "and variables -> Actions). Until then it cannot tell whether backups" >&2
    echo "are still running, so it fails instead of pretending they are." >&2
    exit 1
  fi

  if ! command -v sshpass >/dev/null 2>&1; then
    echo "FAIL: sshpass is not installed; cannot offer a password to ssh." >&2
    exit 1
  fi

  # One connection, three answers: what is scheduled, what was written, and
  # what time the server thinks it is. The clock comes from the server so the
  # age cannot be wrong because the runner's clock is.
  remote_command="$(cat <<REMOTE
crontab -l 2>/dev/null || true
echo $SECTION
for f in $BACKUP_DIR/nexuscut-*.db.gz; do
  [ -e "\$f" ] || continue
  stat -c '%Y %s %n' "\$f"
done
echo $SECTION
date +%s
REMOTE
)"

  echo "reading the crontab and backup copies from $VPS_USER@$HOST"
  # -e rather than -p: the password is read from SSHPASS instead of the
  # command line, where every other process on the runner could read it.
  if ! payload="$(SSHPASS="$VPS_PASSWORD" sshpass -e ssh \
      -o StrictHostKeyChecking=accept-new \
      -o ConnectTimeout=20 \
      -o BatchMode=no \
      "$VPS_USER@$HOST" "bash -s" <<<"$remote_command")"; then
    echo "FAIL: could not read anything from $VPS_USER@$HOST." >&2
    echo "That is itself worth knowing: either the server is unreachable or the" >&2
    echo "credentials are wrong. Neither can be confirmed as 'backups run'." >&2
    exit 1
  fi
fi

crontab_text=""
backup_list=""
now_epoch=""
part=0
while IFS= read -r line; do
  if [ "$line" = "$SECTION" ]; then
    part=$((part + 1))
    continue
  fi
  case "$part" in
    0) crontab_text+="$line"$'\n' ;;
    1) backup_list+="$line"$'\n' ;;
    2) now_epoch="$line" ;;
  esac
done <<<"$payload"

line_count=$(printf '%s\n' "$crontab_text" | grep -cve '^[[:space:]]*$' || true)
echo "crontab has $line_count non-empty lines"

missing=0
for i in "${!SCHEDULES[@]}"; do
  schedule="${SCHEDULES[$i]}"
  command="${COMMANDS[$i]}"
  label="${WHAT[$i]}"

  found=0
  while IFS= read -r line; do
    case "$line" in
      '' | '#'*) continue ;;
    esac
    # First five whitespace-separated fields are the schedule; the rest is the
    # command. Splitting is more reliable than matching a regex built from
    # patterns that contain * and , characters.
    read -r f1 f2 f3 f4 f5 rest <<<"$line" || continue
    [ -n "${rest:-}" ] || continue
    [ "$f1 $f2 $f3 $f4 $f5" = "$schedule" ] || continue
    case "$rest" in
      *"$command"*) found=1 ;;
    esac
    [ "$found" -eq 1 ] && break
  done <<<"$crontab_text"

  if [ "$found" -eq 1 ]; then
    echo "OK:      $label -- '$command' at '$schedule'"
  else
    echo "MISSING: $label -- no line for '$command' at '$schedule'" >&2
    missing=$((missing + 1))
  fi
done

# Age of the newest copy. A scheduled job that dies on every run leaves the
# crontab perfectly intact, so presence alone would call this healthy.
stale=0
newest_epoch=""
newest_size=""
newest_name=""
while read -r epoch size path; do
  [ -n "${path:-}" ] || continue
  case "$epoch" in
    '' | *[!0-9]*) continue ;;
  esac
  if [ -z "$newest_epoch" ] || [ "$epoch" -gt "$newest_epoch" ]; then
    newest_epoch="$epoch"
    newest_size="$size"
    newest_name="$path"
  fi
done <<<"$backup_list"

if [ -z "$newest_epoch" ]; then
  echo "STALE:   no database copies in $BACKUP_DIR" >&2
  stale=1
else
  case "${now_epoch:-}" in
    '' | *[!0-9]*) now_epoch=$(date +%s) ;;
  esac
  age_sec=$((now_epoch - newest_epoch))
  # Integer-only, so this needs no awk on a minimal runner.
  age_hours="$(printf '%d.%d' $((age_sec / 3600)) $((age_sec % 3600 * 10 / 3600)))"
  stamp="$(date -u -d "@$newest_epoch" '+%Y-%m-%d %H:%M UTC' 2>/dev/null \
    || echo "epoch $newest_epoch")"

  if [ "$age_sec" -gt $((MAX_AGE_HOURS * 3600)) ]; then
    echo "STALE:   newest database copy is ${age_hours}h old (limit ${MAX_AGE_HOURS}h)" >&2
    echo "         $newest_name, written $stamp, ${newest_size} bytes" >&2
    stale=1
  else
    echo "OK:      newest database copy is ${age_hours}h old ($newest_name, $stamp)"
  fi
fi

if [ "$missing" -gt 0 ] || [ "$stale" -gt 0 ]; then
  echo "" >&2
  if [ "$missing" -gt 0 ]; then
    echo "FAIL: $missing of ${#SCHEDULES[@]} backup jobs are not scheduled." >&2
    echo "Add the line back with 'crontab -e' -- see README.md 'Operational scripts'." >&2
  fi
  if [ "$stale" -gt 0 ]; then
    echo "FAIL: no usable database copy from the last ${MAX_AGE_HOURS} hours." >&2
    echo "The job may be scheduled and dying: read the end of" >&2
    echo "  /var/www/nexuscut/scripts/db-backup.log" >&2
  fi
  exit 1
fi

echo ""
echo "PASS: both backup jobs scheduled, newest copy ${age_hours}h old"
