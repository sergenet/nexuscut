#!/usr/bin/env python3
"""Read and publish the NexusCut Android bundle through the Play Developer API.

Two commands:

    python tools/play_release.py status
        Read-only. What the signed AAB on disk carries, and what Play holds on
        every track. Opens an edit to read and deletes it again, so it changes
        nothing.

    python tools/play_release.py upload [--track NAME] [--notes TEXT]
        Upload android/app/build/outputs/bundle/release/app-release.aab, put it
        on a track and commit. Play sends the change for review on commit.

There is no draft mode: Play refuses `changesNotSentForReview` on this app
("Changes are sent for review automatically"), so every commit goes to review
and nothing can wait in the Console first.

The service-account key is looked up in this order, and the first usable one
wins:

  1. PLAY_SERVICE_ACCOUNT_JSON   the JSON text itself, or a path to it
  2. credentials/play-service-account.json   git-ignored, per checkout
  3. GOOGLE_APPLICATION_CREDENTIALS   a key file, or a directory holding one

The account needs "Release to testing tracks" (or higher) on the NexusCut app
in Play Console -> Setup -> API access. The key never belongs in git; verify a
new copy with `git check-ignore -v credentials/play-service-account.json`.

Track names are the ones in Play Console, so a closed track called "App Hive"
is `--track "App Hive"`. With no --track, the upload goes where the newest
release currently lives, which is where the next one is expected.
"""
import argparse
import glob
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

MOBILE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACKAGE = "com.sergenet.nexuscut"
AAB = os.path.join(MOBILE, "android", "app", "build", "outputs", "bundle", "release", "app-release.aab")
GRADLE = os.path.join(MOBILE, "android", "app", "build.gradle")
APP_JSON = os.path.join(MOBILE, "app.json")
LOCAL_KEY = os.path.join(MOBILE, "credentials", "play-service-account.json")
LOCALE = "en-US"
SCOPE = "https://www.googleapis.com/auth/androidpublisher"
API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/" + PACKAGE
UPLOAD = "https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/" + PACKAGE


# ---------------------------------------------------------------- credentials


def _sources():
    """Yield (label, path, inline_info) for each credential worth trying."""
    raw = (os.environ.get("PLAY_SERVICE_ACCOUNT_JSON") or "").strip()
    if raw:
        if raw.startswith("{"):
            yield "PLAY_SERVICE_ACCOUNT_JSON", None, json.loads(raw)
        else:
            yield "PLAY_SERVICE_ACCOUNT_JSON", raw, None

    if os.path.exists(LOCAL_KEY):
        yield "credentials/play-service-account.json", LOCAL_KEY, None

    env = (os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()
    if env:
        if os.path.isdir(env):
            # That variable is easy to point one level off, at the folder
            # holding the key instead of the key itself.
            found = sorted(glob.glob(os.path.join(env, "*.json")))
            if len(found) == 1:
                yield "GOOGLE_APPLICATION_CREDENTIALS", found[0], None
        elif os.path.exists(env):
            yield "GOOGLE_APPLICATION_CREDENTIALS", env, None


def token():
    """Return (access_token, label) or exit with every source that failed."""
    try:
        from google.auth.transport.requests import Request
        from google.oauth2 import service_account
    except ImportError:
        raise SystemExit("google-auth is missing. Install it with `pip install google-auth`.")

    rejected = []
    for label, path, info in _sources():
        try:
            if info is not None:
                creds = service_account.Credentials.from_service_account_info(info, scopes=[SCOPE])
            else:
                creds = service_account.Credentials.from_service_account_file(path, scopes=[SCOPE])
            creds.refresh(Request())
        except Exception as error:  # a revoked or malformed key must not look like drift
            rejected.append("%s: %s" % (label, error))
            continue
        if creds.token:
            return creds.token, label
        rejected.append("%s: no access token returned" % label)

    detail = ("\n  " + "\n  ".join(rejected)) if rejected else ""
    raise SystemExit(
        "No usable Play credential. Put the service-account key at\n  %s\n"
        "or point PLAY_SERVICE_ACCOUNT_JSON at it.%s" % (LOCAL_KEY, detail)
    )


# ----------------------------------------------------------------- Play calls


def api(tok, url, method="GET", body=None, timeout=90):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace").strip()
        raise SystemExit("Play API %s %s -> HTTP %s\n%s" % (method, url, error.code, detail[:900]))


class Edit:
    """An editable Play session; always deleted, so a failed run leaves no draft."""

    def __init__(self, tok):
        self.tok = tok
        self.id = api(tok, API + "/edits", "POST", {})["id"]

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        try:
            api(self.tok, "%s/edits/%s" % (API, self.id), "DELETE")
        except SystemExit:
            pass
        return False

    def get(self, suffix):
        # Track names are Play Console display names and may hold spaces.
        return api(self.tok, "%s/edits/%s%s" % (API, self.id, urllib.parse.quote(suffix, safe="/"))) or {}

    def put(self, suffix, body):
        path = "%s/edits/%s%s" % (API, self.id, urllib.parse.quote(suffix, safe="/"))
        return api(self.tok, path, "PUT", body) or {}


def play_state(tok):
    """(sorted versionCodes Play keeps, {track: [releases]}) from one edit."""
    with Edit(tok) as edit:
        bundles = edit.get("/bundles").get("bundles") or []
        tracks = edit.get("/tracks").get("tracks") or []
    codes = sorted(int(bundle["versionCode"]) for bundle in bundles)
    return codes, {track.get("track"): track.get("releases") or [] for track in tracks}


def newest_track(tracks):
    """The track holding the highest versionCode, i.e. where the last release went."""
    best, best_code = None, -1
    for name, releases in tracks.items():
        for release in releases:
            for code in release.get("versionCodes") or []:
                if int(code) > best_code:
                    best, best_code = name, int(code)
    return best


def upload_bundle(tok, edit_id):
    """Send the AAB through a resumable session so a dropped connection can retry.

    A single-shot media upload sends all 75 MB in one request; over a home
    connection that dies with an SSL EOF often enough to be worth avoiding, and
    it cannot be resumed. The session URI is good for the same bytes again.
    """
    size = os.path.getsize(AAB)
    start = urllib.request.Request(
        "%s/edits/%s/bundles?uploadType=resumable" % (UPLOAD, edit_id),
        data=b"{}",
        method="POST",
        headers={
            "Authorization": "Bearer " + tok,
            "Content-Type": "application/json",
            "X-Upload-Content-Type": "application/octet-stream",
        },
    )
    with urllib.request.urlopen(start, timeout=90) as response:
        session = response.headers.get("Location")
    if not session:
        raise SystemExit("Play opened no upload session for the bundle.")

    payload = open(AAB, "rb").read()
    last = None
    for attempt in range(1, 4):
        send = urllib.request.Request(
            session,
            data=payload,
            method="PUT",
            headers={
                "Content-Type": "application/octet-stream",
                "Content-Range": "bytes 0-%d/%d" % (size - 1, size),
            },
        )
        try:
            with urllib.request.urlopen(send, timeout=1800) as response:
                raw = response.read()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", "replace").strip()
            raise SystemExit("Upload rejected -> HTTP %s\n%s" % (error.code, detail[:900]))
        except (urllib.error.URLError, OSError) as error:
            # Network, not a verdict on the bundle, so the same bytes go again.
            last = error
            print("  transfer attempt %d of 3 failed (%s); resuming" % (attempt, error))
    raise SystemExit("Upload failed after 3 attempts: %s" % last)


# ------------------------------------------------------------- local artifact


def gradle_version():
    """The version compiled into the AAB, read from the generated Gradle file."""
    if not os.path.exists(GRADLE):
        raise SystemExit("%s is missing. Run `npx expo prebuild --platform android` first." % GRADLE)
    text = open(GRADLE, encoding="utf-8").read()
    code = re.search(r"^\s*versionCode\s+(\d+)\s*$", text, re.M)
    name = re.search(r"""^\s*versionName\s+["']([^"']+)["']\s*$""", text, re.M)
    return (int(code.group(1)) if code else None, name.group(1) if name else None)


def app_json_version():
    try:
        android = json.load(open(APP_JSON, encoding="utf-8")).get("android") or {}
    except (OSError, ValueError):
        return None, None
    return android.get("versionCode"), android.get("versionName")


def describe_aab():
    if not os.path.exists(AAB):
        raise SystemExit(
            "No bundle at\n  %s\nBuild one with `./gradlew bundleRelease` in android/, "
            "after bumping versionCode in app.json." % AAB
        )
    code, name = gradle_version()
    size = os.path.getsize(AAB)
    print("AAB     : %s" % AAB)
    print("          %.1f MB, versionCode %s, versionName %s" % (size / 1e6, code, name))
    return code, name


# ------------------------------------------------------------------- commands


def cmd_status(args):
    tok, source = token()
    print("credential: %s\n" % source)
    code, name = describe_aab()

    declared_code, declared_name = app_json_version()
    if declared_code is not None and declared_code != code:
        print(
            "WARNING : app.json says versionCode %s (%s) but the built bundle carries %s.\n"
            "          Rebuild after the bump, or Play will see a stale artifact."
            % (declared_code, declared_name, code)
        )

    codes, tracks = play_state(tok)
    print("\nPlay bundles: %s" % (codes or "none"))
    for track_name in sorted(tracks):
        releases = tracks[track_name]
        summary = "; ".join(
            "%s [%s] %s"
            % (
                release.get("status"),
                ",".join(str(c) for c in release.get("versionCodes") or []),
                release.get("name") or "",
            )
            for release in releases
        )
        print("track %-12s %s" % (track_name, summary or "empty"))

    highest = max(codes) if codes else 0
    target = newest_track(tracks)
    print("\nnext upload would go to: %s" % (target or "internal"))
    if code is not None and code <= highest:
        print("versionCode %s is not above %s, so Play will reject it; bump app.json." % (code, highest))
    return 0


def cmd_upload(args):
    tok, source = token()
    print("credential: %s" % source)

    code, name = describe_aab()
    if code is None:
        raise SystemExit("Could not read versionCode from %s." % GRADLE)

    declared_code, _ = app_json_version()
    if declared_code is not None and declared_code != code:
        raise SystemExit(
            "app.json declares versionCode %s but the bundle carries %s, so the artifact is "
            "stale. Rebuild before uploading." % (declared_code, code)
        )

    codes, tracks = play_state(tok)
    highest = max(codes) if codes else 0
    if code <= highest:
        raise SystemExit(
            "versionCode %s is not above %s, which Play already holds. Bump versionCode in "
            "app.json, rebuild, then upload." % (code, highest)
        )

    track = args.track or newest_track(tracks) or "internal"
    if track not in tracks:
        raise SystemExit(
            "Play has no track called %r. Existing tracks: %s"
            % (track, ", ".join(sorted(tracks)) or "none")
        )

    notes = args.notes
    if args.notes_file:
        notes = open(args.notes_file, encoding="utf-8").read().strip()

    print("uploading versionCode %s to track %r ..." % (code, track))
    with Edit(tok) as edit:
        uploaded = upload_bundle(tok, edit.id)

        if str(uploaded.get("versionCode")) != str(code):
            raise SystemExit(
                "Play read versionCode %s from the bundle, expected %s; not committing."
                % (uploaded.get("versionCode"), code)
            )
        print("  Play accepted versionCode %s" % uploaded.get("versionCode"))

        release = {"name": name, "versionCodes": [str(code)], "status": "completed"}
        if notes:
            release["releaseNotes"] = [{"language": LOCALE, "text": notes}]
        track_after = publish(tok, edit, track, release)
        print("  track %r now holds %s" % (track, [str(c) for c in _versions(track_after)]))
        print("  committed, sent for review")

    print("\ndone: %s (%s) is on %r." % (name, code, track))
    return 0


def publish(tok, edit, track, release):
    """Put one release on a track and commit it.

    Play answers the commit with an empty body, so the track is read back from
    the PUT response rather than guessed.
    """
    after = edit.put("/tracks/" + track, {"releases": [release]})
    api(tok, "%s/edits/%s:commit" % (API, edit.id), "POST")
    return after


def _versions(track_response):
    versions = []
    for release in track_response.get("releases") or []:
        versions.extend(release.get("versionCodes") or [])
    return versions


def main():
    parser = argparse.ArgumentParser(description="Publish the NexusCut Android bundle to Google Play.")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("status", help="show the local bundle next to Play's current tracks")

    upload = sub.add_parser("upload", help="upload the bundle and commit it to a track")
    upload.add_argument("--track", help='Play track name, e.g. "App Hive"; default: newest track')
    upload.add_argument("--notes", help="release notes text for %s" % LOCALE)
    upload.add_argument("--notes-file", help="read the release notes from this file instead")

    args = parser.parse_args()
    return cmd_status(args) if args.command == "status" else cmd_upload(args)


if __name__ == "__main__":
    sys.exit(main())
