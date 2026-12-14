#!/usr/bin/env python3
"""Create the UptimeRobot keyword monitor that watches /api/status.

The status endpoint answers 200 whether or not anything is wrong, on purpose:
the code says the site is reachable, the body says whether backups and cron are
alive. So the monitor has to be a keyword check for `"status":"ok"`, not a
plain "did it answer" check -- a 200-only monitor would stay green through a
dead crontab, which is the exact failure the endpoint exists to expose.

This reads UPTIMEROBOT_API_KEY from .env or .env.local and creates the monitor
through the v2 API. It is safe to run repeatedly: an existing monitor for the
same URL is reported rather than duplicated, because duplicate monitors on a
free account burn the 50-monitor allowance and send the alert twice.

The key is never printed, echoed, or written anywhere. A main API key is enough
-- creating and listing monitors needs no other credential.

Usage:
    python3 scripts/create-uptimerobot-monitor.py             create, then wait for the first check
    python3 scripts/create-uptimerobot-monitor.py --dry-run   show what would be created
    python3 scripts/create-uptimerobot-monitor.py --status    report the monitor's state only
    python3 scripts/create-uptimerobot-monitor.py --wait 180  wait longer for the first check
"""

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
ENV_FILES = (BASE_DIR / ".env", BASE_DIR / ".env.local")
API_BASE = "https://api.uptimerobot.com/v2"

DEFAULT_NAME = "NexusCut status"
DEFAULT_URL = "https://nexuscut.io/api/status"
# Quoted, so this matches the JSON key and its value and not some other "ok".
DEFAULT_KEYWORD = '"status":"ok"'
# 300s is the shortest interval a free account may use; asking for 60 is
# rejected outright, so the default is the one that works without a paid plan.
DEFAULT_INTERVAL = 300

# 1 = HTTP, 2 = keyword. Keyword is a different value from a plain HTTP check,
# which is the whole point of this script.
MONITOR_TYPE_KEYWORD = 2
KEYWORD_ALERT_EXISTS = 1

STATUS_NAMES = {
    0: "paused",
    1: "not checked yet",
    2: "up",
    8: "seems down",
    9: "down",
}


def log(message):
    print(f"[UptimeRobot] {datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')} {message}")


def load_env():
    """Read the project's env files into os.environ, without overriding real env.

    Same rule as scripts/error-watch.js: the process environment wins, so a
    value set by the caller beats a stale line in a file.
    """
    for path in ENV_FILES:
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            os.environ.setdefault(key, value)


def api(method, params, key):
    """POST to one v2 method and return the decoded body.

    The API reports its own failures with HTTP 200 and stat=fail, so the status
    code alone is not usable: a bad key or a rejected parameter both look like
    success at the transport level.
    """
    body = urllib.parse.urlencode({"api_key": key, "format": "json", **params}).encode()
    request = urllib.request.Request(
        f"{API_BASE}/{method}",
        data=body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.loads(response.read().decode())
    except urllib.error.HTTPError as err:
        raise SystemExit(f"{method} failed: HTTP {err.code}")
    except urllib.error.URLError as err:
        # The message is the reason (DNS, TLS, timeout); the key is not in it.
        raise SystemExit(f"{method} failed: cannot reach {API_BASE} ({err.reason})")
    except json.JSONDecodeError:
        raise SystemExit(f"{method} failed: response was not JSON")

    if payload.get("stat") != "ok":
        # The API echoes the offending field back, including its value -- and for
        # an invalid key that value is the key itself. Only the name and the
        # message are safe to print.
        error = payload.get("error")
        if isinstance(error, dict):
            detail = error.get("message") or error.get("type") or "unknown error"
            field = error.get("parameter_name")
            if field:
                detail = f"{detail} (parameter: {field})"
        else:
            detail = str(error or payload.get("message") or "unknown error")
        raise SystemExit(f"{method} was rejected: {detail}")
    return payload


def find_monitor(key, url):
    payload = api("getMonitors", {}, key)
    for monitor in payload.get("monitors", []):
        if str(monitor.get("url", "")).strip() == url:
            return monitor
    return None


def describe(monitor):
    status = monitor.get("status")
    return (
        f"id={monitor.get('id')} name={monitor.get('friendly_name')!r} "
        f"status={STATUS_NAMES.get(status, status)} keyword={monitor.get('keyword_value')!r}"
    )


def report_status(key, url, wait_seconds):
    """Print the monitor's current state, waiting out the first check if asked.

    A new monitor starts as "not checked yet" and stays there until UptimeRobot
    makes its first request, so an immediate read tells you nothing. Waiting is
    what turns "created" into "confirmed answering".
    """
    deadline = time.monotonic() + wait_seconds
    while True:
        monitor = find_monitor(key, url)
        if monitor is None:
            return None, False
        status = monitor.get("status")
        if status != 1 or time.monotonic() >= deadline:
            return monitor, status == 2
        log("waiting for the first check to run...")
        time.sleep(10)


def main():
    parser = argparse.ArgumentParser(description="Create the UptimeRobot keyword monitor for /api/status.")
    parser.add_argument("--name", default=DEFAULT_NAME, help=f"friendly name (default: {DEFAULT_NAME!r})")
    parser.add_argument("--url", default=DEFAULT_URL, help=f"URL to check (default: {DEFAULT_URL})")
    parser.add_argument("--keyword", default=DEFAULT_KEYWORD, help=f"keyword to look for (default: {DEFAULT_KEYWORD!r})")
    parser.add_argument("--interval", type=int, default=DEFAULT_INTERVAL, help="seconds between checks (free minimum: 300)")
    parser.add_argument("--wait", type=int, default=120, help="seconds to wait for the first check (default: 120)")
    parser.add_argument("--dry-run", action="store_true", help="print the request, create nothing")
    parser.add_argument("--status", action="store_true", help="report the monitor without creating it")
    args = parser.parse_args()

    load_env()
    key = os.environ.get("UPTIMEROBOT_API_KEY")
    if not key:
        # Nothing is created, so saying so plainly beats a stack trace.
        raise SystemExit(
            "UPTIMEROBOT_API_KEY is not set.\n"
            f"Add it to {ENV_FILES[0]} (or {ENV_FILES[1]}) as:\n"
            "    UPTIMEROBOT_API_KEY=your-main-api-key\n"
            "Get it from UptimeRobot: Integrations & API -> API -> Main API Key.\n"
            "Nothing was created."
        )

    if args.interval < DEFAULT_INTERVAL:
        raise SystemExit(f"--interval {args.interval} is below the free-plan minimum of {DEFAULT_INTERVAL}s")

    if args.dry_run:
        log(f"would create: name={args.name!r} url={args.url} keyword={args.keyword!r} interval={args.interval}s")
        raise SystemExit(0)

    account = api("getAccountDetails", {}, key).get("account", {})
    log(
        f"account ok: monitors={account.get('monitor_limit')} "
        f"minimum interval={account.get('monitor_interval')}s"
    )

    existing = find_monitor(key, args.url)
    if existing is not None:
        log(f"a monitor for {args.url} already exists: {describe(existing)}")
        if str(existing.get("keyword_value", "")) != args.keyword:
            saved = existing.get("keyword_value")
            raise SystemExit(
                f"it does not check for {args.keyword!r} (it checks {saved!r}).\n"
                "Fix it in the UptimeRobot dashboard, or delete it there and rerun this script."
            )
        monitor, up = report_status(key, args.url, args.wait)
        if monitor is None:
            raise SystemExit("it disappeared while reporting; rerun to check")
        log(f"reporting: {describe(monitor)}")
        log("CONFIRMED: monitor is up" if up else "created earlier but has not reported up yet")
        raise SystemExit(0 if up else 1)

    if args.status:
        raise SystemExit(f"no monitor exists yet for {args.url}; run without --status to create it")

    created = api(
        "newMonitor",
        {
            "friendly_name": args.name,
            "url": args.url,
            "type": MONITOR_TYPE_KEYWORD,
            "keyword_type": KEYWORD_ALERT_EXISTS,
            "keyword_value": args.keyword,
            "interval": args.interval,
        },
        key,
    ).get("monitor", {})
    monitor_id = created.get("id")
    if not monitor_id:
        raise SystemExit("the API accepted the request but returned no monitor id")
    log(f"created monitor id={monitor_id}")

    monitor, up = report_status(key, args.url, args.wait)
    if monitor is None:
        raise SystemExit(f"created id={monitor_id} but it is not listed yet; rerun with --status")
    log(f"reporting: {describe(monitor)}")
    if up:
        log("CONFIRMED: monitor is up")
        return 0
    log("created, but the first check has not reported up yet -- rerun with --status in a few minutes")
    return 1


if __name__ == "__main__":
    sys.exit(main())
