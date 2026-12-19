#!/usr/bin/env python3
"""Publish the current commit to the VPS and confirm the live site serves it.

Usage:
    python deploy_vps_update.py              # publish HEAD
    python deploy_vps_update.py --check-live # only report what is live now
"""
import json
import os
import subprocess
import sys
import paramiko
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

# Prisma and Next log check marks and box drawing, which a cp1252 console cannot
# encode. Deploying must not abort over a glyph, so replace instead of raising.
for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8", errors="replace")

BASE_DIR = Path(__file__).resolve().parent
TAR_PATH = BASE_DIR / "deploy_update.tar.gz"

LIVE_BASE_URL = os.environ.get("LIVE_BASE_URL", "https://nexuscut.io").rstrip("/")
# A rebuild plus a process restart takes a few seconds; the wait covers a slow
# start without hanging forever when the deploy genuinely did not take.
LIVE_VERIFY_TIMEOUT = int(os.environ.get("LIVE_VERIFY_TIMEOUT", "90"))

# Everything the server needs to rebuild the site. src/ is the app; route
# handlers read columns that only exist in schema.prisma, so shipping it keeps
# the deployed Prisma client and the database in step.
# The homepage showcase streams this from /public. It is listed on its own
# rather than shipping all of public/ (57 MB of ffmpeg, brand kits and template
# art that would be re-uploaded on every deploy). Left out of this list,
# `git archive` omits it from the tarball and the page points at a file the
# server never received -- which is exactly how /demo.mp4 came to 404 live
# while working in local dev.
DEPLOYED_STATIC_ASSETS = ["public/demo.mp4", "public/demo-poster.jpg"]

DEPLOYED_PATHS = [
    "src",
    "package.json",
    "next.config.mjs",
    "prisma/schema.prisma",
    *DEPLOYED_STATIC_ASSETS,
]

# Brand-kit and public static assets that the archive above deliberately leaves
# out, but which the live /brand page and its download links need. They used to
# be copied to the server by hand, and Next only indexes public/ when it starts,
# so new files 404ed until a separate PM2 restart. Syncing them here (step 4a,
# before the restart that already follows the build) makes a refreshed brand
# kit go live in the same `python deploy_vps_update.py` run.
#
# Paths are relative to this file. Directories are walked recursively; the
# ignore list keeps heavy or generated folders (public/assets/node_modules)
# out of the upload. The zip is gitignored, so it is read from the working tree.
PUBLIC_SYNC_PATHS = [
    "public/NexusCut-Brand-Kit.zip",
    "public/brand-kit.pdf",
    "public/brand-kit-temp",
    "public/assets",
]
SYNC_IGNORED_DIRS = {"node_modules"}
# Directories that are a pure mirror of local content: files present on the
# server but gone locally (an old renamed mockup) are deleted after upload.
SYNC_PRUNED_DIRS = ["public/brand-kit-temp"]


def collect_sync_files():
    """Return [(local_path, workspace_relative_posix_path)] for step 4a."""
    entries = []
    for rel in PUBLIC_SYNC_PATHS:
        local = BASE_DIR / rel
        if local.is_file():
            entries.append((local, rel))
        elif local.is_dir():
            for path in sorted(local.rglob("*")):
                if not path.is_file():
                    continue
                parts = path.relative_to(local).parts
                if any(part in SYNC_IGNORED_DIRS for part in parts):
                    continue
                entries.append((path, path.relative_to(BASE_DIR).as_posix()))
        else:
            print(f"   WARNING: {rel} not found locally, skipping it")
    return entries


def sync_public_assets(ssh, entries):
    """Upload `entries` to /var/www/nexuscut, prune stale mirrored files, verify."""
    remote_root = "/var/www/nexuscut"
    sftp = ssh.open_sftp()
    uploaded = 0
    total_bytes = 0
    failures = []

    # Create every remote directory in one shell call.
    dirs = sorted({os.path.dirname(f"{remote_root}/{rel}") for _, rel in entries})
    if dirs:
        quoted = " ".join(f"'{d}'" for d in dirs)
        stdin, stdout, stderr = ssh.exec_command(f"mkdir -p {quoted}")
        if stdout.channel.recv_exit_status() != 0:
            err = stderr.read().decode("utf-8", "replace").strip()
            sftp.close()
            return 0, 0, [f"mkdir failed: {err}"]

    for local, rel in entries:
        remote = f"{remote_root}/{rel}"
        try:
            sftp.put(str(local), remote)
            size = local.stat().st_size
            remote_size = sftp.stat(remote).st_size
            if remote_size != size:
                failures.append(f"{rel}: size mismatch (local {size}, remote {remote_size})")
            else:
                uploaded += 1
                total_bytes += size
        except Exception as exc:  # noqa: BLE001 - report and keep going
            failures.append(f"{rel}: {exc}")
    sftp.close()

    # Remove stale files from mirrored directories only (never from public/assets).
    for rel_dir in SYNC_PRUNED_DIRS:
        local_dir = BASE_DIR / rel_dir
        if not local_dir.is_dir():
            continue
        wanted = {rel for _, rel in entries if rel == rel_dir or rel.startswith(rel_dir + "/")}
        cmd = f"cd {remote_root} && find '{rel_dir}' -type f 2>/dev/null"
        stdin, stdout, stderr = ssh.exec_command(cmd)
        remote_files = [
            line.strip() for line in stdout.read().decode("utf-8", "replace").splitlines() if line.strip()
        ]
        stdout.channel.recv_exit_status()
        stale = [rel for rel in remote_files if rel not in wanted]
        if stale:
            quoted = " ".join(f"'{remote_root}/{rel}'" for rel in stale)
            stdin, stdout, stderr = ssh.exec_command(f"rm -f {quoted}")
            if stdout.channel.recv_exit_status() == 0:
                print(f"   Removed {len(stale)} stale file(s) from {rel_dir}: {', '.join(stale[:5])}")
            else:
                failures.append(f"prune {rel_dir} failed: {stderr.read().decode('utf-8', 'replace').strip()}")

    return uploaded, total_bytes, failures


def git(*args):
    return subprocess.run(
        ["git", "-C", str(BASE_DIR), *args],
        check=True,
        capture_output=True,
        text=True,
    ).stdout


def live_commit():
    """The commit the live site says it is serving, or None if it will not say."""
    req = urllib.request.Request(
        f"{LIVE_BASE_URL}/api/version?t={time.time()}",
        headers={"User-Agent": "Mozilla/5.0", "Cache-Control": "no-cache"},
    )
    with urllib.request.urlopen(req, timeout=15) as response:
        return json.loads(response.read().decode("utf-8", "replace")).get("commit")


def wait_for_commit(target, timeout=LIVE_VERIFY_TIMEOUT, interval=5):
    """Poll the live site until it reports `target`. Returns (matched, seen)."""
    deadline = time.time() + timeout
    while True:
        try:
            seen = live_commit()
        except (urllib.error.URLError, OSError, ValueError):
            seen = None
        if seen and (seen == target or seen.startswith(target) or target.startswith(seen)):
            return True, seen
        if time.time() >= deadline:
            return False, seen
        time.sleep(interval)


def describe_commit_check(target, matched, seen):
    if matched:
        return f"Live site is serving {seen[:7]}, which is the commit published here ({target[:7]})."
    if seen is None:
        return (
            f"The live site did not answer {LIVE_BASE_URL}/api/version, so the build it is "
            "running cannot be identified. Either the site is down, or it is still serving a "
            "build from before this check existed. Open that URL in a browser to see which; "
            "if the page is fine, publish again once the current version is live."
        )
    return (
        f"The live site is still serving {seen[:7]}, but this checkout is {target[:7]}. "
        "The upload and build finished, so the old copy is what is answering requests. "
        "Check `pm2 status` and the end of `pm2 logs nexuscut --lines 40` on the server; "
        "the app most likely failed to start and PM2 kept the previous process."
    )


def record_publish(target):
    """Move the `live` tag onto the commit that has just been confirmed live.

    The daily "Live version" workflow compares that tag with /api/version, so the
    tag is the record of the last publish that actually took effect. It is moved
    rather than added so there is exactly one answer to "what should be live?",
    and it stays put when code is pushed without being published.
    """
    try:
        git("tag", "-f", "live", target)
        subprocess.run(
            ["git", "-C", str(BASE_DIR), "push", "-f", "origin", "refs/tags/live"],
            check=True,
            capture_output=True,
            text=True,
        )
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or exc.stdout or "").strip().splitlines()
        print("   WARNING: could not record this publish as the 'live' tag on origin.")
        if detail:
            print(f"   {detail[-1]}")
        print("   The site itself is live and correct. Only the daily drift check is")
        print("   still comparing against the previous tag, so it may report drift until")
        print(f"   this is fixed: git tag -f live {target[:7]} && git push -f origin refs/tags/live")
        return False
    print(f"   tag live -> {target[:7]} pushed to origin")
    return True


# `--check-live` answers "what is the site serving right now?" without touching
# the server, so a deploy can be confirmed later and this check can be tested
# against a stub by pointing LIVE_BASE_URL at it.
if "--check-live" in sys.argv:
    head_commit = git("rev-parse", "HEAD").strip()
    print(f"Asking {LIVE_BASE_URL} which commit it serves (up to {LIVE_VERIFY_TIMEOUT}s)...")
    matched_now, seen_now = wait_for_commit(head_commit)
    print(describe_commit_check(head_commit, matched_now, seen_now))
    sys.exit(0 if matched_now else 1)


print("1. Resolving the commit to deploy...")
commit = git("rev-parse", "HEAD").strip()
branch = git("rev-parse", "--abbrev-ref", "HEAD").strip()

# Deploy the commit, not the folder. Tarring the working tree shipped whatever
# happened to be saved at the moment of the run, so the live site could contain
# a fix that was never committed -- and nothing recorded what was actually
# serving. `git archive` can only export a commit, so the deployed code is
# reproducible from its SHA and comparing that SHA with origin/main tells you
# what production is running.
dirty = git("status", "--porcelain", "--", *DEPLOYED_PATHS).strip()
if dirty:
    print("REFUSING TO DEPLOY: these deployed paths have uncommitted changes:")
    for line in dirty.splitlines():
        print(f"   {line}")
    print("Commit them (or revert them), then run this again. Nothing was uploaded.")
    sys.exit(1)

print(f"   {branch} @ {commit[:7]}")

print("2. Creating tar archive from that commit...")
git("archive", "--format=tar.gz", f"--output={TAR_PATH}", commit, *DEPLOYED_PATHS)
tar_size_mb = TAR_PATH.stat().st_size / (1024 * 1024)
print(f"Archive created: {tar_size_mb:.2f} MB")

pw = os.environ.get('VPS_PASSWORD')
if not pw and (BASE_DIR / ".vps-password").exists():
    pw = (BASE_DIR / ".vps-password").read_text(encoding='utf-8').strip()

print("2. Connecting to VPS via SSH & SFTP...")
ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
ssh.connect('209.74.79.56', username='root', password=pw, timeout=15)

# Refuse to deploy over stale source backups. Next traces every file under the
# project root into .next/standalone, so a leftover src.bak-<epoch> directory
# ships a second frozen copy of the app, lengthens the build, and makes a grep
# for old code hit files that are not the ones being served. 32 of them had
# accumulated here before they were cleaned out; this stops the next one from
# being deployed silently. The check runs before the upload so a refusal leaves
# the live site untouched.
print("2b. Checking the deploy folder for stray source backups...")
stdin, stdout, stderr = ssh.exec_command("cd /var/www/nexuscut && ls -d src.bak* 2>/dev/null")
leftovers = [line.strip() for line in stdout.read().decode('utf-8', 'replace').splitlines() if line.strip()]
stdout.channel.recv_exit_status()

if leftovers:
    print("REFUSING TO DEPLOY: stale source backups are present in the deploy folder:")
    for name in leftovers:
        print(f"   - {name}")
    print("They would be traced into the build and served from a copy nobody edits.")
    print("Remove them on the server, then run this again:")
    print("   ssh root@209.74.79.56 'cd /var/www/nexuscut && rm -rf src.bak*'")
    ssh.close()
    if TAR_PATH.exists():
        TAR_PATH.unlink()
    exit(1)
print("   None found.")

sftp = ssh.open_sftp()
remote_tar = "/var/www/nexuscut/deploy_update.tar.gz"
print(f"3. Uploading {TAR_PATH.name} to {remote_tar}...")
sftp.put(str(TAR_PATH), remote_tar)
sftp.close()
print("Upload complete!")

print("4. Extracting archive on VPS...")
cmd_extract = "cd /var/www/nexuscut && tar -xzf deploy_update.tar.gz && rm deploy_update.tar.gz"
stdin, stdout, stderr = ssh.exec_command(cmd_extract)
exit_status = stdout.channel.recv_exit_status()
if exit_status != 0:
    print("Extract failed:", stderr.read().decode())
    ssh.close()
    exit(1)
print("Extracted successfully!")

print("4a. Syncing brand-kit and public static assets...")
sync_entries = collect_sync_files()
uploaded, uploaded_bytes, sync_failures = sync_public_assets(ssh, sync_entries)
print(f"   Synced {uploaded}/{len(sync_entries)} files ({uploaded_bytes / (1024 * 1024):.2f} MB)")
if sync_failures:
    print("REFUSING TO CONTINUE: the public asset sync had failures:")
    for failure in sync_failures:
        print(f"   - {failure}")
    ssh.close()
    exit(1)

print("4b. Backing up the database, regenerating the Prisma client and syncing the schema...")
# Additive, nullable columns only: db push matches the checked-in schema without
# touching existing rows. The copy is kept so a bad push can be undone by hand.
# --accept-data-loss only because adding a UNIQUE index reads as a loss warning;
# the column it covers is new, so every existing row is NULL and SQLite keeps
# NULLs distinct. Verify the table before trusting that flag on a later change.
db_cmd = (
    "cd /var/www/nexuscut && "
    "for f in *.db prisma/*.db data/*.db; do [ -f \"$f\" ] && cp \"$f\" \"$f.bak-$(date +%Y%m%d-%H%M%S)\"; done; "
    "npx prisma generate && npx prisma db push --accept-data-loss"
)
stdin, stdout, stderr = ssh.exec_command(db_cmd)
for line in iter(stdout.readline, ""):
    print(line, end="")
db_status = stdout.channel.recv_exit_status()
print(f"Prisma Exit Status: {db_status}")
if db_status != 0:
    print("Prisma STDERR:", stderr.read().decode())
    ssh.close()
    exit(1)

print("5. Triggering production build on VPS, stamped with this commit...")
# DEPLOYED_COMMIT is what /api/version will answer: it is inlined by
# next.config.mjs during this build, so the value names the code being compiled,
# not whatever happens to be in the environment when the process restarts.
build_cmd = (
    "cd /var/www/nexuscut && "
    f"export DEPLOYED_COMMIT={commit} NODE_OPTIONS=--max_old_space_size=2048 && "
    "npm run build"
)
stdin, stdout, stderr = ssh.exec_command(build_cmd)

# Stream output in real time
for line in iter(stdout.readline, ""):
    print(line, end="")
exit_status = stdout.channel.recv_exit_status()
print(f"Build Exit Status: {exit_status}")

if exit_status != 0:
    print("Build STDERR:", stderr.read().decode())
    ssh.close()
    exit(1)

print("5b. Stripping credential copies from the standalone build output...")
# next.config.mjs sets output: 'standalone', so every build copies the .env files
# into .next/standalone, world-readable. `next start` never reads that folder, so
# those copies are pure exposure: the live env at mode 600 should be the only copy
# of these secrets on disk. Rebuilding recreates them, hence a step here.
cmd_strip = (
    "cd /var/www/nexuscut && rm -f .next/standalone/.env* && "
    "ls .next/standalone/.env* 2>/dev/null | wc -l"
)
stdin, stdout, stderr = ssh.exec_command(cmd_strip)
strip_left = stdout.read().decode().strip()
stdout.channel.recv_exit_status()
print(f"   env copies left in .next/standalone: {strip_left}")

print("5c. Clearing the Next image optimizer cache...")
# `/_next/image` caches conversions on disk keyed by the source URL, so a
# replaced image with the same filename (the refreshed mockups in public/assets)
# keeps serving the old placeholder branding after deploy even though the raw
# file is new. Build and restart do not clear it; remove it before the restart.
stdin, stdout, stderr = ssh.exec_command(
    "cd /var/www/nexuscut && du -sh .next/cache/images 2>/dev/null; "
    "rm -rf .next/cache/images && echo cleared"
)
print(stdout.read().decode('utf-8', 'replace').strip())
stdout.channel.recv_exit_status()

print("6. Restarting PM2 process...")
stdin, stdout, stderr = ssh.exec_command("pm2 restart nexuscut && pm2 status")
print(stdout.read().decode())

ssh.close()

# Cleanup local tar
if TAR_PATH.exists():
    TAR_PATH.unlink()

print("7. Confirming the live site is serving this commit...")
# This is the check that makes the rest meaningful: every check below would pass
# against last month's build too, because they only prove pages exist. Waiting
# for the stamped commit proves the browser is being given the code just built.
time.sleep(3)
matched, seen = wait_for_commit(commit)
print(describe_commit_check(commit, matched, seen))
if not matched:
    if TAR_PATH.exists():
        TAR_PATH.unlink()
    print("The deploy was uploaded and built, but the live site could not be confirmed to be running it.")
    sys.exit(1)

print("7a. Recording this publish...")
record_publish(commit)

print("7b. Checking the pages this deploy exists to serve...")
req = urllib.request.Request(f"{LIVE_BASE_URL}/", headers={"User-Agent": "Mozilla/5.0"})
with urllib.request.urlopen(req, timeout=15) as r:
    home_html = r.read().decode('utf-8', errors='ignore')
    print("Homepage Status:", r.status)
    # These two lines are informational: they print what the page contains and
    # never fail the deploy. They must name text that is on the page today, or
    # every publish reports a `False` that looks like a broken section. The
    # section heading was renamed from "Export & System Limits" to "System
    # Specs & Processing Limits" and this check was never updated.
    print("Homepage has Pricing Grid:", "Simple, Transparent Pricing" in home_html or "$12" in home_html)
    print("Homepage has System Specs:", "System Specs" in home_html)

# A video source that 404s is invisible to every other check here: the page
# renders, the build passes, and only the visitor's browser quietly shows a
# dead player. The showcase streams these from /public, so assert they answer.
for asset_path in DEPLOYED_STATIC_ASSETS:
    asset_url = f"{LIVE_BASE_URL}/{asset_path.split('public/', 1)[1]}"
    req_asset = urllib.request.Request(asset_url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req_asset, timeout=15) as r:
            size = r.headers.get("Content-Length")
            print(f"{asset_url}: {r.status} {r.headers.get('Content-Type')} {size} bytes")
    except urllib.error.HTTPError as e:
        print(f"{asset_url}: HTTP {e.code}  <-- the homepage references this; visitors get a dead video")

# The brand-kit files are uploaded by step 4a rather than the archive, so check
# every one of them answers from the live site with the size just uploaded. A
# stale or missing file here means a download link or a brand page image is
# broken even though the code deployed fine.
print("7c. Verifying synced brand-kit assets on the live site...")
sync_mismatches = []
for local, rel in sync_entries:
    url_path = urllib.parse.quote(rel.split("public/", 1)[1])
    asset_url = f"{LIVE_BASE_URL}/{url_path}"
    expected = local.stat().st_size
    req_sync = urllib.request.Request(asset_url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req_sync, timeout=15) as r:
            length = r.headers.get("Content-Length")
            if length is not None and int(length) != expected:
                sync_mismatches.append(f"{asset_url}: live {length} bytes, local {expected}")
    except urllib.error.HTTPError as e:
        sync_mismatches.append(f"{asset_url}: HTTP {e.code}")
if sync_mismatches:
    print(f"   {len(sync_mismatches)} of {len(sync_entries)} synced assets did not verify:")
    for mismatch in sync_mismatches[:20]:
        print(f"   - {mismatch}")
    print("   The code is live; re-run the asset sync or check the server's public/ folder.")
    sys.exit(1)
print(f"   All {len(sync_entries)} synced assets answered with the uploaded size.")

req_pricing = urllib.request.Request(f"{LIVE_BASE_URL}/pricing", headers={"User-Agent": "Mozilla/5.0"})
with urllib.request.urlopen(req_pricing, timeout=15) as r:
    pricing_html = r.read().decode('utf-8', errors='ignore')
    print("Pricing Status:", r.status)
    print("Pricing has FAQPage Schema:", "FAQPage" in pricing_html)

# The endpoints this deploy exists to publish: a JSON answer means the route is
# live, and the React 404 page would announce itself as text/html.
for path in ("/api/export-allowance", "/api/user/me"):
    req_api = urllib.request.Request(f"{LIVE_BASE_URL}{path}", headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req_api, timeout=15) as r:
            body = r.read().decode('utf-8', errors='ignore')
            print(f"{path}: {r.status} {r.headers.get('Content-Type')} -> {body[:120]}")
    except urllib.error.HTTPError as e:
        print(f"{path}: HTTP {e.code} {e.headers.get('Content-Type')}")

# Sign-in emails fall back to the Site URL, so this page has to exist before that
# setting can be pointed at it. A 404 here would send every magic link to Next's
# not-found page; the noindex meta proves the handoff page is what answered.
req_handoff = urllib.request.Request(f"{LIVE_BASE_URL}/auth/app", headers={"User-Agent": "Mozilla/5.0"})
try:
    with urllib.request.urlopen(req_handoff, timeout=15) as r:
        handoff_html = r.read().decode('utf-8', errors='ignore')
        print(f"/auth/app: {r.status} {r.headers.get('Content-Type')}")
        print("/auth/app is the handoff page:", 'noindex' in handoff_html)
except urllib.error.HTTPError as e:
    print(f"/auth/app: HTTP {e.code} {e.headers.get('Content-Type')}")

# No signature is sent, so 401/400 is the correct answer; 404 means the route
# never made it into the build.
req_hook = urllib.request.Request(
    f"{LIVE_BASE_URL}/api/revenuecat/webhook",
    data=b"{}",
    headers={"User-Agent": "Mozilla/5.0", "Content-Type": "application/json"},
    method="POST",
)
try:
    with urllib.request.urlopen(req_hook, timeout=15) as r:
        print("revenuecat webhook:", r.status, r.read().decode('utf-8', errors='ignore')[:120])
except urllib.error.HTTPError as e:
    print(f"revenuecat webhook: HTTP {e.code} {e.headers.get('Content-Type')}")

print("Deployment complete and verified!")
