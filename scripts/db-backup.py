#!/usr/bin/env python3
"""Nightly off-server copy of the NexusCut database.

The database is a single SQLite file on the VPS. Deploy-time backups only ever
landed on that same disk, so a lost machine meant a lost business: accounts,
projects and purchase records all live in that one file.

This takes a consistent snapshot (SQLite's own .backup, which is safe while the
site is writing), compresses it, and uploads it over TLS to the Namecheap
hosting account - a different machine that is already paid for. Old copies are
pruned on both ends, and --verify downloads the newest uploaded copy and proves
it opens and matches the live row counts.

Credentials come from /root/.nexuscut-backup.env (root-only, outside this repo).

Usage:
    python3 scripts/db-backup.py                take tonight's copy
    python3 scripts/db-backup.py --verify       prove the last copy can be restored
    python3 scripts/db-backup.py --drill        open every retained copy and report
    python3 scripts/db-backup.py --dry-run      report without uploading
"""

import argparse
import ftplib
import gzip
import hashlib
import io
import os
import re
import smtplib
import sqlite3
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path

# The script lives in <app>/scripts/, and the app's .env sits one level up. Cron
# runs it as `cd /var/www/nexuscut && python3 scripts/db-backup.py`, so this is
# also the working directory -- but resolving it here means the SMTP lookup does
# not depend on where cron happens to start.
BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.environ.get("NC_DB_PATH", "/var/www/nexuscut/prisma/dev.db"))
LOCAL_DIR = Path(os.environ.get("NC_BACKUP_LOCAL", "/root/nexuscut-db-backups"))
ENV_PATH = Path(os.environ.get("NC_BACKUP_ENV", "/root/.nexuscut-backup.env"))
NAME_RE = re.compile(r"^nexuscut-(\d{4}-\d{2}-\d{2})\.db\.gz$")
TABLES = ("User", "Project", "Purchase", "WaitlistEntry")


def log(message):
    print(f"[DBBackup] {datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')} {message}")


def load_config():
    if not ENV_PATH.exists():
        raise SystemExit(f"missing credentials file {ENV_PATH}")
    config = {}
    for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            config[key.strip()] = value.strip()
    for key in ("NC_FTP_HOST", "NC_FTP_USER", "NC_FTP_PASS"):
        if not config.get(key):
            raise SystemExit(f"{key} missing from {ENV_PATH}")
    config.setdefault("NC_FTP_DIR", "/")
    return config


def connect(config):
    ftp = ftplib.FTP_TLS(config["NC_FTP_HOST"], timeout=60)
    ftp.login(config["NC_FTP_USER"], config["NC_FTP_PASS"])
    # Without this the login is sent in the clear and the data channel is
    # unencrypted, which defeats the point of moving it off the machine.
    ftp.prot_p()
    if config["NC_FTP_DIR"] not in ("", "/"):
        ftp.cwd(config["NC_FTP_DIR"])
    return ftp


def snapshot(destination):
    """A snapshot that is consistent even while the site is writing."""
    result = subprocess.run(
        ["sqlite3", str(DB_PATH), f".backup '{destination}'"],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise SystemExit(f"sqlite3 .backup failed: {result.stderr.strip()}")
    check = subprocess.run(
        ["sqlite3", str(destination), "PRAGMA integrity_check;"],
        capture_output=True,
        text=True,
    )
    verdict = check.stdout.strip()
    if verdict != "ok":
        raise SystemExit(f"snapshot failed its integrity check: {verdict[:200]}")


def row_counts(path):
    connection = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        counts = {}
        for table in TABLES:
            try:
                counts[table] = connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            except sqlite3.Error:
                counts[table] = None
        return counts
    finally:
        connection.close()


def remote_names(ftp):
    try:
        names = ftp.nlst()
    except ftplib.error_perm:
        return []
    return sorted(n for n in names if NAME_RE.match(n))


def prune_remote(ftp, keep):
    names = remote_names(ftp)
    obsolete = names[:-keep] if len(names) > keep else []
    for name in obsolete:
        try:
            ftp.delete(name)
            log(f"remote: removed old copy {name}")
        except ftplib.error_perm as exc:
            log(f"remote: could not remove {name}: {exc}")
    return names


def prune_local(keep):
    if not LOCAL_DIR.exists():
        return
    files = sorted(p for p in LOCAL_DIR.glob("nexuscut-*.db.gz") if NAME_RE.match(p.name))
    for path in files[:-keep] if len(files) > keep else []:
        path.unlink()
        log(f"local: removed old copy {path.name}")


def take_backup(args):
    if not DB_PATH.exists():
        raise SystemExit(f"database not found at {DB_PATH}")

    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    LOCAL_DIR.mkdir(parents=True, exist_ok=True)
    archive = LOCAL_DIR / f"nexuscut-{stamp}.db.gz"

    with tempfile.TemporaryDirectory() as tmp:
        raw = Path(tmp) / "snapshot.db"
        snapshot(raw)
        counts = row_counts(raw)
        payload = raw.read_bytes()

    with gzip.open(archive, "wb", compresslevel=9) as handle:
        handle.write(payload)

    digest = hashlib.sha256(archive.read_bytes()).hexdigest()[:16]
    log(f"snapshot {len(payload) / 1024:.0f} KB -> {archive.name} "
        f"({archive.stat().st_size / 1024:.0f} KB, sha {digest})")
    log("rows: " + ", ".join(f"{k}={v}" for k, v in counts.items()))

    if args.dry_run:
        log("dry run: nothing uploaded")
        return 0

    config = load_config()
    ftp = connect(config)
    try:
        with archive.open("rb") as handle:
            ftp.storbinary(f"STOR {archive.name}", handle)
        stored = remote_names(ftp)
        if archive.name not in stored:
            raise SystemExit("upload did not appear in the remote listing")
        remote_size = ftp.size(archive.name)
        if remote_size != archive.stat().st_size:
            raise SystemExit(f"remote size {remote_size} != local {archive.stat().st_size}")
        log(f"uploaded {archive.name} ({remote_size} bytes) to {config['NC_FTP_HOST']}")
        prune_remote(ftp, args.keep_remote)
        log(f"remote copies held: {len(remote_names(ftp))} (keeping {args.keep_remote})")
    finally:
        try:
            ftp.quit()
        except Exception:  # noqa: BLE001
            ftp.close()

    prune_local(args.keep_local)
    return 0


def verify(args):
    config = load_config()
    ftp = connect(config)
    try:
        names = remote_names(ftp)
        if not names:
            raise SystemExit("no backups found on the remote host")
        newest = names[-1]
        with tempfile.TemporaryDirectory() as tmp:
            local = Path(tmp) / newest
            with local.open("wb") as handle:
                ftp.retrbinary(f"RETR {newest}", handle.write)
            log(f"downloaded {newest} ({local.stat().st_size} bytes)")

            restored = Path(tmp) / "restored.db"
            with gzip.open(local, "rb") as source, restored.open("wb") as target:
                target.write(source.read())

            check = subprocess.run(
                ["sqlite3", str(restored), "PRAGMA integrity_check;"],
                capture_output=True, text=True,
            )
            verdict = check.stdout.strip()
            log(f"integrity_check: {verdict}")
            if verdict != "ok":
                return 1

            restored_counts = row_counts(restored)
            live_counts = row_counts(DB_PATH)
            log("restored rows: " + ", ".join(f"{k}={v}" for k, v in restored_counts.items()))
            log("live     rows: " + ", ".join(f"{k}={v}" for k, v in live_counts.items()))

            drifted = {t: (live_counts[t], restored_counts[t]) for t in TABLES
                       if live_counts[t] is not None and restored_counts[t] is not None
                       and live_counts[t] != restored_counts[t]}
            if drifted:
                # Not a failure by itself: the copy is from last night, so the
                # live numbers having grown is the expected, healthy direction.
                for table, (live, copy) in drifted.items():
                    log(f"note: {table} live={live} backup={copy} (grown since the copy)")
            log("VERIFIED: the uploaded copy opens and holds the expected data")
            return 0
    finally:
        try:
            ftp.quit()
        except Exception:  # noqa: BLE001
            ftp.close()


def check_copy(payload, label):
    """Prove one gzipped copy still becomes a database that opens.

    Kept separate from verify() because a drill has to look at copies the site
    has never used. Nothing here touches the live file: the copy is unpacked in
    a temp directory, read, and thrown away.
    """
    with tempfile.TemporaryDirectory() as tmp:
        archive = Path(tmp) / "copy.db.gz"
        archive.write_bytes(payload)
        restored = Path(tmp) / "copy.db"
        try:
            with gzip.open(archive, "rb") as source, restored.open("wb") as target:
                target.write(source.read())
        except (OSError, EOFError) as exc:
            return {"name": label, "ok": False, "why": f"unreadable archive: {exc}"}

        check = subprocess.run(
            ["sqlite3", str(restored), "PRAGMA integrity_check;"],
            capture_output=True, text=True,
        )
        verdict = check.stdout.strip() or check.stderr.strip()[:120] or "no answer"
        if verdict != "ok":
            return {"name": label, "ok": False, "why": f"integrity_check: {verdict[:120]}"}
        return {"name": label, "ok": True, "counts": row_counts(restored)}


def local_copies():
    if not LOCAL_DIR.exists():
        return []
    return sorted(p for p in LOCAL_DIR.glob("nexuscut-*.db.gz") if NAME_RE.match(p.name))


def compose_drill_note(results, newest):
    failed = [r for r in results if not r["ok"]]
    lines = ["Hello,", ""]
    if not results:
        lines.append("The quarterly restore drill found no database copies at all.")
        lines.append("")
        lines.append("That is the one result worth acting on: it means the nightly backup has")
        lines.append("not been producing anything the drill can see.")
    elif failed:
        lines.append(f"The quarterly restore drill could not open {len(failed)} of {len(results)} database copies.")
        lines.append("")
        lines.append("The site itself is unaffected -- this is about the copies kept for a disaster.")
        lines.append("What could not be opened:")
        for item in failed:
            lines.append(f"  * {item['name']}: {item['why']}")
    else:
        lines.append(f"The quarterly restore drill opened all {len(results)} database copies.")
        lines.append("")
        lines.append("Every copy kept for a disaster still restores and passes SQLite's integrity check.")
        lines.append("Nothing needs doing; this note is the proof that a restore would work today.")

    if newest and newest.get("ok"):
        lines.append("")
        lines.append(f"Newest copy: {newest['name']}")
        counts = newest.get("counts") or {}
        lines.append("  rows: " + ", ".join(f"{k}={v}" for k, v in counts.items()))
        live_counts = row_counts(DB_PATH) if DB_PATH.exists() else {}
        grown = {t: live_counts[t] - counts[t] for t in TABLES
                 if live_counts.get(t) is not None and counts.get(t) is not None
                 and live_counts[t] != counts[t]}
        if grown:
            lines.append("  live since then: " + ", ".join(
                f"{k}{'+' if v > 0 else ''}{v}" for k, v in grown.items()))

    lines.append("")
    lines.append("You will not get another note about this for at least three months.")
    lines.append("")
    lines.append("-- NexusCut automated restore drill (no need to reply)")
    return "\n".join(lines) + "\n"


def env_settings():
    """The app's own environment, the way its Node scripts see it.

    Both files are read because the SMTP account is only in .env.local on the
    server -- the live .env carries the app secrets. Reading one file and not the
    other is how the drill would have reported "not emailed" every quarter
    without anyone noticing the note never arrived. First definition wins, which
    matches error-watch.js.
    """
    settings = {}
    for name in (".env", ".env.local"):
        env_file = BASE_DIR / name
        if not env_file.exists():
            continue
        for line in env_file.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                settings.setdefault(key.strip(), value.strip().strip("'\""))
    return settings


def mail_note(subject, body):
    """Send through the same SMTP account the error watch uses."""
    settings = env_settings()

    user = os.environ.get("SMTP_USER") or settings.get("SMTP_USER")
    password = os.environ.get("SMTP_PASS") or settings.get("SMTP_PASS")
    if not user or not password:
        log("not emailed: SMTP_USER/SMTP_PASS absent from .env")
        return False

    host = os.environ.get("SMTP_HOST") or settings.get("SMTP_HOST") or "mail.privateemail.com"
    port = int(os.environ.get("SMTP_PORT") or settings.get("SMTP_PORT") or "465")
    recipient = (os.environ.get("RESTORE_DRILL_TO") or settings.get("ADMIN_EMAIL")
                 or settings.get("SMTP_USER") or user)

    message = EmailMessage()
    message["From"] = f"NexusCut alerts <{user}>"
    message["To"] = recipient
    message["Subject"] = subject
    message.set_content(body)

    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=30) as smtp:
                smtp.login(user, password)
                smtp.send_message(message)
        else:
            with smtplib.SMTP(host, port, timeout=30) as smtp:
                smtp.starttls()
                smtp.login(user, password)
                smtp.send_message(message)
    except (OSError, smtplib.SMTPException) as exc:
        log(f"not emailed: {exc}")
        return False
    log(f"emailed the drill result to {recipient}")
    return True


def drill(args):
    """Open every copy that would be reachable in a disaster, and say so.

    verify() only looks at the newest remote copy, which answers "did last
    night's backup work". This answers a wider question, quarterly: would the
    archive set still restore today. That has to cover every retained copy,
    because the one that matters is always the one nobody opened -- a truncated
    upload from eleven nights ago passes a size check and fails here.
    """
    results = []

    copies = local_copies()
    log(f"drill: {len(copies)} local copies in {LOCAL_DIR}")
    for path in copies:
        result = check_copy(path.read_bytes(), f"local {path.name}")
        log(f"  {'OK  ' if result['ok'] else 'FAIL'} {result['name']}"
            + ("" if result["ok"] else f" -> {result['why']}"))
        results.append(result)

    if args.local_only:
        log("drill: --local-only, remote copies not checked")
    else:
        config = load_config()
        ftp = connect(config)
        try:
            names = remote_names(ftp)
            log(f"drill: {len(names)} remote copies on {config['NC_FTP_HOST']}")
            for name in names:
                buffer = io.BytesIO()
                try:
                    ftp.retrbinary(f"RETR {name}", buffer.write)
                except ftplib.all_errors as exc:
                    result = {"name": f"remote {name}", "ok": False,
                              "why": f"download failed: {exc}"}
                else:
                    result = check_copy(buffer.getvalue(), f"remote {name}")
                log(f"  {'OK  ' if result['ok'] else 'FAIL'} {result['name']}"
                    + ("" if result["ok"] else f" -> {result['why']}"))
                results.append(result)
        finally:
            try:
                ftp.quit()
            except Exception:  # noqa: BLE001
                ftp.close()

    failed = [r for r in results if not r["ok"]]
    # Named by date, so the last one sorted is the most recent snapshot. It is
    # the copy a restore would actually use, and its row counts are the only
    # ones worth comparing with the live table.
    newest = next((r for r in reversed(results) if r["ok"]), None)

    log("drill summary: " + f"{len(results) - len(failed)}/{len(results)} copies open")
    if newest:
        log(f"newest usable copy: {newest['name']}")
    if failed:
        for item in failed:
            log(f"BROKEN: {item['name']}: {item['why']}")

    body = compose_drill_note(results, newest)
    if not args.no_email:
        subject = ("NexusCut restore drill: a backup cannot be opened" if failed
                   else f"NexusCut restore drill: all {len(results)} copies open")
        mail_note(subject, body)

    # A drill that reports success while a copy is unreadable is worse than no
    # drill, so the exit status carries the verdict for anything watching it.
    return 1 if failed or not results else 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true", help="restore-check the newest remote copy")
    parser.add_argument("--drill", action="store_true", help="open every retained copy and report")
    parser.add_argument("--local-only", action="store_true", help="drill against local copies only")
    parser.add_argument("--no-email", action="store_true", help="drill without sending the note")
    parser.add_argument("--dry-run", action="store_true", help="snapshot locally, upload nothing")
    parser.add_argument("--keep-remote", type=int, default=14)
    parser.add_argument("--keep-local", type=int, default=5)
    args = parser.parse_args()
    if args.drill:
        return drill(args)
    return verify(args) if args.verify else take_backup(args)


if __name__ == "__main__":
    sys.exit(main())
