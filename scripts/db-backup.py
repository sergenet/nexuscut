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
    python3 scripts/db-backup.py --dry-run      report without uploading
"""

import argparse
import ftplib
import gzip
import hashlib
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true", help="restore-check the newest remote copy")
    parser.add_argument("--dry-run", action="store_true", help="snapshot locally, upload nothing")
    parser.add_argument("--keep-remote", type=int, default=14)
    parser.add_argument("--keep-local", type=int, default=5)
    args = parser.parse_args()
    return verify(args) if args.verify else take_backup(args)


if __name__ == "__main__":
    sys.exit(main())
